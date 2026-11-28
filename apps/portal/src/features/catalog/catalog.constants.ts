// Named constants for the catalog data layer — properties of Athena and of result-column
// sizing, as opposed to the query workspace's own preferences.

/**
 * Athena execution polling cadence while a query is non-terminal — responsive
 * without hammering GetQueryExecution (most queries finish in seconds).
 */
export const POLL_INTERVAL_MS = 1_500;

/**
 * How long one watch of an execution lasts. The first status read after this much time decides:
 * a terminal status is delivered as usual, and one still queued or running ends the watch, which
 * the screen then says in so many words.
 *
 * Thirty minutes is Athena's DML timeout in this account, so an ordinary query succeeds or fails
 * before the browser stops watching it. What outlives it is long DDL, a query that waited in
 * Athena's queue, or a raised quota. The query keeps running in Athena after the watch ends, and
 * nothing in the app reattaches to it: its results are read from the CSV Athena writes to the
 * user's `athenaresults` folder, named after the execution id.
 */
export const MAX_POLL_DURATION_MS = 30 * 60_000;

/**
 * Default GetQueryResults page size — the service-level fallback when a
 * caller omits maxRows. The results UI passes QUERY_RESULTS_PAGE_SIZE instead.
 */
export const DEFAULT_MAX_ROWS = 100;

/**
 * Page size for the row-count walk, which now runs only where Athena does not count a
 * statement (a `SHOW`, a `DESCRIBE`, an `EXPLAIN`) or never reports a SELECT's count.
 * Athena's per-page maximum, so the walk makes the fewest calls. Each page scans nothing,
 * but it is not free: it is a billed API call that ships a page of rows only to be counted.
 */
export const ROW_COUNT_PAGE_SIZE = 1000;

/**
 * How long to wait before asking again for a SELECT whose count has not landed. AWS documents
 * that row statistics can be filled in a moment after a query completes; in production the
 * count was already there on the first read after SUCCEEDED every time it was measured, so
 * this schedule is the margin for the lag AWS describes. Seven asks across about a minute, and
 * only after the last one does the hook fall back to walking every page.
 */
export const ROW_COUNT_PENDING_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];

/** The width a result column starts at, in px. */
export const DEFAULT_COLUMN_WIDTH = 180;
/** The hard drag floor, in px — small enough that a narrow column ellipsis-truncates its own header. */
export const MIN_COLUMN_WIDTH = 72;
/**
 * The drag CEILING. Not a layout constraint — a column wider than this has stopped being a
 * column — and the value a focusable `role="separator"` needs for `aria-valuemax`, whose
 * ARIA default of 100 would otherwise sit below every real width.
 */
export const MAX_COLUMN_WIDTH = 1200; // px
/** How far one Arrow key press resizes a focused column, in px. */
export const COLUMN_RESIZE_STEP_PX = 16;

/**
 * How many schema reads run at once, across every caller: the rail, autocomplete, the refresh
 * link, and the Data Explorer's source picker and column headers.
 *
 * Each read is a Lambda invocation behind the API, and the account's Lambda concurrency is ten,
 * shared with everything else the user and their colleagues are doing. One schema read has one
 * request in flight, since it asks for the database and then pages its tables one call after the
 * last, so four reads stay under half the account however many databases a user can reach.
 */
export const SCHEMA_READ_CONCURRENCY = 4;

/**
 * How long autocomplete's copy of a database's schema is fresh, in ms.
 *
 * Longer than the app's thirty seconds because autocomplete reads every usable database, so a
 * return to Query after thirty seconds would otherwise re-read them all. The rail keeps the app
 * default, so the tables a user sees are as current as before, and a DDL statement still
 * invalidates the schema for both. What a colleague's new table costs is a suggestion list up to
 * five minutes behind the rail. Equal to TanStack's default `gcTime` of five minutes, which
 * `createQueryClient` does not override, so a return inside it is served from the cache.
 */
export const COMPLETION_SCHEMA_STALE_MS = 5 * 60_000;
