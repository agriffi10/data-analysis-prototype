import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, screen, within} from '@testing-library/react';
import {authenticated} from '../../test/authFixtures';
import {deferredReads, type DeferredReads} from '../../test/deferredReads';
import {withFakeTimers} from '../../test/fakeTimers';
import {
  fail,
  installWorkspaceMocks,
  mockListTables,
  mockReadCache,
  ok,
  remountableWorkspace,
  renderWorkspace,
  seedSingle
} from '../../test/queryWorkspaceSupport';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createQueryClient} from '../../lib/queryClient';
import {POLL_INTERVAL_MS} from '../catalog/catalog.constants';
import {getDatabase} from '../catalog/glue.service';
import {onCatalogChange} from '../catalog/useSchema';
import type {ComponentProps} from 'react';
import type {DatabaseSchema} from '../catalog/catalog.types';
import type {SqlEditorHandle} from './SqlEditor';

// How many schema reads the workspace has in flight at once, and when it reads a schema again.
// Every Glue read is a promise the test settles by hand, so the overlap is counted and not inferred.

// The shared editor stand-in, plus the one thing these cases read off the editor: the tables it
// has been given to suggest. Monaco itself is the sanctioned heavy-child exception.
vi.mock('./SqlEditor', async () => {
  const {forwardRef} = await import('react');
  const stub = await import('../../test/sqlEditorStub');
  type Props = ComponentProps<typeof stub.SqlEditor> & {completionSchemas?: DatabaseSchema[]};
  const SqlEditor = forwardRef<SqlEditorHandle, Props>(function EditorWithSuggestions(
    {completionSchemas = [], ...editor},
    ref
  ) {
    return (
      <>
        <stub.SqlEditor
          {...editor}
          ref={ref}
        />
        <ul aria-label="autocomplete tables">
          {completionSchemas.flatMap((schema) =>
            schema.tables.map((table) => (
              <li key={`${schema.database}.${table.name}`}>{`${schema.database}.${table.name}`}</li>
            ))
          )}
        </ul>
      </>
    );
  });
  return {...stub, SqlEditor};
});

// ── AWS service boundary (the only real seam) ────────────────────────────────
vi.mock('../catalog/athena.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/athena.service')>()),
  runQuery: vi.fn(),
  stopQuery: vi.fn(),
  getTableDdl: vi.fn(),
  runStatementToCompletion: vi.fn(),
  getQueryStatus: vi.fn(),
  getQueryResults: vi.fn(),
  getQueryRowCount: vi.fn()
}));

vi.mock('../catalog/glue.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/glue.service')>()),
  getDatabase: vi.fn(),
  listTables: vi.fn()
}));

vi.mock('./queryHistory.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./queryHistory.service')>()),
  getQueryHistory: vi.fn(),
  appendQueryHistory: vi.fn(),
  updateQueryHistoryEntry: vi.fn()
}));

vi.mock('../saved-queries/savedQueries.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../saved-queries/savedQueries.service')>()),
  ensureSavedQueriesFolder: vi.fn(),
  listSavedQueries: vi.fn(),
  readSavedQuery: vi.fn(),
  writeSavedQuery: vi.fn(),
  deleteSavedQuery: vi.fn()
}));

vi.mock('../shared-spaces/sharedSpaces.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared-spaces/sharedSpaces.service')>()),
  readSharedConnectionsCache: vi.fn()
}));

vi.mock('../file-browser/fileBrowser.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../file-browser/fileBrowser.service')>()),
  copyObject: vi.fn(),
  listFiles: vi.fn()
}));

vi.mock('../table-share/tableShare.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../table-share/tableShare.service')>()),
  enqueueTableShare: vi.fn()
}));

vi.mock('../table-builder/tableBuild.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../table-builder/tableBuild.service')>()),
  enqueueTableRefresh: vi.fn()
}));

describe('QueryWorkspace — schema reads', () => {
  const SHARED = Array.from({length: 11}, (_, i) => `team-${String(i + 1).padStart(2, '0')}`);
  /** Twelve usable databases, in the order the workspace lists them: personal, then shared A–Z. */
  const DATABASES = ['alice', ...SHARED];
  const MINUTE = 60_000;

  let reads: DeferredReads;

  beforeEach(() => {
    installWorkspaceMocks();
    reads = deferredReads();
    mockReadCache.mockResolvedValue(
      ok({version: 1, connections: SHARED.map((name) => ({name, role: 'member' as const, status: 'active' as const}))})
    );
    vi.mocked(getDatabase).mockImplementation((database) => reads.start(`database ${database}`));
    mockListTables.mockImplementation((database) => reads.start(`tables ${database}`));
  });

  /** Lets everything a settle or a clock move woke run to rest, on whichever clock the case uses. */
  const rest = (ms = 0) =>
    act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(ms);
      else await new Promise((done) => setTimeout(done, ms));
    });

  /** Rests until `check` holds; a case never polls, since a poll would move a fake clock. */
  async function until(check: () => boolean, what: string) {
    for (let turn = 0; turn < 50 && !check(); turn++) await rest();
    if (!check()) throw new Error(`never happened: ${what}`);
  }

  /** Rests until the connections list has arrived and every database's schema has been asked for. */
  async function opened() {
    await until(() => screen.queryByRole('button', {name: 'Expand team-11'}) !== null, 'the rail listing every database');
    await rest();
  }

  /** Answers every read in flight, and every read that answer lets start, until none is left. */
  async function answerAll(tablesOf: (database: string) => string[] = () => ['orders']) {
    while (reads.inFlight().length > 0) {
      for (const label of reads.inFlight()) {
        const [kind, database] = label.split(' ');
        reads.resolve(
          label,
          kind === 'database' ? ok({name: database}) : ok(tablesOf(database).map((name) => ({name, columns: []})))
        );
      }
      await rest();
    }
  }

  /** The `database.table` names the editor has been given to suggest. */
  const offered = () =>
    within(screen.getByRole('list', {name: 'autocomplete tables'}))
      .queryAllByRole('listitem')
      .map((item) => item.textContent);

  const everyTable = DATABASES.map((database) => `${database}.orders`);

  /** The workspace behind the toggle that stands in for leaving Query and coming back. */
  const renderLeavable = () =>
    renderWithProviders(remountableWorkspace(), {auth: authenticated('alice'), queryClient: createQueryClient()});

  // TEMPORARY: the baseline readout, removed once the numbers are recorded.
  const report = (what: string, figures: Record<string, unknown>) =>
    console.log(`SCHEMA_READS ${what} ${JSON.stringify(figures)}`);

  it('opens with twelve databases four schema reads at a time, and offers every table', async () => {
    renderWorkspace(undefined, {strictMode: true});
    await opened();
    const atOpen = reads.inFlight().length;

    await answerAll();

    report('open', {atOpen, max: reads.maxInFlight(), started: reads.started().length});
    expect(atOpen).toBe(4);
    expect(reads.maxInFlight()).toBe(4);
    // One read of the database and one of its tables each: the rail's node joins autocomplete's read.
    expect(reads.started().toSorted()).toEqual(DATABASES.flatMap((db) => [`database ${db}`, `tables ${db}`]).toSorted());
    expect(offered()).toEqual(everyTable);
  });

  it('frees a failed read’s place, leaves a refused database out, and puts a retried one back in line', async () => {
    await withFakeTimers(async () => {
      renderWorkspace(undefined, {queryClient: createQueryClient()});
      await opened();

      reads.resolve('database team-01', fail('No such database', 'NotFound'));
      reads.resolve('database team-02', fail('The service is busy', 'ApiUnavailable'));
      await rest();
      const afterTwoFailed = reads.inFlight().length;
      // The app retries a failure that may pass, once, a second later; a refusal is final.
      await rest(1_000);
      await answerAll();

      report('failure', {afterTwoFailed, max: reads.maxInFlight(), started: reads.started()});
      expect(afterTwoFailed).toBe(4);
      expect(reads.maxInFlight()).toBe(4);
      expect(reads.started().filter((label) => label === 'database team-01')).toHaveLength(1);
      expect(reads.started().filter((label) => label === 'database team-02')).toHaveLength(2);
      expect(offered()).toEqual(everyTable.filter((name) => name !== 'team-01.orders'));
    });
  });

  it('reads one schema, the expanded database’s, on a return two minutes after they loaded', async () => {
    await withFakeTimers(async () => {
      const {user} = renderLeavable();
      await opened();
      await answerAll();
      const loaded = reads.started().length;

      await rest(MINUTE);
      await user.click(screen.getByRole('button', {name: 'Hide the workspace'}));
      await rest(MINUTE);
      await user.click(screen.getByRole('button', {name: 'Show the workspace'}));
      await rest();
      await answerAll();

      report('return at two minutes', {reread: reads.started().slice(loaded)});
      expect(reads.started().slice(loaded)).toEqual(['database alice', 'tables alice']);
      expect(offered()).toEqual(everyTable);
    });
  });

  it('reads every schema again, four at a time, on a return six minutes after they loaded', async () => {
    await withFakeTimers(async () => {
      const {user} = renderLeavable();
      await opened();
      await answerAll();
      const loaded = reads.started().length;

      await rest(4 * MINUTE);
      await user.click(screen.getByRole('button', {name: 'Hide the workspace'}));
      await rest(2 * MINUTE);
      await user.click(screen.getByRole('button', {name: 'Show the workspace'}));
      await rest();
      // Still cached, so every table is offered before one re-read has answered: it is the age of
      // the entries, not their eviction, that sends the reads.
      const offeredOnReturn = offered();
      const atReturn = reads.inFlight().length;
      await answerAll();

      report('return at six minutes', {
        offeredOnReturn: offeredOnReturn.length,
        atReturn,
        max: reads.maxInFlight(),
        reread: reads.started().length - loaded
      });
      expect(offeredOnReturn).toEqual(everyTable);
      expect(atReturn).toBe(4);
      expect(reads.maxInFlight()).toBe(4);
      expect(reads.started().slice(loaded).toSorted()).toEqual(
        DATABASES.flatMap((db) => [`database ${db}`, `tables ${db}`]).toSorted()
      );
    });
  });

  it('re-reads a database at once when a DDL statement changes it, two minutes after it loaded', async () => {
    await withFakeTimers(async () => {
      seedSingle('CREATE TABLE alice.fresh (id int)');
      // The Data Explorer's place in this: a listener told when a database's catalog changes.
      const told = vi.fn();
      const stopListening = onCatalogChange(told);
      const {user} = renderWorkspace(undefined, {queryClient: createQueryClient()});
      await opened();
      await answerAll();
      const loaded = reads.started().length;
      await rest(2 * MINUTE);

      await user.click(screen.getByRole('button', {name: 'Run statement'}));
      // The statement's status is read one poll after it starts; the re-read follows its success.
      await rest(POLL_INTERVAL_MS);
      await until(() => reads.inFlight().length > 0, 'the re-read the statement causes');
      const reread = reads.started().slice(loaded);
      await answerAll((database) => (database === 'alice' ? ['orders', 'fresh'] : ['orders']));
      stopListening();

      report('ddl', {reread});
      expect(reread).toEqual(['database alice']);
      expect(offered()).toContain('alice.fresh');
      expect(told).toHaveBeenCalledWith(expect.anything(), 'alice', undefined);
    });
  });
});
