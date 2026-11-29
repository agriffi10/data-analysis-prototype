# Completed Spec — SPEC-273: The Explorer's Grid Redraws the Cells a Gesture Changed

## What was completed?

- **A column drag redraws no cell and renders no statement.** `useColumnGeometry` returns
  `rowColumns` and `visibleRowColumns`, the columns without their widths, which keep their identity
  while only widths change. The rows are a memoised `ExplorationGridRow` in `ExplorationGrid.tsx`,
  and the widths reach the cells through the `<colgroup>` alone. The pinned offsets change only with
  a pinned column's width. `useExploration` memoises the statement on the source and the query.
- **A cursor move redraws the two rows it touched.** `useCellSelection` returns
  `rowSelection(row)`, each row's share as a string of positions and a cursor position, built from a
  map of column positions. `isSelected` and `isCursor` left its result.
- **A presentation edit redraws no cell.** `useExplorationTabs`' actions are stable, the workspace's
  `onPresentationChange` is a `useCallback`, and the region memoises the visible names.
- **The tabs reach session storage once per delay.** They go through `lib/coalescedWrite.ts` with
  `EXPLORATION_TABS_PERSIST_DELAY_MS` (300). They are flushed on mount, on unmount, on `pagehide` and
  before a change made under another username.
- **A tick redraws its own row.** `FilterValuePicker.tsx` draws each value with a memoised `ValueRow`
  whose handler reads the selection through a ref set in a layout effect. Membership and *Also
  selected* are set lookups keyed by `valueKey`, which sits beside `sameValue` in `columnValues.ts`.

### Measured

Each row is one event, counted with `src/test/renderCounter.tsx` on a 100-row by 10-column page with
five tabs, or on a list of 1,000 values with 500 ticked. Before is `229cd8f8c`, the measuring suite
alone. After is `48ac49c39`, the code commit. The drag and ArrowDown figures are printed by
`explorerRenderScope.test.tsx` (`RENDER_SCOPE_REPORT=1`). The Shift, Value panel and picker figures
were taken by hand at both commits, with the same gestures the committed budgets drive.

| One event | Before | After |
|---|---|---|
| Column drag, one move: fibers / `CellValue` / statements rendered | 3,516 / 1,000 / 1 | 316 / 0 / 0 |
| Column drag, one move: tab writes | 1 (2,382 characters) | 0 |
| Twenty moves inside one delay: tab writes | 20 | 1, after the delay |
| ArrowDown: fibers / `CellValue` | 3,485 / 1,000 | 351 / 20 |
| Shift+ArrowDown: fibers / `CellValue` | 3,485 / 1,000 | 351 / 20 |
| Opening the Value panel: fibers / `CellValue` / statements rendered | 3,527 / 1,000 / 1 | 327 / 0 / 0 |
| A tick, 1,000 listed and 500 ticked: fibers / rows redrawn | 5,025 / every row | 1,030 / 1 `ValueRow` |

### Each budget was mutated once and seen to fail

Each mutation was applied, run and reverted by a script that refuses an anchor it does not find
exactly once. Every failure below is the count or the value named, not a crash.

| Reverted | The assertion that failed |
|---|---|
| `ExplorationGridRow`'s memo | drag and Value panel: `CellValue` 1,000, expected 0; ArrowDown: rows 100, expected 2 |
| `visibleRowColumns` built from the width-carrying list | drag: `CellValue` 1,000, expected 0 |
| The offsets keyed on every column's width | drag: `CellValue` 1,000, expected 0 |
| The statement memoised on the exploration | drag and Value panel: the renderer called once, expected never |
| The row handed its share as a per-render object | all four: `CellValue` 1,000, or rows 100 |
| The visible names un-memoised | all four, the same counts |
| The page formatting keyed on the whole presentation | drag and Value panel: `CellValue` 1,000, expected 0 |
| The writer bypassed | twenty moves: 20 writes during the window, expected 0 |
| The flush on unmount | the unmount cases: storage held the earlier width and tabs |
| The `pagehide` listener | the `pagehide`, filter and twenty-moves cases, and reads in five existing suites that go through `flushStoredTabs` (filterBuilder, filterTopLevel, filtering, heldTab, queryHistory), a negative one among them |
| The flush before a change under another username | the username case: the first user's key held the earlier state |
| The flush on mount | the mount state was not in storage before any timer |
| `ValueRow`'s memo, or a handler built per render | `ValueRow` rendered 1,000, expected 1 |
| `valueKey` keying a number by its text | the listing's `10.0` was not ticked for the filter's `10` |
| `valueKey` keying by number on any column | a text column's `1.0` was ticked for `1` (found by the execution review; unguarded at base too) |
| `openTab` rebuilt on each change | the identity case: `openTab` changed |

Three changes no test can fail. Two are latest-value refs set in a layout effect: `openCount` in
`useExplorationTabs`, and the picker's `latest`, which its rows' one handler reads. Each closes the
window SPEC-272 found, but under `act` no click can land between a commit and its passive effects,
so setting either in a passive effect stays green. The third is the workspace's stable
`onPresentationChange`. FR-003 requires it, but nothing memoised takes it today: the header is not
memoised and the rows take no geometry action. None of the three has a budget or a test. The
second diff review found the picker's ref missing from this list. It also found the flush before a
change made under another username unguarded, and that case now has a test, recorded below.

### Deliberate deviations

- Tests read the stored tabs after `flushStoredTabs()` (`explorationTabs.testkit.ts`), which
  dispatches `pagehide`. The spec named only a fake clock past the delay or an unmount. The flush
  lives inside every reader, the `columnValues` testkit's included, so no read can skip it.
- The geometry also returns `visibleRowColumns`, and `columnValues.ts` gains `valueKey`. The spec's
  Data Model and file list were updated to name both.

## What changed from earlier specs?

- `useCellSelection`'s result has `rowSelection` in place of `isSelected` and `isCursor`.
- The value picker's *Also selected* list is computed from a key set of the entries, by the same
  rule as before.
- Fourteen Explorer suites and the `columnValues` testkit read the stored tabs after a flush. Nothing
  any of them asserts changed. `react.md` §21 names `pagehide` among the flushes.

## Verification

Formatter, both linters, both suites, mypy, `npm run build -- --analyze`, the three `check:*` gates and
the doc, flag and path validators, by exit code. The test names from `vitest list` on the base and on
the branch differ only by the added cases, and from `229cd8f8c` also by the measuring case the budgets replaced. The feel of a column
drag, of cursor moves and of a tick over 1,000 values is owed (`docs/testing/owed.md`, the
render-scope row), because the web tier is off by Andrew's decision of 2026-11-27.
