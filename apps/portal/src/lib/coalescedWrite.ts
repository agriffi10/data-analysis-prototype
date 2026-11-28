/** A latest-value writer that writes at most once per delay. */
export type CoalescedWrite<T> = {
  /** Holds `value`, and writes the latest held value `delayMs` after the first unwritten call. */
  set: (value: T) => void;
  /** Writes what is held now, if anything, and clears the timer. */
  flush: () => void;
};

/**
 * Coalesces writes of a value that changes faster than it is worth storing, such as an editor's
 * text written to session storage on every keystroke.
 *
 * The wait runs from the first change not yet written and is not pushed back by the ones after it,
 * so continuous changes still write once per delay and what is unwritten is never older than the
 * delay. A flush writes at once and leaves no timer; the caller flushes when the value must be
 * stored now, as a page goes away. A plain closure with no React in it, so its window is tested on
 * a fake clock alone.
 *
 * The held value is dropped before `write` is called, so a `write` that throws does not leave it
 * to be written again; `write` is expected to handle its own failures.
 *
 * @param write - Stores one value.
 * @param delayMs - How long the first unwritten change waits.
 * @returns The writer.
 *
 * @example
 * const persist = coalescedWrite((state) => writeTabsState(username, state), TAB_PERSIST_DELAY_MS);
 * persist.set(state);
 * window.addEventListener('pagehide', persist.flush);
 */
export function coalescedWrite<T>(write: (value: T) => void, delayMs: number): CoalescedWrite<T> {
  let held: {value: T} | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (held === null) return;
    const {value} = held;
    held = null;
    write(value);
  };

  const set = (value: T) => {
    held = {value};
    if (timer === null) timer = setTimeout(flush, delayMs);
  };

  return {set, flush};
}
