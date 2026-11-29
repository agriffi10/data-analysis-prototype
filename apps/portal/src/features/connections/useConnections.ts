import {useCallback, useMemo, useRef} from 'react';
import {useQuery, useQueryClient, type QueryClient} from '@tanstack/react-query';
import {readSharedConnectionsCache} from '../shared-spaces/sharedSpaces.service';
import {unwrap} from '../../lib/serviceResult';
import {getIdToken} from '../../lib/idToken';
import {connectionKeys} from './connectionKeys';
import {NO_KEY} from '../../lib/queryKeys';
import type {Connection} from './connection.types';
import type {SharedConnectionsCache} from '../shared-spaces/sharedSpaces.types';

// After an async action (create/add/leave/delete), the pipeline writes the
// cache eventually (typically ~7–15s). Without polling, an optimistic entry
// unmounts before the cache catches up (a just-created space appears to
// "disappear"), so `reconcile()` opens a short polling window: poll every 4s
// for 30s, then idle.
const RECONCILE_WINDOW_MS = 30_000;
const RECONCILE_POLL_MS = 4_000;

/**
 * Spaces whose re-mint failed, per query client and user, so the next read tries again: the cache
 * already shows them active, and without this a failed re-mint would never be retried.
 */
const unminted = new WeakMap<QueryClient, Map<string, Set<string>>>();

/**
 * The shared spaces whose membership the session's token may not reflect after this read, so the read
 * must re-mint before it answers.
 *
 * The pipeline writes a membership slot before it marks the space active in the cache, and clears one
 * before it removes the space from the cache, so the read that shows either change is the earliest
 * moment a re-mint carries it; one taken when the action was submitted comes before the slot changes.
 * With no previous read every active space counts, because the page cannot know whether the token was
 * minted before or after it became active. A space whose last re-mint failed counts until one succeeds.
 *
 * @param previous - The list as last read, or undefined before the first read.
 * @param next - The list just read.
 * @param pending - Spaces whose last re-mint failed.
 * @returns The spaces that changed, empty when the token needs no re-mint.
 */
function membershipChanges(
  previous: SharedConnectionsCache | undefined,
  next: SharedConnectionsCache,
  pending: ReadonlySet<string>
): Set<string> {
  const activeBefore = new Set((previous?.connections ?? []).filter((c) => c.status === 'active').map((c) => c.name));
  const listedNow = new Set(next.connections.map((c) => c.name));
  const changed = new Set<string>();
  for (const c of next.connections) {
    if (c.status === 'active' && (!activeBefore.has(c.name) || pending.has(c.name))) changed.add(c.name);
  }
  for (const c of previous?.connections ?? []) if (!listedNow.has(c.name)) changed.add(c.name);
  for (const name of pending) if (!listedNow.has(name)) changed.add(name);
  return changed;
}

export type UseConnectionsResult = {
  connections: Connection[];
  isLoading: boolean;
  /**
   * Reads of the list that have settled, succeeded or failed — TanStack's own update counters, the
   * pair behind `isFetchedAfterMount`, so a direct write to the cache counts too. It only grows. A
   * caller about to conclude that a space does NOT exist notes it when the question arises and waits
   * for it to grow, asking with `rereadList` when no read is due: `isLoading` clears on ANY cached
   * list, and a list read before the question, however fresh, may predate the space.
   */
  listReadsSettled: number;
  /** Reads the list once more — unless a read is already running, which then answers instead. */
  rereadList: () => Promise<void>;
  /** The raw fetch error (or null); render via `toUserMessage`/`ErrorBanner`. */
  error: unknown;
  /**
   * Forces a credential/token refresh (so a newly-granted membership
   * principal tag is stamped on the next vend), then re-reads the cache.
   */
  refresh: () => Promise<unknown>;
  /** In-flight affordance for `refresh` (refetch only). */
  isRefreshing: boolean;
  /**
   * Starts a bounded auto-poll of the cache after submitting an action, so
   * the pending → active/removed transition is picked up without a manual
   * Refresh. The read that shows a space turn active or disappear re-mints the token.
   */
  reconcile: () => Promise<unknown>;
};

/**
 * The single source of databases the signed-in user can target: the personal
 * database PLUS one entry per shared connection read from the per-user cache
 * the provisioning pipeline writes. All consumers (Query schema rail, Files
 * space list, Connections tab) read this one hook — none have a parallel
 * source.
 *
 * Ordering: personal first, then shared A–Z. provisioning/failed/leaving
 * entries are included (so the UI can show their status) but flagged
 * not-usable via `isConnectionUsable`; a missing/corrupt cache yields
 * personal-only (never an error). A null/empty username yields an empty list.
 */
export function useConnections(username: string | null): UseConnectionsResult {
  const queryClient = useQueryClient();
  const key = useMemo(() => connectionKeys.list(username ?? NO_KEY), [username]);
  // End of the active reconcile window (epoch ms). A ref (not state) because the
  // refetchInterval callback below is re-evaluated by the query after each fetch —
  // it reads the latest value without needing a re-render.
  const reconcileUntil = useRef(0);

  const query = useQuery({
    queryKey: key,
    enabled: username !== null,
    // A missing cache file is the expected empty state (read returns success with
    // an empty cache), so a retry buys nothing and only doubles the benign 404 the
    // browser logs when the file doesn't exist yet. Disable the default retry here.
    retry: false,
    // Auto-poll only while a reconcile window is open (after an action); idle
    // otherwise so we don't refetch the cache on a timer for no reason.
    refetchInterval: () => (Date.now() < reconcileUntil.current ? RECONCILE_POLL_MS : false),
    // The re-mint lives in the read, not in a consumer, so one read re-mints once however many
    // components observe the list, and the list resolves only once the re-mint has answered. The
    // pending set is merged, not replaced, because a cancelled read's re-mint can answer last.
    queryFn: async (): Promise<SharedConnectionsCache> => {
      const user = username as string;
      const previous = queryClient.getQueryData<SharedConnectionsCache>(key);
      const next = unwrap(await readSharedConnectionsCache(user));
      const byUser = unminted.get(queryClient) ?? new Map<string, Set<string>>();
      unminted.set(queryClient, byUser);
      const changed = membershipChanges(previous, next, byUser.get(user) ?? new Set());
      if (changed.size > 0) {
        const minted = await getIdToken(true);
        const pending = new Set(byUser.get(user));
        for (const name of changed) {
          if (minted.success) pending.delete(name);
          else pending.add(name);
        }
        byUser.set(user, pending);
      }
      return next;
    }
  });
  // Read at render, which every settle causes: it flips `isPending` or `isRefetching`, both read below.
  const settled = queryClient.getQueryState(key);
  const listReadsSettled = (settled?.dataUpdateCount ?? 0) + (settled?.errorUpdateCount ?? 0);

  const connections = useMemo<Connection[]>(() => {
    if (!username) return [];
    const personal: Connection = {
      id: 'personal',
      label: username,
      database: username,
      kind: 'personal'
    };
    const shared = (query.data?.connections ?? [])
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map<Connection>((entry) => ({
        id: entry.name,
        label: entry.name,
        database: entry.name,
        kind: 'shared',
        status: entry.status,
        role: entry.role,
        ...(entry.reason !== undefined ? {reason: entry.reason} : {}),
        ...(entry.failedAction !== undefined ? {failedAction: entry.failedAction} : {}),
        ...(entry.retryable !== undefined ? {retryable: entry.retryable} : {}),
        ...(entry.members !== undefined ? {members: entry.members} : {}),
        ...(entry.createdAt !== undefined ? {createdAt: entry.createdAt} : {}),
        ...(entry.owner !== undefined ? {owner: entry.owner} : {})
      }));
    return [personal, ...shared];
  }, [username, query.data]);

  const refresh = useCallback(async () => {
    // Force a fresh token so newly-granted membership claims reach the API on demand,
    // then re-read the cache. A failed refresh keeps the prior list intact
    // (invalidate is non-destructive). Dropping this leaves the button a no-op that
    // still spins.
    await getIdToken(true);
    return queryClient.invalidateQueries({queryKey: key});
  }, [queryClient, key]);

  const reconcile = useCallback(() => {
    // Open the polling window first so the refetch triggered below schedules the
    // next poll. No re-mint here: the action has only been queued, so its membership
    // slot has not changed yet; the read that shows the change re-mints.
    reconcileUntil.current = Date.now() + RECONCILE_WINDOW_MS;
    return queryClient.invalidateQueries({queryKey: key});
  }, [queryClient, key]);

  // A read already running is left to finish rather than cancelled: it answers as well as a new one
  // would, and cancelling it throws away a request already sent only to send another.
  const rereadList = useCallback(
    () => queryClient.invalidateQueries({queryKey: key}, {cancelRefetch: false}),
    [queryClient, key]
  );

  // Memoized so the returned object's identity is stable unless a real input changes
  // (consumers use `refresh`/`reconcile` as effect deps — a fresh object each render
  // would churn them).
  return useMemo<UseConnectionsResult>(
    () => ({
      connections,
      // The initial fetch is loading; once we have any data (incl. the empty cache)
      // the list is usable even while a background refetch runs.
      isLoading: query.isPending && username !== null,
      listReadsSettled,
      rereadList,
      error: query.error ?? null,
      refresh,
      isRefreshing: query.isRefetching,
      reconcile
    }),
    [
      connections,
      username,
      query.isPending,
      listReadsSettled,
      rereadList,
      query.error,
      query.isRefetching,
      refresh,
      reconcile
    ]
  );
}
