/** How far an upload has got: bytes sent, of the bytes to send. */
export type ProgressFigures = {loaded: number; total: number};

export type ProgressCoalescer = {
  /** Takes one progress report for an item. */
  report: (id: string, loaded: number, total: number) => void;
  /** Forgets an item whose attempt has settled, so a held report for it is never dispatched. */
  settle: (id: string) => void;
  /** Drops everything held and clears the timer. The coalescer stays usable. */
  stop: () => void;
};

function sameFigures(a: ProgressFigures | undefined, b: ProgressFigures): boolean {
  return a !== undefined && a.loaded === b.loaded && a.total === b.total;
}

/**
 * Merges progress reports so that many arriving close together cost one dispatch.
 *
 * The first report after an idle period is dispatched at once. Reports arriving within `delayMs`
 * of a dispatch are held, the latest per item winning, and dispatched together when that window
 * ends; a window that dispatched opens the next. A report repeating the figures last dispatched
 * for its item is dropped, since a reducer handed the state it already holds still commits.
 *
 * What to hold and what to drop is decided from what this closure has dispatched, never from
 * rendered state, so a report made in the same task as an upload's start is not lost.
 *
 * @param dispatch - Receives the figures to apply, keyed by item id.
 * @param delayMs - The window after a dispatch during which reports are held.
 * @returns The coalescer.
 *
 * @example
 * const progress = createProgressCoalescer((updates) => dispatch({type: 'progress', updates}), 100);
 * progress.report(item.id, loaded, total);
 */
export function createProgressCoalescer(
  dispatch: (updates: Record<string, ProgressFigures>) => void,
  delayMs: number
): ProgressCoalescer {
  const held = new Map<string, ProgressFigures>();
  const dispatched = new Map<string, ProgressFigures>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const send = (updates: Record<string, ProgressFigures>) => {
    for (const [id, figures] of Object.entries(updates)) dispatched.set(id, figures);
    dispatch(updates);
    timer = setTimeout(flush, delayMs);
  };

  function flush() {
    timer = null;
    const updates: Record<string, ProgressFigures> = {};
    for (const [id, figures] of held) {
      if (!sameFigures(dispatched.get(id), figures)) updates[id] = figures;
    }
    held.clear();
    if (Object.keys(updates).length > 0) send(updates);
  }

  return {
    report: (id, loaded, total) => {
      const figures = {loaded, total};
      if (timer !== null) {
        held.set(id, figures);
        return;
      }
      if (!sameFigures(dispatched.get(id), figures)) send({[id]: figures});
    },
    settle: (id) => {
      held.delete(id);
      dispatched.delete(id);
    },
    stop: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      held.clear();
    }
  };
}

export type RefreshCoalescer = {
  /** Asks for one folder's listing to be refreshed. */
  refresh: (bucket: string, prefix: string) => void;
  /** Refreshes every folder still waiting, once, and clears every timer. The coalescer stays usable. */
  stop: () => void;
};

/**
 * Merges the folder refreshes that follow finished uploads, one folder at a time.
 *
 * The first request for a folder refreshes it at once. Requests for that folder within `delayMs`
 * of a refresh share one refresh when that window ends, and a window that refreshed opens the
 * next, so the last request is always followed by a refresh. Stopping refreshes what is still
 * waiting, so a finished file is never left out of a listing that would otherwise stay fresh.
 *
 * @param invalidate - Refreshes one folder's listing.
 * @param delayMs - The window after a refresh during which requests for that folder are merged.
 * @returns The coalescer.
 *
 * @example
 * const listing = createRefreshCoalescer((bucket, prefix) => void invalidateListing(client, bucket, prefix), 2_000);
 * listing.refresh(item.bucket, keyPrefix(item.key));
 */
export function createRefreshCoalescer(
  invalidate: (bucket: string, prefix: string) => void,
  delayMs: number
): RefreshCoalescer {
  type Window = {bucket: string; prefix: string; waiting: boolean; timer: ReturnType<typeof setTimeout>};
  const windows = new Map<string, Window>();

  const open = (key: string, bucket: string, prefix: string) => {
    invalidate(bucket, prefix);
    windows.set(key, {bucket, prefix, waiting: false, timer: setTimeout(() => close(key), delayMs)});
  };

  function close(key: string) {
    const ended = windows.get(key);
    if (!ended) return;
    windows.delete(key);
    if (ended.waiting) open(key, ended.bucket, ended.prefix);
  }

  return {
    refresh: (bucket, prefix) => {
      const key = JSON.stringify([bucket, prefix]);
      const current = windows.get(key);
      if (current) current.waiting = true;
      else open(key, bucket, prefix);
    },
    stop: () => {
      for (const {bucket, prefix, waiting, timer} of windows.values()) {
        clearTimeout(timer);
        if (waiting) invalidate(bucket, prefix);
      }
      windows.clear();
    }
  };
}
