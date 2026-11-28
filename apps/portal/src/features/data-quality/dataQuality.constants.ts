// Named constants for the data-quality list.

/**
 * How many spaces' indexes of past checks the list reads at once.
 *
 * Each read is a Lambda invocation behind the API, and the account's Lambda concurrency is ten,
 * shared with everything else. A user in many shared spaces would otherwise take most of it by
 * opening one page, and the failure would surface somewhere else as a 503.
 */
export const DATA_QUALITY_INDEX_CONCURRENCY = 4;
