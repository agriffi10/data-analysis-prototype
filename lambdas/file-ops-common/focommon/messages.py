"""User-facing notification text for file-operations outcomes.

One place maps each stable reason code to friendly text, so every verb and its tests agree on the
wording. Kept ASCII — no smart quotes.

This module is the table and its wording; the resolution itself is ``cpcommon.messages``, which
also marks these codes valid so they pass ``TerminalError``'s raise-time validation.

**ONE BODY TABLE, FOUR PREFIXES.** Copy, move and delete share every reason — a protected folder
refuses all three, a lock waits for all three — but a user who pressed Delete must not read that a
copy failed. Three tables would let one reason drift into three sentences; one resolver would word
a delete refusal as a copy failure. So the bodies are written once, as clauses that complete any of
the three prefixes, and the caller picks the resolver by operation.

Writing bodies that complete three different prefixes is a real constraint on the wording, not a
formatting detail: a clause naming the operation ("...so nothing was copied") reads wrong under two
of the three prefixes, so the bodies say what is true of the ITEM instead.

**A RENAME IS A MOVE ON THE WIRE AND A FOURTH GESTURE IN THE SENTENCE.** It travels as a ``move``
whose one item carries a ``targetName`` and lands in the folder it already sits in, and a user who
pressed Rename must not read that something moved. So it has its own prefix and success verb, and
the one place it leaves the shared table is the advice that sends the user to "a different
destination": what a rename needs is a different NAME, and ``_RENAME_BODIES`` overrides just those
bodies rather than forking the table. A rename is never sent again with overwrite turned on, since
the plane refuses a rename onto a name a sibling already has whatever ``onConflict`` says, so a
rename's collision carries none of the overwrite advice ``_REASON_ADDITIONS`` gives a copy or move.

**AND A BODY WRITTEN FOR BEFORE THE COPY IS NOT SENT AFTER IT.** ``plan_superseded`` says nothing
was changed, the generic fault says try again, and delete-source's ``forbidden`` reads as having no
access; all are raised by verbs that run after the copy began, where some of it may have happened
and a retry meets what landed. Those verbs report through
``_AFTER_TRANSFER_BEGAN``, which re-words them the way ``operation_timed_out`` already words the one
failure that always arrives part-way.

**AND A BODY MAY NOT ASSERT THAT A COPY HAPPENED.** The two reasons a source survives —
``source_changed`` and ``source_delete_failed`` — arise on a ``move``, where the data now exists
twice, AND on a ``delete``, where nothing was copied at all. A body saying "you now have it in both
places" is a FALSE SENTENCE under the delete prefix, and it reinstates precisely the confusion the
separate ``delete_failed`` outcome exists to prevent. That clause belongs to the ``duplicate``
OUTCOME, which is per-item wording the notification spec owns; these bodies say only that the
original is still there.

**A body for a refusal whose cause the user may have made says only what holds for EVERY request that
reaches it, and names no step.** The folders the execution role denies at any depth are ordinary to
the browser, so the user made the one they are refused for; a sentence saying the app manages it is
false, and one suggesting a rename or another destination can be a step the plane refuses next — a
folder called ``user_settings`` cannot be renamed through this plane at all. The step is left to
the user, who can see where the item is.

**No raw AWS text is ever interpolated into any of these**: the detail on the exception is for the
logs and the Step Functions record, and the sentence the user reads is composed here.

**AND THE OUTCOME WORDING BELOW REUSES THOSE BODIES RATHER THAN RESTATING THEM.** Six of the
per-item outcomes carry a reason this table already words, and a second table for the item form
would be one code with two sentences — the twin this fleet spent a whole spec removing, arriving
inside one module. So an item's clause IS the body, taken through the resolver, and only the outcomes with no
body of their own are written out.

**A CONFLICT'S ADVICE IS KEYED ON ITS REASON RATHER THAN ON THE OUTCOME, BECAUSE THE TWO ANSWERS
COLLIDE FOR DIFFERENT REASONS.** Under ``refuse`` the destination simply holds something, and
turning overwrite on is the fix. Under ``overwrite`` the only thing that collides is an object
written AFTER the request was submitted, which the guard leaves alone precisely so that a file
arriving behind the user's back is not destroyed — and that user already had overwrite on, so
"send it again with overwrite turned on" names a setting they did not change and reads as a broken
feature. Keyed on the outcome there is one sentence for both answers, and it is the refuse one.

**AND A CONFLICT REASON WITH NO ENTRY GETS NO ADVICE RATHER THAN SOMEBODY ELSE'S.** An
outcome-level default is what made the overwrite answer wrong in the first place: a reason nobody
worded inherited the refuse sentence in silence. A future code losing the "cannot be undone"
warning is a sentence a reader can see is thin; a future code inheriting a false instruction is
not. ``test_file_ops_check_destinations`` holds the guard's own reason codes equal to the keys
here and inside ``_BODIES``, so a code nothing words reddens rather than borrowing — and the body
is held as well as the advice, because a code missing THERE falls through to the resolver's
fallback and reads "something went wrong." in front of advice about a destination.

**The outcome table is NOT registered as a resolver, and that is a decision rather than an
oversight.** ``Resolver.__init__`` ends by marking every key it was given a globally valid reason
code, so registering these would make ``TerminalError("duplicate")`` pass raise-time validation —
and ``outcomes.py``'s rule is that no member of the per-item vocabulary may ever be a whole-request
failure reason. A success sentence also cannot open with "Couldn't move that: ", but that is the
lesser argument.

Attributes:
  _BODIES: Reason code to the clause following the prefix. The cap bodies that can name a number
    carry a marker rather than the number, so the sentence is filled from ``config`` and cannot
    drift from the constant that enforces it. ``request_id_reused`` has no body because nobody is
    told it: it is one of ``cpcommon.messages.SILENT_REASONS``, and the run that wrote the plan
    under that id is the one whose outcome message — and whose ``requestId`` payload, which the
    browser settles its card on — the user should read.
  copy_resolver: The domain resolver under copy wording.
  move_resolver: The same table under move wording.
  delete_resolver: The same table under delete wording.
  _RENAME_BODIES: The bodies a rename words differently, because their advice is "a different
    destination", or none, where what a rename needs is a different name.
  rename_resolver: The table under rename wording, with ``_RENAME_BODIES`` laid over it.
  _AFTER_TRANSFER_BEGAN: The reason a whole-request failure is reported under once the copy has
    begun, for the reasons whose own body was written for a run that had changed nothing yet.
  _OUTCOME_CLAUSES: The per-item clause for the outcomes whose reason code has no body — the
    three terminal successes and the no-op. Everything else resolves through the table above.
  _TURN_OVERWRITE_ON: The advice a ``refuse`` collision earns, written once because both of that
    answer's reason codes give it.
  _REASON_ADDITIONS: The sentence a REASON adds after its body, asked before the outcome's. Every
    conflict is here, one entry per code, for the reason above: what a collision means, and
    therefore what to tell the user to do about it, is the answer's property and not the outcome's.
    A rename takes none of them, since each is advice about overwriting.
  _OUTCOME_ADDITIONS: The sentence an OUTCOME adds after its body, for the outcomes whose advice
    holds whatever the reason. One is left: a duplicate leaves the data in two places, which a body
    may not assert — see above.
  _SUCCESS_VERBS: The past-tense verb each gesture's summary opens with.
"""

from cpcommon import messages as _cpmessages

from . import config, outcomes, paths

_BODIES = {
    "no_items": "nothing was selected.",
    "invalid_items": "the list of files and folders is malformed.",
    "too_many_items": (
        "you can work on at most {maxItems} files or folders at a time. Please select fewer."
    ),
    "selection_too_large": (
        "that selection is too large to submit in one go. Please select fewer files or folders."
    ),
    "invalid_operation": "that is not something this can do.",
    "space_root_not_an_item": (
        "a whole space can't be worked on in one go. Please pick the folders and files inside it."
    ),
    "invalid_destination": "no destination was given, or it is malformed.",
    "unexpected_destination": "a destination was given for something that does not take one.",
    "invalid_conflict": "the request did not say what to do about files that already exist.",
    "invalid_submitted_at": "the request carried a submission time that cannot be right.",
    "invalid_target_name": (
        "one of those names cannot be used. A name cannot be empty, contain a slash, start or "
        "end with a space, or be longer than {maxNameLength} characters."
    ),
    "colliding_item_names": (
        'two of the things you selected would both end up called "{itemName}" in the same place. '
        "Please do them one at a time."
    ),
    "destination_inside_source": (
        "one of the folders you selected would end up inside itself. Please pick a destination "
        "outside it."
    ),
    "destination_folder_locked": (
        "that folder is managed for you, so things cannot be put into it."
    ),
    "destination_name_kept_for_app": (
        "its name there is one the app keeps for its own folders, so it cannot be put there under "
        "that name."
    ),
    "destination_folder_reserved": (
        "that folder, or one it sits in, has a name the app keeps for its own folders, so folders "
        "and groups of files cannot be put into it."
    ),
    "destination_name_reserved": (
        "that name belongs to a folder the app manages there. Please choose a different "
        "destination, or give it a different name first."
    ),
    "source_folder_undeletable": "that folder is managed for you and cannot be moved or deleted.",
    "results_folder_not_deletable": (
        "query results are managed for you and cannot be moved or deleted."
    ),
    "reports_folder_not_deletable": (
        "data-quality reports are managed for you and cannot be moved or deleted."
    ),
    "archive_read_only": (
        "the archive folder is read-only, so what is inside it cannot be moved or deleted."
    ),
    "settings_folder_not_a_source": (
        "that folder is managed for you. It cannot be copied, moved or deleted."
    ),
    "marker_not_deletable": (
        "that file is there to protect a folder. It cannot be copied, moved or deleted - a copy "
        "of it could never be removed either."
    ),
    "overlapping_items": (
        "one of the folders you selected already contains another one. Please select them one at "
        "a time, or select just the folder that holds them."
    ),
    "too_many_objects": (
        "those folders hold more than {maxObjects} files between them. Please work on fewer "
        "folders at a time."
    ),
    "selection_too_large_to_expand": (
        "those folders hold too much data to do in one go. Please work on fewer folders at a time."
    ),
    "object_too_large": (
        "one of those files is too large for this to handle, so nothing was changed. Please "
        "leave it out of the selection."
    ),
    "source_missing": "one of those files is no longer there. Please refresh and try again.",
    "source_empty": "there was nothing inside it.",
    "destination_occupied": (
        "something is already in the way there. Please move what is there, or choose a different "
        "destination."
    ),
    "destination_occupied_late": (
        "something was put in the way there while this was being prepared. Please look at the "
        "destination, then try again."
    ),
    "destination_changed_since_submit": (
        "something was put there after this was sent, so what is there was left alone rather than "
        "replaced."
    ),
    "copy_failed": "some of the files could not be copied.",
    "transfer_results_unreadable": (
        "the files were copied but the record of what happened could not be read back, so nothing "
        "was removed. Please look at the destination before trying again."
    ),
    "source_changed": (
        "it was changed while this was running, so the original was left where it is. Please look "
        "at it before trying again."
    ),
    "source_delete_failed": (
        "the original could not be removed, so it is still where it was. Please look at it before "
        "trying again."
    ),
    "delete_refused": (
        "part of it is in a place the app does not let it be removed from, so it was left alone."
    ),
    "write_refused": (
        "part of it would land in a folder with a name the app keeps for its own folders, so it "
        "was left alone."
    ),
    "plan_unreadable": "the working list for that could not be read back.",
    "plan_superseded": (
        "another request for that space was already in flight. Nothing was changed. Please try "
        "again."
    ),
    "plan_superseded_mid_transfer": (
        "another request for that space got in the way part-way through, so some of it may have "
        "happened and some may not. Please look at the folder before trying again."
    ),
    "transfer_interrupted": (
        "something went wrong part-way through, so some of it may have happened and some may "
        "not. Please look at the folder before trying again."
    ),
    "operation_timed_out": (
        "it took too long and was stopped part-way, so some of it may have happened and some may "
        "not. Please look at the folder before trying again, and give it about "
        "{lockGraceMinutes} minutes - that space stays busy for that long afterwards."
    ),
    "lock_wait_exhausted": (
        "something else was already working in that space and had not finished. Nothing was "
        "changed. Please try again in a few minutes."
    ),
}


def _markers() -> dict:
    """Returns the fill values every body's markers are resolved from.

    Kept beside the table so a cap named in a sentence cannot drift from the constant that enforces
    it — the number a user reads and the number the request is refused against are the same object.

    Args:
      None.

    Returns:
      The marker fills, as strings — the resolver substitutes by ``str.replace``, so an int is a
      ``TypeError`` at the one moment a sentence is being composed to report a failure.

    Raises:
      None.
    """
    return {
        "maxItems": str(config.FILE_OPS_MAX_ITEMS),
        "maxObjects": f"{config.FILE_OPS_MAX_OBJECTS:,}",
        "maxNameLength": str(config.MAX_TARGET_NAME),
        "lockGraceMinutes": str(
            (config.STALE_LOCK_SECONDS - config.MACHINE_TIMEOUT_SECONDS) // 60
        ),
    }


copy_resolver = _cpmessages.register(
    _BODIES,
    prefix="Couldn't copy that: ",
    access_denied="You don't have access to copy those files.",
    fallback="something went wrong.",
    blank_unfilled=True,
)

move_resolver = _cpmessages.register(
    _BODIES,
    prefix="Couldn't move that: ",
    access_denied="You don't have access to move those files.",
    fallback="something went wrong.",
    blank_unfilled=True,
)

delete_resolver = _cpmessages.register(
    _BODIES,
    prefix="Couldn't delete that: ",
    access_denied="You don't have access to delete those files.",
    fallback="something went wrong.",
    blank_unfilled=True,
)

_RENAME_BODIES = {
    "destination_occupied": (
        "something by that name is already there. Please choose a different name, or move what is "
        "there first."
    ),
    "destination_occupied_late": (
        "something by that name was put there while this was being prepared. Please choose a "
        "different name, or move what is there first."
    ),
    "destination_name_reserved": (
        "that name belongs to a folder the app manages there. Please choose a different name."
    ),
    "destination_name_kept_for_app": (
        "that name is one the app keeps for its own folders. Please choose a different name."
    ),
}

rename_resolver = _cpmessages.register(
    {**_BODIES, **_RENAME_BODIES},
    prefix="Couldn't rename that: ",
    access_denied="You don't have access to rename that.",
    fallback="something went wrong.",
    blank_unfilled=True,
)

_RESOLVERS = {
    "copy": copy_resolver,
    "move": move_resolver,
    "rename": rename_resolver,
    "delete": delete_resolver,
}

_AFTER_TRANSFER_BEGAN = {
    _cpmessages.UNEXPECTED_ERROR: "transfer_interrupted",
    _cpmessages.MALFORMED_EVENT: "transfer_interrupted",
    _cpmessages.FORBIDDEN: "transfer_interrupted",
    "plan_unreadable": "transfer_interrupted",
    "plan_superseded": "plan_superseded_mid_transfer",
}


def resolver_for(operation: object) -> _cpmessages.Resolver:
    """Returns the resolver whose wording matches the gesture the user asked for.

    Falls back to the copy resolver for an unrecognised operation rather than raising. This is
    reached only on a request malformed enough that the operation itself was refused, and the
    alternative — raising while composing the sentence that reports a refusal — replaces a bad
    message with no message at all.

    Args:
      operation: The request's gesture — its operation, or ``rename`` for the move that renames
        in place — which may be anything on a malformed request.

    Returns:
      The matching resolver.

    Raises:
      None.
    """
    return _RESOLVERS.get(operation, copy_resolver) if isinstance(operation, str) else copy_resolver


def failure_message(operation: object, reason: str, tokens: dict | None = None) -> str:
    """Composes the whole sentence an actor reads for a failed request.

    **The exception's DETAIL is not a source here, and that separation is deliberate.** A detail
    can quote a folder name the actor supplied and exists for the logs and the Step Functions
    record; it is operator text, and rendering it would put raw internals in front of a user. The
    ``tokens`` mapping is the opposite channel — values a raise site provides precisely because a
    body names a marker for them.

    Args:
      operation: The request's operation, which selects the wording.
      reason: The stable reason code.
      tokens: Marker fills from the raise site, for the bodies that name one.

    Returns:
      The user-facing sentence.

    Raises:
      None.
    """
    return resolver_for(operation).message(reason, **_markers(), **(tokens or {}))


def after_transfer_began(reason: str) -> str:
    """Returns the reason a failure is told under when it ended a run whose copy had begun.

    A verb running after the copy started can still raise a reason worded for a run that changed
    nothing — a superseded plan says so outright, and a fault says try again — and a retry then
    meets what the first attempt left. The reasons with no such claim pass through unchanged.

    Args:
      reason: The stable reason code the failure carries.

    Returns:
      The reason to word the notice from.

    Raises:
      None.
    """
    return _AFTER_TRANSFER_BEGAN.get(reason, reason)


_OUTCOME_CLAUSES = {
    outcomes.MOVED: "it was moved.",
    outcomes.COPIED: "it was copied.",
    outcomes.DELETED: "it was deleted.",
    outcomes.NOOP: "it is already there under that name, so nothing changed.",
}

_TURN_OVERWRITE_ON = (
    "Sending it again with overwrite turned on replaces what is there, and that cannot be undone."
)

_REASON_ADDITIONS = {
    "destination_occupied": _TURN_OVERWRITE_ON,
    "destination_occupied_late": _TURN_OVERWRITE_ON,
    "destination_changed_since_submit": (
        "Please look at the destination - sending it again now would replace what is there, and "
        "that cannot be undone."
    ),
}

_OUTCOME_ADDITIONS = {
    outcomes.DUPLICATE: (
        "This data is now in both places, and only you can decide which copy to keep."
    ),
}

_SUCCESS_VERBS = {"copy": "Copied", "move": "Moved", "rename": "Renamed", "delete": "Deleted"}


def item_clause(operation: object, record: dict) -> str:
    """Composes what one item's line says, after its name.

    An outcome that carries a reason the table already words RESOLVES THROUGH THAT TABLE rather
    than through a second one — the same code cannot come to have two sentences. Only the
    outcomes with no body of their own are written out, and some append the sentence their body is
    forbidden from carrying.

    **Which table the addition comes from is decided by what the advice depends on.** A collision
    means different things under the two answers to ``onConflict``, so its advice is the reason's;
    a duplicate's holds whatever the reason and MUST be the outcome's, because ``source_changed``
    and ``source_delete_failed`` are also a ``delete_failed``'s reasons, where "this data is now in
    both places" is the false sentence that outcome exists to prevent. The two tables therefore
    name disjoint keys and nothing today depends on the order below; the reason is asked first so
    that a reason worded later cannot be shadowed by an outcome's default, which is the shape the
    conflict advice was wrong in. A rename takes no reason's addition at all, because every one of
    them is advice about overwriting and a rename onto a taken name is refused whatever the answer.

    Args:
      operation: The request's gesture — its operation, or ``rename`` — which selects the wording.
      record: One outcome record, carrying its outcome and any reason.

    Returns:
      The clause, always a whole sentence or two.

    Raises:
      None.
    """
    outcome = str(record.get("outcome") or "")
    reason = str(record.get("reason") or "")
    if outcome in _OUTCOME_CLAUSES:
        base = _OUTCOME_CLAUSES[outcome]
    else:
        base = resolver_for(operation).body(reason or outcome, **_markers())
    advised = _REASON_ADDITIONS.get(reason) if operation != "rename" else None
    addition = advised or _OUTCOME_ADDITIONS.get(outcome)
    return f"{base} {addition}" if addition else base


def _plural(count: int, thing: str = "item") -> str:
    """Renders a count with its noun, so no sentence reads "1 items".

    Args:
      count: How many.
      thing: The singular noun.

    Returns:
      The phrase.

    Raises:
      None.
    """
    return f"{count} {thing}" if count == 1 else f"{count} {thing}s"


def _renamed_phrase(done: list, new_name: str) -> str:
    """Renders a finished rename as its old name and its new one.

    The old name is the record's label, which is the item's own name for every outcome a rename
    can succeed with; the new one is the request's ``targetName``, which no record carries.

    Args:
      done: The records that reached the rename's success outcome.
      new_name: The name the item was renamed to.

    Returns:
      ``"old" to "new"``, or an empty string when there is not exactly one record or either name
      is missing, so the caller falls back to a count.

    Raises:
      None.
    """
    old = done[0].get("label") if len(done) == 1 else None
    if not isinstance(old, str) or not old or not isinstance(new_name, str) or not new_name:
        return ""
    return f'"{paths.shorten_for_display(old)}" to "{paths.shorten_for_display(new_name)}"'


def outcome_summary(
    operation: object, records: list, folder: str = "", named: int = 3, renamed_to: str = ""
) -> str:
    """Composes THE ONE SENTENCE a finished run produces, whatever mix of outcomes it holds.

    One message per run rather than one per item: a selection at the cap would otherwise flood an
    inbox that is capped at 200 rows and read whole on every poll. So the counts carry the run and
    a BOUNDED sample carries the detail, with an explicit tail saying how many were not named — a
    sample a reader could mistake for the whole list is worse than a count alone.

    **A mixed run names what SUCCEEDED as well as what did not.** "2 of 5" answers the question a
    user actually has, where a message listing only refusals reads as though nothing worked.

    **AND THE OPENING IS NEUTRAL RATHER THAN A DENIAL, because the residue is not all failure.**
    Partitioning on "the operation's success outcome, or not" is the obvious split and it makes the
    sentence contradict itself on the two outcomes that matter most: a ``duplicate`` DID reach the
    destination — the link even points there — so "Nothing was moved" is false and is followed
    immediately by a clause saying the data is now in both places; and a ``noop`` is a success that
    did nothing, which a denial reports as a failure. "N need your attention" is true of every
    member of the residue, which is the only thing they have in common.

    **A RENAME NAMES THE TWO NAMES RATHER THAN THE FOLDER**, because the folder is the one thing
    that did not change: "Renamed 1 item to "reports"" reads as a move into ``reports``.

    Args:
      operation: The request's gesture — its operation, or ``rename``.
      records: Every item's terminal outcome record.
      folder: The destination folder's own name, as a person would say it; empty for a delete,
        which has none.
      named: How many refused items the sentence names before it says "and N more".
      renamed_to: A rename's new name, which the finished sentence names beside the old one.

    Returns:
      The whole sentence.

    Raises:
      None.
    """
    verb = _SUCCESS_VERBS.get(operation) if isinstance(operation, str) else None
    verb = verb or _SUCCESS_VERBS["copy"]
    performed = "move" if operation == "rename" else operation
    success = outcomes.TERMINAL_SUCCESS.get(performed) if isinstance(performed, str) else None

    done = [r for r in records if r.get("outcome") == success]
    rest = [r for r in records if r.get("outcome") != success]
    where = f' to "{paths.shorten_for_display(folder)}"' if folder else ""
    if operation == "rename":
        where = ""

    if not rest:
        renamed = _renamed_phrase(done, renamed_to) if operation == "rename" else ""
        return f"{verb} {renamed or _plural(len(done))}{where}."
    needs = "needs" if len(rest) == 1 else "need"
    if not done:
        opening = f"{_plural(len(rest))} {needs} your attention:"
    else:
        opening = (
            f"{verb} {len(done)} of {_plural(len(records))}{where}. "
            f"{len(rest)} {needs} your attention:"
        )

    lines = [
        f'"{paths.shorten_for_display(str(r.get("label") or ""))}" - {item_clause(operation, r)}'
        for r in rest[:named]
    ]
    remaining = len(rest) - len(lines)
    tail = f" And {_plural(remaining, 'other')} not listed here." if remaining > 0 else ""
    return f"{opening} {' '.join(lines)}{tail}"
