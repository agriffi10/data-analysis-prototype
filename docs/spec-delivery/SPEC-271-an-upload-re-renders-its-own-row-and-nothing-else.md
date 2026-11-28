# Completed Spec — SPEC-271: An Upload Re-renders Its Own Row and Nothing Else

## What was completed?

- **The Files page no longer renders on an upload's progress.** `UploadQueueProvider` supplies the
  queue's actions and its items through two contexts (`UploadActionsContext`, `UploadItemsContext`).
  `FileBrowser` reads `useUploadActions()`; `UnloadGuard` and `UploadsAtRiskNotice` read
  `useUploadItems()`; `useUploadQueue()` still returns both.
- **Progress is coalesced.** `createProgressCoalescer` (`uploadCoalescing.ts`) dispatches the first
  report at once and holds the rest for `UPLOAD_PROGRESS_FLUSH_MS` (100), the latest per item
  winning; it drops a repeat before dispatching, and forgets an item when its attempt settles. The
  reducer's `progress` action carries every held report (`updates`) and returns the state it was
  given when nothing moved.
- **One row per tick.** `UploadRow` is memoised on its item.
- **A batch refreshes its folder at most once every two seconds.** `createRefreshCoalescer`
  refreshes a folder at once, merges later requests for `UPLOAD_LISTING_REFRESH_MS` (2,000), and
  refreshes what is still waiting when the provider unmounts.

### Measured

Counted with `src/test/renderCounter.tsx` on one fixture: the Files page over 100 listed files,
30 files enqueued, 3 uploading. Before is the measuring suite committed at `d63e8008a`. After was
taken by hand at `1370a5f82`, by running a copy of that measuring suite, which is not committed;
the budget suite that replaced it lists 40 files and prints nothing, and the fiber count is the
same at 40 and at 100, because no listed row renders.

| One event | Before | After |
|---|---|---|
| A progress report: fibers re-walked | 2,566 | 89 |
| A progress report: `FileBrowserContent` / `FileRow` / `UploadRow` renders | 1 / 100 / 30 | 0 / 0 / 1 |
| A repeated report: commits | 1 | 0 |
| Sixty reports inside 100 ms, each in its own task: commits | 60, derived rather than measured: one report commits once (the row above), and the measuring suite's sixty in ONE task read 1 only because React batches a task | 2 |
| Thirty files finishing inside two seconds: listing reads | 30 | 2 |

### Each budget was mutated once and seen to fail

| Reverted | The assertion that failed |
|---|---|
| `FileBrowser` reads `useUploadQueue()` again | `FileBrowserContent` rendered 1, expected 0 |
| `UploadRow`'s memo | `UploadRow` rendered 30, expected 1 |
| The repeat dropped before dispatch | 1 commit, expected 0 (the reducer's same-state arm alone still commits) |
| The held report forgotten at settle | the retry's bar read 40, expected 0 |
| The folder refresh coalesced | 30 listing reads, expected 1 before the window ends |
| The reducer returning its state | the state was a new object, expected the same one |
| The refresh at unmount | 1 invalidation, expected 2 |
| A failed upload refreshing its folder | 1 invalidation, expected none (the failure is the only upload) |
| `progress.stop()` in the provider's cleanup | 1 timer left at unmount, expected 0 |
| A finished upload refreshing twice, under StrictMode | 2 listing reads after the window, expected 1 |
| A window that dispatched no longer opening the next (both coalescers) | 3 dispatches or refreshes where the window should have held one, expected 2 |
| A held repeat dispatched at the flush | 3 dispatches, expected 2 |

### Deliberate deviations

- The two coalescers are plain closures in a module of their own rather than code inside the
  provider. A callback that re-arms its own timer does not sit well inside a component, and as
  closures their windows are tested exactly, on a fake clock with no React and no query client.
- Most of FR-004's criteria are asserted on the coalescer and on the provider with
  `invalidateListing` mocked, not through the Files page: after the page unmounts, a timer count
  also counts TanStack's, and a listing with no observer cannot show an invalidation. The Files
  page suite keeps the one that needs the real listing, thirty files and two reads.

## What changed from earlier specs?

- The reducer's `progress` action changed shape, from one item's figures to `updates` keyed by
  item id. `UploadQueueProvider.test.tsx` dispatches the new shape.
- `fileBrowser.a11y.test.tsx` stands in for `useUploadActions` and `useUploadItems` where it stood
  in for `useUploadQueue`.
- `UploadQueueContext` is gone; nothing outside the provider read it.

## Verification

Formatter, both linters, both suites, mypy, `npm run build -- --analyze` and the three `check:*`
gates, and the docs validators, by exit code. The signed-in pass is owed
(`docs/testing/owed.md`, the render-scope row): the web tier is off by Andrew's decision of
2026-11-27.
