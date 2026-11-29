/**
 * Writes the Explorer's pending tabs to session storage now, the way the page does as it goes away.
 *
 * The tabs reach storage through a coalesced writer, so a test that reads them straight after a
 * gesture reads the state of one delay ago, and an assertion that something was NOT stored passes
 * for the wrong reason while the write is merely pending. Every reader of the stored tabs calls this
 * first. It dispatches the window's `pagehide`, which the tabs hook flushes on, and sets no React
 * state, so it runs inside a `waitFor` poll as well as outside one. With no workspace mounted it
 * does nothing, which is right: an unmount has already flushed.
 *
 * @returns Nothing.
 */
export function flushStoredTabs(): void {
  window.dispatchEvent(new Event('pagehide'));
}
