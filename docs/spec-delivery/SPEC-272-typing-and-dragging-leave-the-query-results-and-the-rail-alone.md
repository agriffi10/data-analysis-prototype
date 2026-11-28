# Completed Spec — SPEC-272: Typing and Dragging Leave the Query Results and the Rail Alone

## What was completed?

- **A divider drag renders the split alone.** `EditorSplitColumn` owns the column's measurement, the
  split and Monaco's re-layout, and takes the editor and the results region as elements.
- **A column drag renders the table's header, and no row.** `QueryResultsRegion` holds the column
  widths; the rows are a memoised `QueryResultRows` in `QueryResultsTable.tsx`.
- **A keystroke renders neither the rows nor the rail.** `SchemaBrowser` is memoised.
  `useTableActions` returns one `TableActions` whose handlers delegate through a ref and whose
  `canViewSourceFiles` changes only with the connections.
- **The runs context changes only when a run does.** `useQueryTabs`' actions, the engine's
  `submitBatch`, `handleStop` and `dropRunState`, and `useTabRuns`' bound pair are stable.
  `QueryRunsProvider` memoises both context values.
- **The tabs reach session storage once per delay.** `lib/coalescedWrite.ts`, and
  `TAB_PERSIST_DELAY_MS` (300) in `query.constants.ts`.

### Measured

Counted with `src/test/renderCounter.tsx` and the measuring suite this spec's first commit added,
on a 200-row by 10-column result at rows per page 1,000, one event each. Before is `99d0fa484`, the
measuring suite alone. After is `4b5ea28e8`, the last code commit.

| One event | Before | After |
|---|---|---|
| A keystroke: fibers re-walked | 2,986 | 245 |
| A keystroke at 20 rows: fibers re-walked | 646 | 245 |
| A keystroke: components rendered / `SchemaBrowser` renders / tab writes | 38 / 1 / 1 | 27 / 0 / 0 |
| A keystroke: result rows re-walked | every row | none (`QueryResultRows` renders 0) |
| A divider move: fibers / components rendered | 2,986 / 38 | 32 / 3 |
| A column-resize move: fibers / components rendered | 2,986 / 38 | 151 / 7 |
| Twenty changes inside one delay: tab writes | one per change | 1 |

Before, a keystroke's cost followed the rows on screen; it now stays the same at 20 rows and at 200.

### Each budget was mutated once and seen to fail

| Reverted | The assertion that failed |
|---|---|
| `QueryResultRows`' memo | keystroke: `QueryResultRows` rendered 1, expected 0 |
| `SchemaBrowser`'s memo | keystroke: `SchemaBrowser` rendered 1, expected 0 |
| The rail handed a fresh `TableActions` each render | keystroke: `SchemaBrowser` rendered 1, expected 0 |
| `canViewSourceFiles` captured at mount | a space arriving after the rail drew: no navigation to its folder |
| The delegate ref never updated | the same case, the same assertion |
| `openTab` reading the render-time tabs | View data at the cap: no tab-limit dialog |
| The split's height mirrored into a workspace state | divider move: `EditorSplitColumn` rendered 2, expected 1 |
| The column widths held in the workspace again | column move: `QueryWorkspace` rendered 1, expected 0 |
| Either context value built afresh | the shell's render: `QueryWorkspace` rendered 1, expected 0 |
| `submitBatch` rebuilt per render | `QueryRunsProvider.test.tsx`: 3 identities, expected 1 |
| `useTabRuns`' ref set in a passive effect | opening a saved query, then Run: the run went to the previous tab |
| The writer's wait restarted by every change | a change every 100 ms for a second: 0 writes, expected at least 3 |
| The mount flush declared before the set | the mount state was not in storage |
| A write from `update`, outside the effects | an `openTab` after unmount left a timer |
| The flush on unmount, on `pagehide`, on a username change | each case's stored text was the earlier one |
| `handleStop` stopping the tab active at mount | Stop in the second tab: `stopQuery` not called with its execution |
| `run` dropped from the mobile surface's memo | a phone start refused after the view drew: no "Query failed." |

One variant no test can fail: a `canViewSourceFiles` delegating through a layout-effect ref, which
FR-001 forbids. It would be stale only for a row already on screen when its connection changes,
and none can be: a newly arrived space's rows render after the click that expands it, and the
personal space is there from the first render. The code takes `useCallback` over `connections`.

The split and widths mutations were first run in a form that went red for the wrong reason. The
workspace at `99d0fa484` failed on `count()` refusing an unknown name. A setter called from a
child's render committed after the counter read. Both were replaced by the forms above.

### Deliberate deviations

- `useTabRuns` and `useTableActions` set their latest-value refs in a layout effect. The spec says
  "a ref"; a passive effect was built first and failed an existing case: opening a saved query and
  pressing Run submitted into the previous tab, because the click landed before the passive effect.
- A divider drag still in progress when the window crosses below `tablet` is dropped, as an
  unmount drops one, and the split comes back as last stored. On `main` the drag outlived the
  crossing. Accepted in FR-002; storing a drag on unmount would reverse the divider suite's rule
  that a release after the tree is gone stores nothing.
- The hook also flushes before storing a change made under a new username, which the spec did not
  name. A username change under a mounted hook is unreachable today, and without it the old user's
  last text would be lost.

## What changed from earlier specs?

- `useColumnWidths` is called in `QueryResultsRegion`, not `QueryWorkspace`, and the region takes no
  `colWidths` prop. Widths reset when the window crosses below `tablet` and back (FR-003's accepted
  exception).
- The column's measurement effect runs on `EditorSplitColumn`'s mount instead of on `isMobile`.
- `openSqlHandoff.test.tsx` reads the stored tabs after an unmount, which flushes, and nothing it
  asserts changed. `gatedSurfaces.test.tsx` writes the storage key literally, but only as a seed
  before render, so it did not change.
- `react.md` §21's rule on reading a stored value now says to flush before reading a coalesced one.

## Verification

Formatter, both linters, both suites, mypy, `npm run build -- --analyze`, the three `check:*` gates
and the doc, flag and path validators, by exit code. The feel of typing and of both drags over a
large result, and the time a 1,000-row page takes to draw, are owed (`docs/testing/owed.md`, the
render-scope row): the web tier is off by Andrew's decision of 2026-11-27.
