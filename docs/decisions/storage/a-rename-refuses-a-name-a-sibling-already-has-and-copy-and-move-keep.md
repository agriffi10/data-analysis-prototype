---
type: Decision
title: "A rename refuses a name a sibling already has, and Copy and Move keep merging"
description: "A rename onto a name a file or folder beside it already has is refused with the *choose a different name* advice and moves nothing, whatever `onConflict` says, and no rename offers Overwrite; the file-ops guard asks about the NAME before the keys, because the key unit alone merges a folder rename into a sibling whose files do not clash."
---

Renaming folder `f2` onto a sibling folder `f3` whose files did not clash used to move `f2`'s files
into `f3` and report *Renamed "f2" to "f3".* The plane's destination guard compares each derived
destination **key**, which is what keeps a copy or a move into an existing folder legal (*The
collision unit is the derived destination KEY*), and a rename travels as a move, so nothing stood in
its way. Andrew decided on 2026-11-29 that **Rename refuses a sibling's name, and Copy and Move keep
merging**, and on 2026-11-30 that the refusal offers **no Overwrite**, for files and folders alike.

**Where it is held.** For the rename gesture (`focommon.notify.gesture_of`), `check-destinations`
first asks whether anything holds the new name beside the item: it heads `{prefix}{name}` for a file
and lists `{prefix}{name}/` with one key for a folder, since a folder need have no placeholder. A
refused head or listing counts as taken. Either one refuses the item under the pass's `refuse` reason
whatever `onConflict` says, so a hand-built enqueue that answers overwrite is refused the same way.
Only a rename whose name is free goes on to the key sweep. The plane is the authority for a folder,
because the dialog is not on a hand-built request's path. A single file is renamed through the
objects API, whose move route heads the destination and refuses an existing key before it copies;
the browser asks `folderExists` first, since a file's key cannot collide with a folder of the same
name and the two would otherwise sit side by side. The browser sends a file rename with `overwrite: false` only, the collision prompt
draws no Overwrite, and the conflict review draws no overwrite link for a rename. A rename's
collision is told *Please choose a different name, or move what is there first.* with none of the
overwrite advice a copy or move collision gets.

**The race, and why the cheapest guard holds.** The file-ops lock is per space, so no other file
operation in the space can create the sibling between the check and the copy. An upload or a New
folder can, since they do not take the lock. The check runs in both guard passes, and the second runs
immediately before the transfer, so what remains is the window between that pass and the copy. A
sibling arriving there merges as a move would. That window is the one every file operation already
has for a key that arrives after the second pass, since the plane's copies are pinned to the source
rather than conditioned on the destination being absent; the rename adds no new exposure to it.
Closing it would need uploads to take the space lock, which is far out of proportion to two folders
merging.

**Do NOT** move the name check into the key sweep as a "does any key clash" test: the merge happens
exactly when no key clashes. **Do NOT** apply it to a move or a same-folder copy that carries a
`targetName`: those keep merging, and `test_a_move_or_copy_onto_an_existing_folder_still_MERGES`
holds it.

## History

### 2026-11-30

- **Settled:** found by the 2026-11-29 owed sweep (`docs/testing/sessions.md`); Andrew's decisions
  of 2026-11-29 (refuse) and 2026-11-30 (no Overwrite for either kind).
