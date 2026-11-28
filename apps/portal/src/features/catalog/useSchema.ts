import {useQueries, useQuery, type QueryClient} from '@tanstack/react-query';
import {getDatabase, listTables} from './glue.service';
import {unwrap} from '../../lib/serviceResult';
import {catalogKeys} from './catalogKeys';
import {NO_KEY} from '../../lib/queryKeys';
import {limitConcurrency} from '../../lib/limitConcurrency';
import {COMPLETION_SCHEMA_STALE_MS, SCHEMA_READ_CONCURRENCY} from './catalog.constants';
import type {GlueTableSummary} from './catalog.types';
import type {DatabaseSchema} from './catalog.types';

export type SchemaData = {
  database: {name: string};
  tables: GlueTableSummary[];
};

/**
 * The one gate every schema read passes, whichever hook asked for it.
 *
 * At module scope because the limit is on the account, not on a caller: a gate per hook would let
 * the rail, autocomplete and the source picker each start four. It holds nothing but the reads in
 * flight and those waiting, and TanStack starts no fetch while rendering on the server, so no
 * request shares it.
 */
const schemaReads = limitConcurrency(SCHEMA_READ_CONCURRENCY);

/**
 * Reads a database and its tables, once a place is free.
 *
 * A read waiting for its place is not cancelled when its query is, so a refetch that replaces it
 * (a DDL statement's invalidation, say) still waits behind it, and so does whatever awaits that
 * refetch.
 *
 * @param db - The database to read.
 * @returns The database and every table in it.
 * @throws Error (with `.code`) when either read fails.
 */
function fetchSchema(db: string): Promise<SchemaData> {
  return schemaReads(async () => {
    const database = unwrap(await getDatabase(db));
    const tables = unwrap(await listTables(db));
    return {database, tables};
  });
}

/**
 * Loads a database + its tables for the schema browser. Disabled while the
 * database name is null. Keyed by database so DDL runs can refresh it via
 * {@link invalidateSchema}.
 */
export function useSchema(databaseName: string | null) {
  return useQuery({
    queryKey: catalogKeys.schema(databaseName ?? NO_KEY),
    enabled: databaseName !== null,
    queryFn: () => fetchSchema(databaseName as string)
  });
}

/**
 * Loads the schemas of every accessible database, a few at a time, so the
 * editor's autocomplete can offer fully-qualified table names across all of
 * them. Shares the per-database query keys with {@link useSchema}, so a schema
 * already loaded by an expanded rail node is reused (and vice versa), and DDL
 * invalidation refreshes both. Databases that fail to load are omitted.
 *
 * Its observers stay fresh for `COMPLETION_SCHEMA_STALE_MS` rather than the app's
 * thirty seconds, so a return to Query re-reads only what the rail shows.
 */
export function useAllSchemas(databaseNames: string[]): DatabaseSchema[] {
  const results = useQueries({
    queries: databaseNames.map((db) => ({
      queryKey: catalogKeys.schema(db),
      queryFn: () => fetchSchema(db),
      staleTime: COMPLETION_SCHEMA_STALE_MS
    }))
  });
  return databaseNames
    .map((database, i) => (results[i].data ? {database, tables: results[i].data.tables} : null))
    .filter((s): s is DatabaseSchema => s !== null);
}

/**
 * Something that must be re-read when a database's catalog changes, over and above this
 * module's own schema query.
 *
 * `table` is passed when the caller knows which one changed. It is the difference between a
 * consumer re-reading everything in the database and re-reading the one thing that moved, and
 * for a consumer that pays per read — the Data Explorer's execution cache does, in Athena
 * bytes — that difference is the whole design.
 */
export type CatalogChangeListener = (client: QueryClient, databaseName: string, table?: string) => void;

const listeners = new Set<CatalogChangeListener>();

/**
 * Registers a listener for "this database's catalog changed".
 *
 * **THE SHARED LAYER MUST NOT IMPORT THE LEAF FEATURE**, which is the whole reason this is a
 * registration rather than a call. The Data Explorer caches an Athena execution forever, keyed
 * by the SQL it rendered — so a table dropped and rebuilt under the same name goes on
 * answering from the old execution. It has to hear about {@link invalidateSchema}, and
 * `features/catalog/` reaching into `features/data-explorer/` to tell it would be the
 * undeclared shared layer this directory exists to prevent, pointing the other way.
 *
 * A registration rather than a call beside each of the five existing `invalidateSchema` sites,
 * too: each of those is a place a future author would have to remember, and the sixth would be
 * written by someone who had never heard of the cache it silently invalidates.
 *
 * Not a query-cache subscription: TanStack emits no event for invalidating a key nothing has
 * cached, and the rail's schema is not always loaded when a DDL statement runs.
 *
 * @param listener - Called after the schema invalidation, with the same client and database.
 * @returns The unsubscribe function.
 */
export function onCatalogChange(listener: CatalogChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Refreshes a database's cached schema after schema-changing DDL runs, and tells every
 * registered listener the same thing.
 *
 * The listeners are told once the re-read has landed: while the Data Explorer draws a table, it
 * observes this schema for the table's headers, so the invalidation waits for the re-read and the
 * Explorer never pairs the new rows with the old columns. That re-read takes its
 * turn at the schema gate, so while Query's first load fills the gate the listeners wait behind it.
 *
 * @param client - The query client.
 * @param databaseName - The database whose catalog changed.
 * @param table - The one table that changed, when the caller knows it. Omitting it is a claim
 *   that anything in the database may have moved, so pass it whenever it is known.
 * @returns Nothing, once the invalidation has settled.
 */
export async function invalidateSchema(client: QueryClient, databaseName: string, table?: string): Promise<void> {
  await client.invalidateQueries({queryKey: catalogKeys.schema(databaseName)});
  for (const listener of listeners) listener(client, databaseName, table);
}
