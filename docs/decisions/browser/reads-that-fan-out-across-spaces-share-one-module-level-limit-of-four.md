---
type: Decision
title: "Reads that fan out across spaces share one module-level limit of four (SPEC-274)"
description: "A read the portal starts once per space goes through ONE `limitConcurrency` gate at module scope, four in flight, under half the account's Lambda concurrency of ten. **A gate per hook or per query run is not a limit**: Refresh starts a second run while the first's reads are still in flight, and a gate per run measured eight. Autocomplete's schema observers stay fresh for five minutes; the rail keeps thirty seconds."
---

Opening Query read every usable database's schema at the same moment, so autocomplete could offer
its tables, and the data-quality list read every space's index of past checks at the same moment.
Each read is a Lambda invocation behind the API, and the account's Lambda concurrency is ten, shared
with everything else the user and their colleagues are doing. Twelve databases started twelve reads
at once, so one page could exhaust the account, and the failure showed up elsewhere as a 503.

**One gate per kind of read, at module scope.** `lib/limitConcurrency.ts` runs at most `max` tasks,
the rest in the order asked, and a rejection or a synchronous throw frees its place. Schema reads
share one gate in `features/catalog/useSchema.ts`, so the rail, autocomplete, the refresh link and
the Data Explorer's source picker are limited with no change of their own. The data-quality list's
index reads share another in `useDataQualityRuns.ts`. Four, because one schema read has one request
in flight (it pages its tables serially), so four reads stay under half the account.

**Why module scope, and why it is safe there.** The limit is on the account, so a gate per caller
would let each caller start four, and a gate per query run would let a Refresh double it: TanStack
abandons the first run's promises without stopping them, so both runs' reads are in flight at once.
The gate holds only the reads in flight and those waiting, and TanStack starts no fetch while
rendering on the server, so no request shares it.

**Autocomplete's copy of a schema is fresh for five minutes; the rail's for the app's thirty
seconds.** Without that, every return to Query more than thirty seconds after the last re-read every
schema. The rail is what shows a database's tables, so what a user sees is as current as before; a
colleague's new table reaches autocomplete's suggestions up to five minutes later. A DDL statement
still invalidates the schema for both.

**What a queued read costs.** Nothing is cancellable. A read waiting for its place when its page
unmounts, or when a refetch replaces it, still runs when its turn comes and lands in the cache. So
a DDL statement's `invalidateSchema`, and the listeners it tells, can wait behind a full queue.

**Do NOT build:**
- a gate inside a hook body or a `queryFn`, which is a gate per call;
- a higher limit to make a long list load faster: the limit is a share of an account others use;
- a test that reads a fan-out's overlap off the code. Overlap is a property of runs: count it with
  `src/test/deferredReads.ts`, whose reads the test settles by hand.

**Two trade-offs are the author's, and Andrew has not ruled on them:** with many spaces the last
databases' tables reach autocomplete, and the last spaces' checks reach the list, a little later
than the first; and a colleague's new table reaches the suggestions up to five minutes later.

## History

### 2026-11-28

- **Settled:** entered the register with SPEC-274.
