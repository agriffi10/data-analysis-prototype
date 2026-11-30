# The shared layer — `control-plane-common/cpcommon/`

Every control-plane verb imports this code, and so does the API. `cpcommon` owns the
**algorithm**; a domain layer owns its **wording**. The rule that keeps it that way, and the reason a
domain layer must never import another, are in
[`best-practices/lambdas/lambdas.md`](best-practices/lambdas/lambdas.md).

This page is the long-form *why* behind the modules whose reasoning outgrew a docstring — sizing
evidence, rejected designs, and the traps. Read the entry for the module you are changing; you will
not need the rest. Where a claim is a settled project decision, the authority is `docs/decisions/control-planes/`
— this records the working detail and the evidence, not the decision.

| Module | Holds |
|---|---|
| `actor` | the trusted actor a message carries — and it may not verify one |
| `athena` | the bounded query runner and the DDL poll |
| `auth` | token verification and the principal it yields — **the API's only, now** |
| `bounded_read` | reading a bounded head of an object, or a Parquet file's footer alone, without polars' cloud reader |
| `budget` | a deadline for optional calls that run after a verb's real work, and a cap on how long any one call is waited for |
| `cas` | the ETag compare-and-swap retry loop, and the two conditional-write codes told apart — a compare-and-set retries on either, a conditional COPY does not |
| `clients` | lazy, cached boto3 and JWKS client factories |
| `cognito` | user pool lookups |
| `columns` | the column-name rule |
| `config` | env-derived configuration, resolved on first access |
| `ddl` | `CREATE EXTERNAL TABLE` generation, with the storage clause injected |
| `errors` | the error vocabulary, and the one decoder of a Step Functions `Cause` |
| `events` | the SQS envelope parse, the task-input readers, and `in_vocabulary` — the type-checked closed-vocabulary test every plane uses instead of a bare `in` |
| `glue` | Glue catalog reads shared by the planes that read a live table |
| `jwks` | the cooldown JWKS client |
| `lock` | the object-lock protocol: conditional acquire, staleness steal, release by overwrite |
| `messages` | the failure-message resolver a domain layer extends, and the reasons nobody is told |
| `notify` | the FIFO notifications send, its dedup id, and `is_silent` — the test a plane's `emit_failure` reads before telling anyone |
| `observability` | structured logging — the one door to `log-foundry` |
| `parquet_trailer` | where a Parquet file's footer sits, from its size and last eight bytes — the one set of trailer checks both footer readers share |
| `paths` | key containment: is this key inside the root I authorized? |
| `registry` | shared-space registry reads |
| `results` | where a plane's Athena statements write their output, and the proof an execution's output is the caller's own |
| `s3_listing` | listing past the 1,000-key pagination boundary |
| `transfer` | the bulk-copy engine: manifest writer, batch copier, Map Run result reader. A line may ask not to overwrite, and a refused write is resolved by comparing the two objects rather than reported as a collision |
| `type_mapping` | the one polars→Hive type mapping |

---

## `cpcommon/__init__.py` — the layer's import-free root

`cpcommon/__init__.py` must not import anything, and this is load-bearing rather than
tidiness (SPEC-137 FR-001).

Anything imported from the package root runs for every function that imports `cpcommon` at
all, whether or not that function uses it. Three functions — `pre-signup`, `post-confirmation`
and `notifications-writer` — reach for one or two modules and set almost none of
`cpcommon.config`'s environment.

**The original reason was a fail-fast, and it expired.** `cpcommon.config` used to call
`_require()` on six variables **at import time**, so a single import added to the root broke
all three at cold start — on `pre-signup` a Cognito trigger, so it broke sign-up itself. That
is not hypothetical: it shipped, and it broke sign-up for nine days. SPEC-156 FR-004 moved
that resolution to **first access**, because the eager version was also the reason
`notifications-writer` could not import `cpcommon.auth` and carried a second copy of the
fleet's JWKS verifier.

**The rule survives its original reason, on cold-start cost.** The root is imported by every
control-plane verb, so a submodule imported there is paid for fifteen times over —
`type_mapping` alone would pull polars — about 180 MB installed at 1.44.2 on Linux x86_64, where
1.12 was about 100 MB — onto functions that never read a Parquet footer.

Pinned by `test_layer_import_safety.py`, which holds the property with **two** mechanisms
because neither covers the other: an AST scan of each singleton's whole file against a
per-function allowlist (it sees a `cpcommon` import in a **function body**, which runs on a
later branch rather than at cold start), and a **subprocess** import of each singleton with
the six variables withheld (it sees what a module actually *touches*, including through a
module it never names). An in-process test can do neither, because `conftest.py` stamps the
six variables before collection.

The package is a package (`/opt/python/cpcommon/` in the image) rather than flat modules so its
module names (`config`, `auth`, …) cannot collide with the domain layers' or
`shared-space-common`'s under one pytest run — and, in one image where every function can resolve
everything on `/opt/python`, cannot collide with a function's own modules either.

## `cpcommon/actor.py` — why the reader may not verify

`trusted_actor` takes the `identity` block the API stamped onto a queue message and returns the
actor it names. It makes no network call, reads no environment variable, and imports neither `jwt`
nor `cpcommon.auth` — asserted by an import sweep over the module, not by a docstring asking
nicely.

**The prohibition is the interesting part, because the obvious instinct is the wrong one.** A
reader that could fall back to verifying a token looks like defence in depth and is the opposite:
it is a second answer to a question already answered, in a module whose whole premise is that the
question was answered elsewhere. The fleet had five of those and they had drifted; the cost of the
fifth was not that any one was wrong, it was that nobody could say which one a request had used.

What the trust actually rests on is **who may write the queue**, not on a signature. The API's
execution role holds `sqs:SendMessage` on every request queue and no portal-role policy can write
one — SPEC-200 FR-008. The second half is enforced by a `.tftpl` sweep derived from the modules on
disk rather than from a list; the first is checked by count, not by name. If that grant is ever widened, no amount of verification here would help, because a principal
that can write the queue can write the block.

**Two rules earn their keep against fixtures that all look alike.**

The flat top-level `actor` field is never consulted. On table-share, file-send, archive and
file-ops that field holds the raw ID token in any message enqueued before the API stopped sending
one, and a raw JWT and a username are both non-empty strings — so a reader shaped "take the block,
fall back to the field" passes every well-formed fixture ever written and builds an S3 prefix, a
Glue database name and a notification recipient out of a 900-character token on the first message
carrying the token and no block. The block goes into a local and nothing else is read at all.

And the actor is checked against `config.CATALOG_IDENTIFIER_RE` rather than for presence, which is
what makes the JWT case *fail* rather than merely be odd. Mutating that check to a truthiness test
reddens the reader's own suite in seven places — and leaves every plane's suite green, which is the
measurement that says the shape rule is the guard and the call sites cannot be.

`assurance` fails closed on anything outside `ACCEPTED_ASSURANCE`, **including an absent value**.
Nothing mints anything but `interactive` today, so the refusal is unreachable in production, and
that is its purpose: when a later arc mints a machine principal, every plane refuses it until that
plane is deliberately widened, rather than silently treating it as a person at a keyboard. The set
is defined once, here, and a sweep fails if a second module declares its own.

## `cpcommon/ddl.py` — why the storage clause is injectable

Identifier quoting, the column body, `PARTITIONED BY`, the projection `TBLPROPERTIES` and
the statement assembly are shared across the arcs. The **storage clause** is deliberately
not (SPEC-111 FR-001/FR-002), because the two arcs disagree on purpose:

- table-builder writes JSON with the **OpenX** SerDe — its shipped behaviour, unchanged.
- data-quality writes it with the **Hive** SerDe, because AWS documents OpenX as
  potentially non-deterministic around nulls, and the whole data-quality JSON story is
  "a null means the key was missing".
- data-quality also builds a single-column raw-line table with `LazySimpleSerDe` that has
  no analogue in table-builder at all.

So `storage` is injectable: pass nothing and you get the table-builder defaults; pass a
`Storage` and you get exactly your clause plus your properties. A domain's SerDe choice
belongs in that domain's layer, next to the reason for it — not in a shared `if fmt ==`
ladder that reads as if one of the two arcs is wrong.

The consolidation itself (from `table-builder-infer-schema/ddl.py`, SPEC-069) was the same
move as `cpcommon.type_mapping`: the projection-props logic is fiddly, easy to get subtly
wrong, and must not exist twice.

**It decides what a column naming a partition key becomes.** Such a column cannot be declared
under its own name — matched through `columns.fold`, because Athena refuses the pair as "Column
repeated in partitioning columns". `declare_columns` pairs each data column with what the table
declares for it: for a format in `POSITIONAL_FORMATS`, where the SerDe takes fields in order,
the column is kept in its place under `<fold>_in_file` (then `_2`, `_3`, … until its fold is free
of every kept column, partition key and earlier rename, cut to Glue's 255 bytes), because
leaving it out moves every later column onto the wrong field; elsewhere it is left out.
`body_columns` is the declared list the body renders, and table-builder's refresh verbs and
data-quality's queries and report read it or `declare_columns` rather than repeat the rule: a name the body left out
does not fail a query, it binds to the partition column. The list's ORDER is the create's, and the
refresh's write re-orders it: for a positional format it re-sorts the declared columns onto the
live table's order and appends what is new, because there the order is a contract with every file
already in the folder rather than a presentation choice. (The refresh's diff indexes the list by
name and emits no order at all.)

## `cpcommon/type_mapping.py` — polars, and the barrier that used to be there

This module imports **polars**, and `cpcommon` is reachable from every control-plane verb.

> **The import barrier is GONE.** While the fleet shipped as zips, importing this from a verb
> that did not also carry a polars layer was an `ImportError` at **cold start**, and only
> `table-builder-infer-schema` and `data-quality-inspect-source` carried polars. One image now
> installs it once, so **every** function can import this file successfully. That is the
> "strictly wider import surface" the container arc names as the one thing it makes worse.

Two consequences, and the second replaces the old rule:

- `cpcommon/__init__.py` still imports no submodules, so this file is loaded only when something
  explicitly imports it. Keep it that way — not because an import would now *fail*, but because a
  package that drags polars into every cold start pays for it in every function's init time.
- **Nothing will stop an accidental import any more.** The old protection was the packaging: a verb
  that should not use polars could not. What replaces it is the AST sweep the arc records, and
  reviewing what a verb imports — which is exactly why the arc says the sweep, not the packaging,
  is what pays for the wider surface.

## `cpcommon/observability.py` — the field rule's edges

The field rule itself is a **Key Decision** and lives in `docs/decisions/control-planes/` (SPEC-130) —
read it before instrumenting any call site. Recorded here are the three things about it that
are working detail rather than decision.

**The stack-trace exemption, decided rather than overlooked (user decision, 2026-07-23).**
`log-foundry`'s `end_event` attaches `traceback.format_exception` to every failed span, and
that walks the `__cause__` chain — so an exception whose cause quotes a cell (a polars parse
error naming the value it could not convert) carries that text into `error.stack` no matter
what a call site does. Accepted, not stripped: `logs/` is admin-only, and a stack is
diagnostic metadata an admin debugging a failed run needs. The rule binds what a verb
*chooses to put in a field*; it does not bind an automatic traceback. **Do not read a stack
trace as licence to relax the field rule.** Pinned by
`test_ACCEPTED_the_span_error_stack_may_carry_file_contents`.

**The email hazard is mechanical, not hypothetical (SPEC-137 FR-005).** A Cognito trigger
event carries `request.userAttributes.email`, so a single `info("signup", event=event)` — the
most natural line anyone writes while debugging a trigger — publishes it. **Never log a raw
trigger event, an attributes map, or any dict you did not build field by field**: the leak
arrives nested, where a field-name check cannot see it. Usernames are a different case and
are *not* sensitive here — the username already is the S3 prefix, the principal tag and the
Glue database name (SPEC-033), so it is the primary key of every operator-facing record
already.

**One run is ONE trace, and this used to say nine.** The API mints a
traceparent, `build_message` sends it, and `traced` adopts it before opening the span — so
`trace_id` crosses a Lambda boundary and a verb's ROOT span has the API's span as its parent. A
`step` child nests under its own verb's root, inside that same trace, so SPEC-226's child spans
deepen the tree without changing this. Five event
shapes carry it: the state payload, the EventBridge Pipe envelope, a Distributed Map's
`ItemBatcher.BatchInput`, an inline Map's `request` block, and the forwarded envelope a failure
terminal carries on the state as `raw` — four entry points a verb has, plus the one place the
value survives an error that replaced the state.
`fields.request_id` STAYS — it is the join key for anything outside the trace, and table-share
still carries none at all. **The path that used to have no join key of any kind now has both**: a
failure whose error replaced the state has a seed supplying `requestId: null` (and on table-share
no `requestId` key at all), and `notify-failure` recovers the caller's own id — and the run's
traceparent — from the forwarded envelope `RecordFailure` carries. That it correlated on nothing
was measured on archive 2026-09-09, and SPEC-228 closed it.

Two things that look like details and are not. Adoption must come AFTER the per-invocation reset,
because `reset_context` clears an adopted context as well as baggage; done the other way round the
reset erases the adoption. And `continue_trace` is ONE-SHOT only in the pinned version — earlier
releases made it sticky, so a warm container's next, unrelated invocation silently joined the
previous run's trace, which is worse than many honest traces.

**The FAILURE path is threaded too** (SPEC-227): every failure seed and every `RecordFailure` names
the traceparent, so a failed run's notification sits in the run's trace rather than in one of its
own. **The one case that could not be threaded is now carried instead** — a failure raised before
`validate-authorize` returns, where the error replaced the state and there is nothing left to read.
The value is still reachable nowhere ASL can look: the Pipes carry no `input_template`, so
`$$.Execution.Input` is the raw SQS batch with the traceparent inside a JSON string that only the
banned `States.StringToJson` could open. So it is not read in ASL at all — every `RecordFailure`
copies the envelope onto the state from the context object, and `notify-failure` parses it in
Python, the same walk `validate-authorize` already uses on the way in. Its seed still supplies a
literal `null`, which is load-bearing: a `Pass` hard-fails on an absent key.

**Where an `observability.step` may NOT go — four prohibitions, each mechanical.** A step is two
events, and every event is an SQS message and a line in a day object the sweep rewrites in full, so
where one goes is a volume decision rather than a taste one.

- **Not on a shared function its callers invoke in a LOOP.** Five look like the cheap win and are
  not: `notify.emit_notification` (per recipient), `registry.load` (per recipient), `cas.cas_mutate`
  (per member), `lock.acquire` and `lock.release` (per target). An earlier design claimed the shared
  layer bought child spans for seven planes at once on exactly this mistake. Only three shared
  functions are genuinely once-per-invocation — `transfer.copy.copy_batch`,
  `transfer.manifest.write_manifest`, `transfer.results.read_failed_items` — and a guard holds that
  set exactly, by name, in both directions.
- **Not inside `copy_batch`'s worker pool**, and the reason is mechanical rather than volume.
  log-foundry's span stack and baggage are `contextvars`, which do not cross into
  `ThreadPoolExecutor` workers. Measured with a step planted on `copy_one` over five items: five
  spans, **every `parent_span_id` null, six distinct trace ids, and empty `fields`** — no `verb`, no
  `request_id`. The events are unattributable, not merely numerous, and a guard counting *child*
  spans cannot see them. Count every span, roots included.
- **Not on a generator function.** On the pinned version `@trace` raises `TypeError` **at
  decoration**, which for this fleet is a module-import failure — a cold start that never completes.
  `s3_listing`'s two listers are generators. A fleet-wide AST guard refuses one.
- **Not with a name ANY verb in the fleet uses for its own span** — not merely its own verb's.
  `function` carries both, so the query an operator runs returns a whole invocation's duration
  mixed with an inner operation's. Checking each step against its own verb caught three names and
  missed a fourth that collided with a DIFFERENT verb's, which is why
  `test_no_step_name_collides_with_a_verbs_own_span_name` sweeps the fleet rather than trusting a
  per-verb read. The guard excuses nothing: the one collision that predated it — data-quality's
  manifest write against the whole verb `archive-write-manifest` — was renamed to
  `write-inspection-manifest` rather than carried as an exemption, so any hit is a defect.

Every one of these is held by a guard that resolves the NAME A DECORATOR IS BOUND TO rather than
matching its rendered text. Measured twice, because the first fix was incomplete: a
`from cpcommon.observability import step` with a bare `@step(...)` put per-recipient
instrumentation on `emit_notification` with every guard green, and after that was closed a plain
`import cpcommon.observability` did it again — that form binds the ROOT package, so the usable
spelling is the full dotted path and resolving the last segment registered a name no decorator can
wear. What the scanner covers is every `import`/`from … import` binding of `observability` or of
`step` itself, with the span name read from a keyword as well as a positional argument. What it
does NOT cover, deliberately, is a module-level rebinding, a decorator built by a factory, or a
step applied as a plain function — each is a deliberate act rather than an ordinary spelling, and a
star import is refused by ruff before this guard sees it.

**Decorating a helper that already narrates changes WHEN its existing events are delivered.**
log-foundry delivers an event emitted with no span open **synchronously**, and hands one emitted
**inside** a span to the worker, which ships an open span's events about once a flush interval and
holds the span's `span.start` until it closes:

```
after a call with no span open  : ['no span open']
after a call inside a span      : ['no span open']
after flush()                   : ['no span open', 'span.start', 'span open', 'span.end']
inside an open span after 2.5 s : ['early']
after flush()                   : ['early', 'span.start', 'span.end']
```

The worker sweeps on its own clock, not the span's, so a short span usually delivers nothing until
a flush, but one that straddles a worker tick ships its logs early, and a long one always does,
before its own `span.start`. A test span lasts milliseconds, which is why draining before every
read is what makes an absence mean "nothing was emitted".

So a narrating helper that gains a step stops delivering that event before the assertion that reads
it, and an absence over an undrained collector means "nothing has been flushed yet" — green for
exactly the same assertions as "nothing was emitted". `lambdas/conftest.py`'s `_CapturingSink`
drains on every read so that an absence over it means the second thing. **That covers the fixture
and nothing else**: `control-plane-common/test_observability_cpcommon.py` and
`log-sweep/test_log_sweep.py` configure collectors of their own and each flushes for itself.

## `cpcommon/errors.py` — why `failure_reason` exists in Python

No ASL state may decode an error `Cause`, and trying anyway killed executions outright.
The three control planes used to decode it in a `Pass` state:

```
"cause.$": "States.StringToJson($.error.Cause)"
```

A `Pass` state cannot `Catch`, and `States.StringToJson` raises `States.Runtime` on anything
that is not a JSON string. Verified against the live service with TestState:

| Error shape | Result |
|---|---|
| Lambda `TerminalError` (JSON Cause) | SUCCEEDED |
| `States.Timeout` (no Cause key) | `States.Runtime` — "JsonPath … could not be found" |
| `States.DataLimitExceeded` (prose) | `States.Runtime` — "Cannot convert String to Json" |
| `Lambda.Unknown` (prose) | `States.Runtime` — "Cannot convert String to Json" |

Three of four realistic shapes killed the execution **before** the recorded-failure and
notify states — so on precisely the failures a user most needs to hear about (a timeout, a
Lambda that died without a handled error) they were told nothing at all. The
`States.DataLimitExceeded` row is that error's shape injected through `TestState`: a real one
is never caught (`States.ALL` does not match it and no Catch names it), so it never reached the
decode, and moving the decode did not route it to the notifier. Python can do this safely, so
the decode moved to `cpcommon.errors.failure_reason` and the machines pass `$.error` through
untouched. See the `docs/decisions/control-planes/` entry.

**Why the reason split is gated on `errorType`.** `TerminalError` composes its message as
`f"{reason}: {detail}"` from a registered, colon-free code, so splitting on the first colon
reverses exactly what the raise site did. Every other exception's message is prose, and
splitting it yields prose dressed up as a reason code. Both of these are routine:

```
ClientError    -> "An error occurred (AccessDeniedException) when calling the CreateTable operation"
TransientError -> "listing objects"
```

Neither is a registered code, so a resolver falls back to the generic anyway — but the value
is logged, recorded and handed onward, and raw engine prose must never travel as if it were
a code (SPEC-106 FR-008).

## `cpcommon/bounded_read.py` — why polars' cloud reader is not used

Every control plane that infers a schema wants the same thing: the first few bytes of an
object, never the whole object (a source file can be hundreds of GB and a Lambda has no disk
for it). The obvious way — point polars at an `s3://` URI and let its `object_store` cloud
reader fetch only the byte ranges the scan needs — **does not work in Lambda**. It fails
with `failed to allocate {filesize} bytes to download uri = s3://…`: object_store gives up
on ranged access and tries to download the entire object, even when the role's credentials
are handed to it explicitly via `storage_options`. boto3 in the very same invocation
authenticates and reads fine.

The working pattern, proven live for data-quality (PR #242) and ported after the identical
failure hit table-builder on a real user's 31 MiB CSV: fetch a **bounded head** with boto3
and hand polars an in-memory buffer, which polars reads without touching object_store. The
no-full-download property is kept — reading stops after `max_lines` newlines or `max_bytes`,
whichever comes first, and the rest of the body is abandoned.

That covers formats whose schema lives at the **start** of the file: a CSV header is line 1,
and JSON type inference samples the first N lines. **Parquet keeps its schema in a footer at
the end**, which a head read cannot reach — so `read_parquet_footer` fetches the footer itself,
in two ranged GETs and no HEAD. The suffix range `bytes=-8` returns the trailer (the footer's
length and `PAR1`) and, in its `ContentRange`, the object's size; `parquet_trailer.footer_span`
locates the footer; the second GET fetches exactly that. What polars is handed is an in-memory
buffer of `PAR1`, the footer and the trailer — a file of one footer and no data — and
`polars.read_parquet_schema` reads the full file's schema out of it. What is read is the
footer's length plus 8 bytes, bounded by metadata size and not by object size.

**The read is ours rather than polars' on purpose.** It used to be a file-like object over
ranged GETs, handed to polars to seek; that bounded the read only for as long as polars chose to
seek. polars 1.44 implements `read_parquet_schema` as `scan_parquet(source).collect_schema()`,
and over a Python file object that reads the whole object in one call — a large source pulled
whole into a 1,024 MB function — while the same probe with the footer alone in the buffer cannot
reach the data however polars reads it. Doing the reads here also means a throttle arrives as
this module's `TransientError` rather than wrapped inside a polars error the verb could not tell
from a corrupt file.

**Three refusals are the reader's own, and two of them protect the function rather than the
answer.** A footer over `DEFAULT_PROBE_MAX_BYTES` (32 MiB) is refused before it is fetched. A
footer declared as zero bytes is refused in `footer_span`, because its range would be inverted
and S3 answers a range it cannot parse by ignoring it and sending the whole object. And every
response's declared length is checked against the span asked for before its body is read, the
read capped at that span as well, so a whole-object answer is refused unread. Each is a
`ParquetTrailerError`, which both verbs already turn into their unreadable-file refusal. The
trailer checks sit in `parquet_trailer` rather than here because the results-conversion plane's
footer decoder reads the same trailer from a local file, and one set of checks cannot drift from
another.

**Nothing in this codebase uses object_store any more**, which is the point: the one reader
that does not work here is no longer on any path, and no call site depends on credentials
being threaded into it.

## `cpcommon/budget.py` — why a call is capped on a thread, not bounded by the client

Some calls ride along after a verb's real work and are swallowed when they fail — the
data-quality runs index and temp-table drops after the user is told the check completed, the
archive index after the receipt, every notification send, since nearly all of them report an
outcome that has already happened, and the owner lookup table share and file send make before
telling a space's owner. A stall is not a failure: a call that never answers raises nothing to
swallow, and holds the verb to its Lambda timeout, failing a run whose outcome has already been
reported.

**The first answer was a model, and every review found a term it missed.** `clients.s3_bounded`
bounds each wait inside a call, and a worst case derived from those bounds read as exact. It was
not. The attempt count was passed as botocore's `max_attempts`, which means *retries*, so the
client made one attempt more than it said. A GET's body streams after the call returns, outside
the retries. The TLS handshake waits its own connect bound. A PUT waits a hard-coded second for
`100 Continue`, and a server that starts that reply and stalls costs another read bound. Each
urllib3 connect is repeated for every address the name resolves to, and DNS is not bounded at all.
A guard over a model like that passes while the model is wrong, and the archive's did.

**So the budget bounds the wait rather than the call.** Each call runs on a worker thread, and the
caller stops waiting once `CALL_CAP_SECONDS` have passed. A loop through one `Budget` holds its
verb for at most its deadline plus one cap, whatever the client does, plus whatever the loop
itself does between calls — nothing for an index store, one poll interval for `athena.run_ddl`,
which sleeps before its next call is refused — and a guard can compare that sum to a timeout
exactly. A bounded client — `s3_bounded`, `athena_bounded` — still sits
underneath, so an abandoned call usually gives up within seconds rather than a minute — not
always: a peer that trickles bytes defeats the read bound, and a DNS lookup has none, so such a
call holds its thread and socket for longer. A loop stops at its first abandoned call, so that is
at most one per loop; data-quality cleanup runs a loop per temp table, so at most one per table.

**Notices go on past every abandoned call**, where cleanup goes on past at most one per table.
One bad connection should not cost every later recipient their notice, so a stalled queue abandons
one send per cap until the deadline, each giving up within seconds on `clients.sqs_bounded`. A lone send gets a budget of its
own and holds its verb for one cap. A verb that sends in a loop passes every send the one budget
`notify.send_budget` starts, which holds the loop to `notify.SEND_DEADLINE_SECONDS` plus one cap
however many recipients there are; `test_notices_in_a_loop_share_a_budget.py` refuses an `emit_*`
call in a loop that passes none, or one the loop itself rebinds, and holds each such verb's
deadline plus cap to half the timeout Terraform deploys it with. The deadline has a cost on a
healthy queue too: a delete's roster has no cap, so one longer than the deadline's worth of sends is
told only in part, each refused send logged, and the run still succeeds. The sender builds its client on the caller's thread and hands the
worker only the send, so a cold container's first notice does not spend its cap importing boto3,
and two workers still running never build a client from boto3's default session at once.
The worker runs in a copy of the caller's context, so its log lines keep the run's trace; one that
finishes after the handler returns logs into the next invocation.

**An abandoned call is not cancelled, which decides what may use this.** Its thread finishes or
fails on its own, and in Lambda it may do so during a later invocation of the same container,
since the runtime freezes the process when the handler returns. That is harmless for a read, and
for a write conditioned on the tag it read: if the object has moved, the late write is refused,
and if not, it writes exactly what the loop meant to. An unconditional write, or anything with a
side effect outside the object, does not belong under a budget — unless what it acts on belongs
to this run alone and acting twice or late is the same as acting once. A late unconditional PUT to
a shared index fails that test, since the index is not the run's and a late write overwrites a
newer one. Data-quality cleanup's drop passes it: an if-exists drop of a temp table named from a
request id `dqcommon.run_claim` lets only one execution hold, so a late one finishes that run's
cleanup and can reach no other run's table.

**A notification send passes the same test, with two costs stated rather than hidden.** The notice
is the run's own, so a late one is the notice the verb meant to send, and a repeat inside the FIFO
queue's five-minute window is dropped on its dedup id, or on its body when it has none. A send
abandoned after its first attempt was delivered, whose retry resumes when the container thaws more
than five minutes later, delivers a second row, because the writer mints one per message. And the
writer stamps a row when it takes it, so a late notice sorts as the newest, above anything sent to
that user meanwhile: a stale "added" can sit above a "removed". Both are informational rows and
change no state; the alternative was a timeout that failed a run whose outcome was already told.
**The owner lookup is a read**, and runs as one call — the GET and the read of its body — through
`registry.owner_of`.

**Two kinds of notification send wait rather than being capped**, passing `bounded=False`, which
sends on the caller's thread on the default client, whose waits outlast both callers' timeouts.
In each the send is the whole job, after an outcome already recorded. The DLQ drain deletes a
message once it has notified, so a send abandoned at the cap would let the message go with its
notice perhaps never sent, where a stall leaves it on its queue for the next sweep. Every plane's
notify-failure reports a run that has already failed, so a stall can fail nothing the user was
told. On the timed-out door, where a plane has one, an asynchronous invocation, a send held to
the timeout fails the invocation and Lambda retries it; on the state machine's own door no retry
follows, since a Lambda timeout is outside its `Retry` and its `Catch` goes to `Failed`, so there
waiting only costs the run's time, and saves the notice on a queue slower than the cap.
`test_notice_sends_left_uncapped.py` holds the set to exactly those, both ways.

A signal-based alarm was the other way to bound the call, and it was not used, because it
interrupts whatever code the main thread happens to be running rather than only the call.

## `cpcommon/app_managed.py` — the folder names, and the builders per fact

Three app-managed folders — `athenaresults/`, `archive/` (the receipt folder) and `shared_tables/`
— are about to move under a real `system_settings/` prefix. What breaks a move like that is not the
spelling but the **depth**: nearly every rule across the fleet was anchored at depth one as
`f"{root}{name}/"`, in eleven modules, and at depth two each would simply stop matching, silently.
`fscommon.authz` had already written the warning into its own docstring. So the names are declared
in this one module and every anchored construction calls a builder, and a CI sweep
(`scripts/validate_app_managed_paths.py`) refuses a new declaration or construction anywhere else.

**There are THREE builders, and which one a caller takes is the whole design.** `app_managed_prefix`
is the singular — where a WRITE goes. `app_managed_prefixes` is the plural: every root-anchored
COMPARISON calls it, and it returns every location a folder may occupy, which since the move is one
per folder. It spelled its elements out as literals while a moving folder had two homes, because
deriving them would have dragged every rule's second home to a third location that held nothing;
with one home left it delegates to the singular, and a test in each tree guards the delegation
directly, since no value can tell a derived prefix from a literal one.

`app_managed_segments` is the third, and it serves the rules that are NOT root-anchored. A SHARED-
bucket Deny puts its wildcard where the space name goes, and an S3 resource wildcard matches `/`, so
it reaches the folder at any depth — a rule mirroring one scans segments instead of comparing a
prefix, and this returns the segments to scan FOR. Six such rules existed and every one was written
against the bare folder NAME, so every one kept refusing at the old depth after the move: over-
refusal, which fails safe and is therefore the class a green suite never reports.

**Nothing in it normalizes.** Every builder is a pure f-string over what it is handed, so each
caller keeps its own `normalize_root` and produces the bytes it always produced. The reason is the
API's FIFO group id, which digests the vault prefix and is pinned to golden vectors: a builder that
normalized would change the digest of an unvalidated space name — an API 500 or a re-keyed id for a
body the contract admits.

**`archive` is three facts, and one moves.** The receipt folder (`RECEIPT_FOLDER`, space bucket,
moves) and the vault key segment (`VAULT_ARCHIVE_SEGMENT`, archive bucket, hashed by the API, stays)
live here because two packages each need them. The third — the admin bucket's control-plane scratch
prefix — has one consumer and stays in `arcommon.plan.PREFIX`, because a domain layer owns its
constants; the sweep names that file as a second owner. A tripwire in `archive-common` pins all
three equal and asked to be revisited, not deleted, when the receipt folder moved. It was: the
folder's PARENT changed and its name did not, so the tripwire still holds.

**What this does not touch:** `user_settings/`, `saved_queries/` and the other non-moving folders
keep the owners they have and gain no second home, which is what keeps
`{root}system_settings/user_settings/` an ordinary folder. `_data-quality-reports/` is the exception
to the first half and not the second: it does not move, but it is declared here as
`DATA_QUALITY_REPORTS_FOLDER`, because the writer and every refusal guarding it each held a copy of
the name, and a rename would have left the refusals matching nothing. And one rule is anchored WITHOUT a builder
because it holds no root: `dq_validate_authorize` compares a key's first segment to a name, which
reaches exactly one depth — that is the point of it — so a folder moving to depth two would stop
being caught. What covers the new location is `system_settings` itself joining `RESERVED_PREFIXES`,
which is a list change rather than a re-pointing, and it makes the whole prefix unreachable as a
check target. `s3_listing._IGNORED_SUBTREES` looked
like a second — it prefix-matches a listing-relative remainder — and is built through the PLURAL
with an EMPTY root, so it shrank with the plural at the narrowing rather than being edited.

The domain lists no longer keep the membership they had: `system_settings` joined five of the
fleet's — `arcommon.RESERVED_SOURCE_ROOTS`, `focommon.PICKER_LOCKED_FOLDERS` and
`UNDELETABLE_ROOT_FOLDERS`, `dqcommon.RESERVED_PREFIXES` and `rccommon.PROTECTED_DESTINATIONS`
(which took it a commit earlier, with the converter's write grant) — because the prefix the three
folders move into is itself reserved — never a paste target, never
deletable, never an archive source, never a data-quality or conversion destination. Each list is
still asserted member for member in its own layer's tests.

## `cpcommon/transfer/config.py` — sizing the Distributed Map

**`MAX_ITEMS_PER_BATCH` (50 until SPEC-161, now 8).** A batch IS a child execution's input, and Step Functions caps that
at **256 KB**. The bound is taken against S3's worst case rather than a typical key, because a key
is user-controlled and the failure it prevents is a whole batch refused at start time: a source key
and a destination key can each be 1024 bytes, and a bucket name 63, which puts one manifest item
near **2.3 KB**. At 50 items that was ~112 KB — under half the limit — and at 8 it is ~18.9 KB.
`test_a_worst_case_batch_stays_under_the_input_limit`
(`lambdas/control-plane-common/test_transfer_cpcommon.py`) **computes** that rather than asserting
the number, so raising the constant without re-checking it fails the build.

**The second bound is time, and SPEC-161 is where it stopped being slack** — it is now the binding
one, and it is why this constant is **8**. The sentence that used to sit here read "50 server-side
copies on the bounded pool finish far inside copy-objects' 900-second timeout even when several go
multipart", and that was true only because table-share's TOTAL cap was 20 GiB, so a batch could
never exceed a whole table. Raising the total to 1 TiB removed that implicit bound.

**The bound is a MAKESPAN, and `items x object-size` is NOT it** — that product was the first
replacement tried and it is wrong for the same reason the sentence before it was. `copy_batch`
hands one WHOLE object to each of `COPY_CONCURRENCY` workers and `copy_one` part-copies serially,
so a batch costs `ceil(items / COPY_CONCURRENCY)` **rounds of its slowest object**, not its total
bytes over an aggregate rate. **8 = `COPY_CONCURRENCY` makes that ceiling one**, so a batch costs
one object's time — 429 s at `SHARE_MAX_OBJECT_BYTES` 10 GiB, inside two thirds of the 900 s
timeout. At 10 items it was two rounds and 859 s; the product reading of the same configuration
said 537 s and stayed green. `test_a_worst_case_batch_copies_inside_the_verb_timeout` computes the
makespan and `test_a_batch_is_exactly_one_round_of_the_worker_pool` pins the equality.
**These constants can no longer be changed independently of each other or of table-share's
per-object cap.**

**`MAP_MAX_CONCURRENCY = 20`.** Deliberately not the **10,000** default. Each child execution
invokes a Lambda that opens up to `COPY_CONCURRENCY` (8) S3 connections, so the default would put
the account's entire Lambda concurrency and a very large S3 request rate behind one user's share —
and the throttles that follows would be attributed to whatever else was running. 20 gives up to 160
in-flight copies, which is throughput without a self-inflicted `SlowDown`.

**Both numbers exist twice** — here for the verb, and in `infra/plane-table-share.tf` for
the rendered ASL, because Terraform cannot import Python. `test_the_maps_sizing_matches_the_constants_the_verb_reads`
(`lambdas/table-share-common/test_state_machine_table_share.py`) asserts the pair still agree. Two
homes for one number is how a batch grows past the limit it was sized against while its own test
still passes.
