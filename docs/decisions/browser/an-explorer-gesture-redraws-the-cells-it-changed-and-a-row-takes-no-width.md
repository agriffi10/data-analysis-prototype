---
type: Decision
title: "An Explorer gesture redraws the cells it changed, and a row takes no width (SPEC-273)"
description: "**The grid's rows are a memoised `ExplorationGridRow` whose props keep their identity across a column drag, a cursor move in another row and a presentation-only edit**: the columns come from the geometry's width-free `visibleRowColumns`, the widths reach the cells through the `<colgroup>` alone, the selection arrives as primitives from `rowSelection(row)`, and the page formatting is computed from `rowColumns`. **Any prop built in render, or derived from the width-carrying list or the whole `presentation`, redraws all 1,000 cells on every pointer move while every suite stays green**; the budgets in `explorerRenderScope.test.tsx` are what fail. The statement is memoised on the exploration's source and query, never the exploration. The Explorer's tabs reach storage through `lib/coalescedWrite.ts`, so **a test reads them only after `flushStoredTabs()`**, which every reader calls first, negative reads most of all."
---

**What was wrong.** A column's width is part of the tab's presentation, which sits at the top of the
workspace. Every column object the geometry built carried its width, and the rows, the page's
formatting and the selection were all derived from those objects. So one pointer move of a drag
rebuilt every column, redrew every cell on the page and wrote every tab to session storage.
Measured at `229cd8f8c` on a 100-row by 10-column page: 3,516 fibers, 1,000 cells and 2,382
characters per move. The selection was answered per cell by searching the column list, so a cursor
move redrew all 1,000 cells too. The value picker searched the selection for every listed row on
each tick.

**What holds now.**

- **A row takes no width.** `useColumnGeometry` builds `rowColumns` without widths and adds widths
  in a second memo, so a drag changes `all` and `visible` and leaves `rowColumns`,
  `visibleRowColumns` and everything derived from them as they were. The pinned offsets are keyed on
  the pinned columns' widths alone.
- **A row's share of the selection is primitives.** It is a string of selected positions and the
  cursor's position, so a row the gesture did not touch compares equal. Positions come from a map
  built once per column set.
- **The memo chain is stable end to end.** The tab actions are stable, the workspace's
  `onPresentationChange` is a `useCallback`, and the region memoises the visible names. The names are
  what keep `selectRow`'s identity, which every row takes.
- **The picker's rows are memoised on primitives**, and their one handler reads the selection
  through a ref set in a layout effect. Membership is a set keyed by `valueKey`, which agrees with
  `sameValue`: a bare number on a numeric column is keyed by its value.
- **The tabs are stored as SPEC-272 stores the Query tabs.** The mount state is written at once, and
  later changes `EXPLORATION_TABS_PERSIST_DELAY_MS` after the first unwritten one. The hook flushes on
  unmount, on `pagehide` and before a change made under another username. Storing stays in effects, so an action after unmount writes nothing.

**Do NOT.**

- Do not hand `ExplorationGridRow` a column object that carries its width, an object or closure
  built in render, or anything memoised on the whole `presentation`. Each variant was mutated and
  redrew all 1,000 cells.
- Do not memoise the statement on the exploration. A presentation edit is a new exploration with
  the same source and query.
- Do not read the stored tabs in a test without `flushStoredTabs()`, or inside a `waitFor` that may
  happen to outlast the delay. A test starting a timed window first flushes whatever the page's own
  loading left pending, or that write lands inside the window.
- Do not window the grid or the picker for this. A page is 100 rows and the picker lists at most
  1,000 values; once a gesture redraws what it changed, neither length multiplies its cost.

**Accepted costs.** A change made in the last 300 ms before the browser is killed without a
`pagehide` is not restored, as SPEC-272 accepted for the Query tabs. Andrew has not ruled on it.

## History

### 2026-11-29

- Settled by SPEC-273. Before and after counts, and the mutation run against each budget, are in
  `docs/spec-delivery/SPEC-273-the-explorers-grid-redraws-the-cells-a-gesture-changed.md`.
