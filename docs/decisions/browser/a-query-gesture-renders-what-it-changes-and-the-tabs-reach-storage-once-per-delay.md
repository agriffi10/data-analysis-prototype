---
type: Decision
title: "A Query gesture renders what it changes, and the tabs reach session storage once per delay (SPEC-272)"
description: "**State that changes on every keystroke or pointer move lives in the component it changes**: the split in `EditorSplitColumn`, the column widths in `QueryResultsRegion`, and the heavy parts (`QueryResultRows`, `SchemaBrowser`) are memoised on props that keep their identity across a gesture. **A latest-value ref read by a click is set in a LAYOUT effect**: set in a passive one, a click landing between a commit and its passive effects acted on the tab that was active a render ago, and nothing but one suite case caught it. The tabs are written through `lib/coalescedWrite.ts`, so **a test reads the stored tabs only after a flush** (the fake clock past `TAB_PERSIST_DELAY_MS`, or an unmount), a negative read most of all. `queryRenderScope.test.tsx` holds the counts."
---

**What was wrong.** Everything that changes many times a second in the Query workspace was held at
its top: the SQL being typed, the split's height during a divider drag, a column's width during a
column drag. Nothing below was memoised, so each of the three re-walked the whole page, a 1,000-row
result included, and rendered the rail, the tab strip, the toolbar, both drawers and every dialog.
Measured at `99d0fa484` on a 200-row result: 2,986 fibers per gesture. Every keystroke also wrote
every tab to session storage.

**What holds now.**

- **The split lives in `EditorSplitColumn`**, which takes the editor and the results as elements.
  Elements the workspace built are the same objects on a render the column starts itself, so React
  skips both subtrees.
- **The column widths live in `QueryResultsRegion`**, which stays mounted across paging and both
  kinds of tab switch while the table beneath it unmounts. The rows never read the widths, which
  reach the cells through `<colgroup>`.
- **Stable identities.** `useQueryTabs`' actions, the run engine's functions and `useTabRuns`' bound
  pair keep their identity for their owner's life, and `QueryRunsProvider` memoises both context
  values. The rail is handed one `TableActions` whose handlers delegate through a ref, and whose
  `canViewSourceFiles`, called while the rail renders, is a function of the connections alone.
- **A ref a click reads is set in `useLayoutEffect`.** Layout effects run inside the commit, so no
  event can land before them. `useTabRuns` set its ref in a passive effect first: opening a saved
  query and pressing Run in the next event submitted into the previous tab, because the click
  arrived before the passive effect ran. A browser can dispatch an event in that window too.
- **The tabs are stored through a coalesced writer**, 300 ms after the first unwritten change and
  never pushed back by later ones. The mount state is written at once, so a fresh session's first
  tab keeps its id across a remount and its run is not dropped as an orphan. The hook flushes on
  unmount, on `pagehide` and before a change made under another username. Storing stays in effects,
  so an action that lands after unmount writes nothing and starts no timer.

**Do NOT.**

- Do not lift the split, the widths, or any other per-pointer-move state back into
  `QueryWorkspace` to share it. The budgets in `queryRenderScope.test.tsx` fail when it is.
- Do not hand the rail, or any memoised child, an object or closure built in render. A delegate
  through a ref is for handlers called on an event, never for a function called while rendering.
- Do not read a test's stored tabs straight after a gesture, or inside a `waitFor` that may happen
  to outlast the delay. Flush first. An assertion that something was NOT stored passes for the wrong
  reason while a write is merely pending.
- Do not add a sticky "unmounted" flag to the writer. StrictMode unmounts and remounts at mount;
  keeping the writes in effects is what fences off a late action.
- Do not window the result grid to cut a gesture's cost. Andrew decided on 2026-11-27 to memoise,
  keep the 1,000-row cap, and time a large page on the deployed build first.

**Accepted costs.** Text typed in the last 300 ms before the browser is killed without a `pagehide`
is not restored. Column widths reset when the window crosses below `tablet` and back, since the
region holding them is not mounted there, and for the same reason a divider drag still in progress
when the window crosses below `tablet` is dropped. None of the three has been ruled on by Andrew. The first two are
the spec author's and reversible in a line; the third was found at build and would take reversing
the divider's rule that a release after the tree is gone stores nothing.

## History

### 2026-11-28

- Settled by SPEC-272. Before and after counts, and the mutation run against each budget, are in
  `docs/spec-delivery/SPEC-272-typing-and-dragging-leave-the-query-results-and-the-rail-alone.md`.
