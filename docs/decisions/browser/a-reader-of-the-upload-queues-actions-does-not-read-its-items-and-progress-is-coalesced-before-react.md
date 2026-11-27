---
type: Decision
title: "A reader of the upload queue's actions does not read its items, and progress is coalesced before it reaches React (SPEC-271)"
description: "**The upload queue is two contexts, and a component that only enqueues or steers reads `useUploadActions()`**: progress changes the items many times a second, and anything reading them renders each time, which once redrew the whole Files page per progress event. Progress reports and the folder refresh after a finished file are both merged in `uploadCoalescing.ts` before they reach React or the listing. **A reducer handed the state it already holds still commits**, so a repeat is dropped before the dispatch, never left to the reducer. `uploadRenderScope.test.tsx` holds the counts; a zero there is asserted beside the gesture's effect and a count above zero."
---

**What was wrong.** `UploadQueueProvider` built one context value holding the items and six
actions, rebuilt whenever an item changed. `FileBrowser` read it for `enqueue` alone, so every
progress event of every upload rendered the Files page: measured at `d63e8008a`, one event
re-walked 2,566 fibers and rendered every listed row and every upload row. Each XHR progress event
was dispatched as it arrived, a repeat included, and each finished file invalidated its folder's
listing, an infinite query that re-reads every loaded page.

**What holds now.**

- **Two contexts.** The actions are one object for the provider's life; the items change. Read the
  actions wherever nothing is drawn from the items. `useUploadQueue()` returns both and is for a
  reader that draws the items.
- **Progress is merged before React sees it.** The first report after an idle period is shown at
  once; reports within `UPLOAD_PROGRESS_FLUSH_MS` of a dispatch are held, the latest per item
  winning, and dispatched as one action. Latest-wins is safe because an upload reports one figure
  for the whole file, and a multipart upload's aggregate only rises.
- **A repeat is dropped before the dispatch.** `useReducer` has no eager bailout: a dispatch whose
  reducer returns the state it was given still runs the component and still commits. The reducer's
  `progress` arm does return its state when nothing moved, which keeps every row's item identical,
  but it is the drop that makes a repeat cost nothing.
- **A settled attempt forgets its held report**, so a retry never opens on the previous attempt's
  figures. A cancel is an abort, so that happens when the aborted upload resolves.
- **The folder refresh is merged per folder**: at once for the first finished file, then at most
  once per `UPLOAD_LISTING_REFRESH_MS` while files keep finishing, and once at unmount for a folder
  still waiting. Andrew chose this on 2026-11-27 over refreshing once at the end of a batch and
  over leaving it per file.

**Do NOT.**

- Do not read `useUploadQueue()` or `useUploadItems()` in a component that draws nothing from the
  items. The budget in `uploadRenderScope.test.tsx` fails when `FileBrowser` does.
- Do not decide whether to hold or drop a report from rendered state. A report can arrive in the
  same task as the upload's start, before that start has committed.
- Do not put a sticky "unmounted" flag in the provider. StrictMode unmounts and remounts it at
  mount, and the queue must still work afterwards; `stop()` on each coalescer is not sticky.
- Do not move the provider out of the signed-in shell to narrow what renders. Where it is mounted
  is what keeps an upload alive across pages.

**Not done, and why.** The uploads list is not windowed: once a tick renders one row, the list's
length no longer multiplies the cost of progress, and one button clears it. `lastModified` stays a
`Date` in the listing, which defeats TanStack's structural sharing: a listing page holds at most
25 rows and is now redrawn by a refetch at most once every two seconds.

## History

### 2026-11-27

- Settled by SPEC-271. Before and after counts, and the mutation run against each budget, are in
  `docs/spec-delivery/SPEC-271-an-upload-re-renders-its-own-row-and-nothing-else.md`.
