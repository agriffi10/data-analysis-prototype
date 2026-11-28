# Completed Spec — SPEC-274: Reads That Fan Out Across Spaces Are Bounded

One PR, #1053. Before: this PR's suites against the production code at `938891ca5`, the `main` it
branched from (measured before any production change, on the code as at `8970ffd49`, which
`938891ca5` leaves untouched in every file measured). After: #1053's merge.

## What was completed?

- **A limiter**, `limitConcurrency(max)` in `apps/portal/src/lib/limitConcurrency.ts`: at most `max`
  tasks run at once, the rest start in the order asked, and a rejection or a synchronous throw frees
  its place and reaches its own caller only.
- **Schema reads share one gate of `SCHEMA_READ_CONCURRENCY` (4)** at module scope in
  `features/catalog/useSchema.ts`, so the rail, autocomplete, `useRefreshLink` and the Data
  Explorer's source picker are bounded with no change of their own.
- **Autocomplete's schema observers stay fresh for `COMPLETION_SCHEMA_STALE_MS` (five minutes)**;
  the rail's observer keeps the app's thirty seconds, and a DDL statement still invalidates both.
- **The data-quality list's index reads share one gate of `DATA_QUALITY_INDEX_CONCURRENCY` (4)** at
  module scope in `useDataQualityRuns.ts`, new constant in `dataQuality.constants.ts`.
- **The execution harness**, `src/test/deferredReads.ts`: every read is a promise the test settles
  by hand, counted in flight; a test that ends with a read in flight fails, naming it, and the
  leftovers are rejected round after round so a module-level gate starts the next test empty.
- **Suites:** `lib/limitConcurrency.test.ts` (FR-001), `test/deferredReads.test.ts` (the harness's
  own guard), `features/query/schemaReads.test.tsx` (FR-002, FR-003, through the Query workspace,
  on the production client and a fake clock where staleness is the subject),
  `features/data-quality/dataQualityRunsFanOut.test.tsx` (FR-004).
- **Decision:** `docs/decisions/browser/reads-that-fan-out-across-spaces-share-one-module-level-limit-of-four.md`.

### The maxima, before and after

Twelve usable databases, or twelve spaces, every read held until the test answers it.

| Measurement | Before (`938891ca5`) | After (#1053) |
|---|---|---|
| Schema reads in flight on opening Query | 12 | 4 |
| In flight just after two schema reads failed | 10 | 4 |
| Schema reads on returning to Query at two minutes | 12, every database (24 requests) | 1, `alice`, the expanded one (2 requests) |
| Schema reads in flight on returning at six minutes | 12 | 4 (every database read, 24 requests) |
| Index reads in flight on opening the data-quality list | 12 | 4 |
| Index reads in flight across a re-read and **Refresh** | 24 | 4 |

A schema read is two requests, a `getDatabase` then a `listTables`. The DDL
case (`CREATE TABLE alice.fresh` two minutes after loading) passed before and after: one re-read, the
new table offered, the catalog listener told.

**What a queued read costs**, both accepted by the spec's Out of Scope, since nothing cancels a
read waiting for its place: Refresh's run waits behind every read of the run it replaced, running or
queued, whose answers are thrown away; and `invalidateSchema` tells its listeners (the Data Explorer's
eviction) only once its re-read has landed, which during Query's first load is behind the queue.
The listeners stay after the re-read on purpose: the Explorer draws a table's headers from it.

### Deliberate deviations

- **FR-004's Refresh case returns to the page before pressing Refresh.** A Refresh during the first
  load starts no second run: with no data yet, TanStack joins the running fetch (measured: 12, not
  24). The second run the spec means needs a list on screen, so the case leaves the page, comes back
  after it went stale, and presses Refresh while that re-read runs.

Help & guides: nothing to change; `helpContent.ts` says nothing about when autocomplete's
suggestions or the data-quality list are read.

## Verification

Mutation-tested: a schema gate of 12, autocomplete's `staleTime` removed, a data-quality gate per
run (measured 8), a limiter that frees its place on resolve only, one that calls the task outside a
promise, a LIFO queue, and the harness's leftover check removed; each reddened its case. Local gates
green by exit code. The signed-in check is owed (`docs/testing/owed.md`, the render-scope row): the
web tier is off by Andrew's decision of 2026-11-27.
