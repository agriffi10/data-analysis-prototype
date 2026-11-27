import {createContext, useContext} from 'react';
import type {UploadItem, UploadStatus} from './upload.types';
import {TERMINAL_STATUSES} from './upload.types';
import type {ProgressFigures} from './uploadCoalescing';

// The upload-queue store. Like selectionContext, the pure reducer + context +
// hook live in this non-component module so the reducer is unit-testable and
// UploadQueueProvider.tsx exports only its component (react-refresh requires
// component files to export components only).

/**
 * Where a batch of files is being uploaded to — captured at enqueue time so the
 * session-scoped queue can target multiple connections (buckets) at once.
 */
export type UploadDestination = {bucket: string; prefix: string};

export type UploadQueueActions = {
  /**
   * Enqueue files for upload into the given destination folder; oversize files
   * are added as a `failed` item with the limit message rather than entering
   * the queue.
   */
  enqueue: (files: File[], dest: UploadDestination) => void;
  /**
   * Cancel an item: aborts an in-flight upload (→ cancelled) or drops a
   * queued / collision item that never wrote anything.
   */
  cancel: (id: string) => void;
  /** Remove a terminal item from the queue. */
  dismiss: (id: string) => void;
  /** Resolve a collision by re-queuing with overwrite. */
  resolveOverwrite: (id: string) => void;
  /** Resolve a collision by re-queuing under a new leaf name. */
  resolveRename: (id: string, newName: string) => void;
  /** Remove every terminal (done / failed / cancelled) item at once. */
  clearFinished: () => void;
};

export type UploadQueueContextValue = UploadQueueActions & {items: UploadItem[]};

/**
 * The queue's actions, provided by `UploadQueueProvider`. One object for the provider's life, so
 * a component that only starts or steers uploads does not render when an item changes.
 */
export const UploadActionsContext = createContext<UploadQueueActions | null>(null);

/** The queue's items, provided by `UploadQueueProvider`. Changes with every progress report shown. */
export const UploadItemsContext = createContext<UploadItem[] | null>(null);

/**
 * The upload queue's actions, without its items. Read this where nothing is drawn from the items:
 * progress changes them many times a second, and a reader of the items renders each time.
 * Throws outside a provider so a missing provider is a loud development error, not a silent no-op.
 */
export function useUploadActions(): UploadQueueActions {
  const actions = useContext(UploadActionsContext);
  if (actions === null) {
    throw new Error('useUploadActions must be used within an UploadQueueProvider');
  }
  return actions;
}

/** The upload queue's items. Throws outside a provider. */
export function useUploadItems(): UploadItem[] {
  const items = useContext(UploadItemsContext);
  if (items === null) {
    throw new Error('useUploadItems must be used within an UploadQueueProvider');
  }
  return items;
}

/** The upload queue's items and actions together, for a reader that draws the items and steers them. */
export function useUploadQueue(): UploadQueueContextValue {
  return {items: useUploadItems(), ...useUploadActions()};
}

/**
 * The leaf-stripped prefix of a destination key: `alice/docs/a.txt` →
 * `alice/docs/`, `a.txt` → ``. Used to target listing invalidation and to
 * rebuild the key on rename without threading the prefix through the queue.
 */
export function keyPrefix(key: string): string {
  const i = key.lastIndexOf('/');
  return i === -1 ? '' : key.slice(0, i + 1);
}

// ── Reducer ───────────────────────────────────────────────────────────────────

/**
 * A file the provider has prepared for enqueue: the destination key is computed
 * (prefix + name) and oversize files arrive pre-marked `failed`. The reducer
 * assigns the stable id from its monotonic `seq` counter (deterministic — no
 * Math.random in shared code).
 */
export type NewUploadEntry = {
  file: File;
  bucket: string;
  key: string;
  status: Extract<UploadStatus, 'queued' | 'failed'>;
  error?: string;
};

export type UploadQueueState = {
  items: UploadItem[];
  /** Monotonic id source. */
  seq: number;
};

export type UploadQueueAction =
  | {type: 'enqueue'; entries: NewUploadEntry[]}
  | {type: 'start'; id: string}
  | {type: 'progress'; updates: Record<string, ProgressFigures>}
  | {type: 'succeed'; id: string}
  | {type: 'fail'; id: string; error: string}
  | {type: 'collision'; id: string}
  | {type: 'cancelled'; id: string}
  | {type: 'remove'; id: string}
  | {type: 'retryOverwrite'; id: string}
  | {type: 'retryRename'; id: string; newName: string}
  | {type: 'clearFinished'};

/** An empty queue — the reducer's starting state; `seq` numbers each enqueued item. */
export const initialUploadQueueState: UploadQueueState = {items: [], seq: 0};

// Map the one matching item through `fn`, returning a fresh array (never mutates).
function patch(items: UploadItem[], id: string, fn: (item: UploadItem) => UploadItem): UploadItem[] {
  return items.map((item) => (item.id === id ? fn(item) : item));
}

/** Pure upload-queue reducer: enqueue, status transitions, retry, and removal. */
export function uploadQueueReducer(state: UploadQueueState, action: UploadQueueAction): UploadQueueState {
  switch (action.type) {
    case 'enqueue': {
      let seq = state.seq;
      const added: UploadItem[] = action.entries.map((e) => ({
        id: `${seq++}-${e.file.name}`,
        file: e.file,
        bucket: e.bucket,
        key: e.key,
        status: e.status,
        loaded: 0,
        total: e.file.size,
        overwrite: false,
        error: e.error
      }));
      return {items: [...state.items, ...added], seq};
    }
    case 'start':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'uploading',
          loaded: 0,
          error: undefined
        }))
      };
    case 'progress': {
      // Stray progress for an item that is no longer uploading (a late event after cancel) is
      // ignored, so a cancelled bar cannot tick forward. When nothing moves the state is returned
      // as it was given, so no row is handed a new item.
      let moved = false;
      const items = state.items.map((it) => {
        const figures = action.updates[it.id];
        if (
          figures === undefined ||
          it.status !== 'uploading' ||
          (it.loaded === figures.loaded && it.total === figures.total)
        ) {
          return it;
        }
        moved = true;
        return {...it, loaded: figures.loaded, total: figures.total};
      });
      return moved ? {...state, items} : state;
    }
    case 'succeed':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'done',
          loaded: it.total
        }))
      };
    case 'fail':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'failed',
          error: action.error
        }))
      };
    case 'collision':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'collision'
        }))
      };
    case 'cancelled':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'cancelled'
        }))
      };
    case 'remove':
      return {...state, items: state.items.filter((it) => it.id !== action.id)};
    case 'retryOverwrite':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'queued',
          overwrite: true,
          loaded: 0,
          error: undefined
        }))
      };
    case 'retryRename':
      return {
        ...state,
        items: patch(state.items, action.id, (it) => ({
          ...it,
          status: 'queued',
          overwrite: false,
          loaded: 0,
          error: undefined,
          key: keyPrefix(it.key) + action.newName
        }))
      };
    case 'clearFinished':
      return {
        ...state,
        items: state.items.filter((it) => !TERMINAL_STATUSES.has(it.status))
      };
    default:
      return state;
  }
}
