import {QueryWorkspace} from './QueryWorkspace';
import {QueryRunsProvider} from './QueryRunsProvider';
import {authenticated} from '../../test/authFixtures';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {useState, type ReactNode} from 'react';
import {fireEvent, screen} from '@testing-library/react';
import {QUERY_RESULTS_PAGE_SIZE_STORAGE_PREFIX, QUERY_TABS_STORAGE_PREFIX} from './query.constants';
import {
  editor,
  installWorkspaceMocks,
  mockGetResults,
  ok,
  resetViewport,
  seedSingle
} from '../../test/queryWorkspaceSupport';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createRenderCounter} from '../../test/renderCounter';

vi.mock('./SqlEditor', () => import('../../test/sqlEditorStub'));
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

const COLUMNS = 10;
const TABS_KEY = `${QUERY_TABS_STORAGE_PREFIX}alice`;

/**
 * What one gesture costs the Query workspace, counted rather than timed.
 *
 * Each case puts a result on screen at rows per page 1,000, settles, resets the counter and makes
 * one gesture. A zero is also what a misspelled name or a gesture that did nothing reports, so each
 * case reads its counts through `count()`, which refuses an unknown name, and asserts the
 * gesture's visible effect and a component the gesture must render beside every zero.
 */
describe('QueryWorkspace — what a gesture re-renders', () => {
  beforeEach(installWorkspaceMocks);
  afterEach(resetViewport);

  // jsdom lays nothing out, so the column the split divides would measure zero and the divider
  // could not move.
  let heights: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    heights = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(1000);
  });
  afterEach(() => heights.mockRestore());

  async function renderWithResult(rows: number, sql = 'SELECT 1') {
    sessionStorage.setItem(`${QUERY_RESULTS_PAGE_SIZE_STORAGE_PREFIX}alice`, '1000');
    mockGetResults.mockResolvedValue(
      ok({
        columns: Array.from({length: COLUMNS}, (_, c) => ({name: `c${c}`, type: 'string'})),
        rows: Array.from({length: rows}, (_, r) => Array.from({length: COLUMNS}, (_, c) => `r${r}c${c}`)),
        nextToken: undefined
      })
    );
    seedSingle(sql);
    const counter = createRenderCounter();
    const rendered = renderWithProviders(
      <counter.Probe>
        <QueryRunsProvider username="alice">
          <QueryWorkspace />
        </QueryRunsProvider>
      </counter.Probe>,
      {auth: authenticated('alice')}
    );
    await screen.findByRole('button', {name: 'sales_2026'});
    await rendered.user.click(screen.getByRole('button', {name: 'Run statement'}));
    await screen.findByText(`r${rows - 1}c0`, undefined, {timeout: 20_000});
    return {...rendered, counter};
  }

  it(
    'renders neither the rows nor the rail on a keystroke, and walks as much of a 20-row page as of a 200-row one',
    {timeout: 60_000},
    async () => {
      const walked: number[] = [];
      for (const rows of [20, 200]) {
        const {counter, unmount} = await renderWithResult(rows, 'S');
        const writes = vi.spyOn(Storage.prototype, 'setItem');
        counter.reset();

        fireEvent.change(editor(), {target: {value: ''}});

        const tally = counter.read();
        expect(screen.getByRole('button', {name: 'Run statement'})).toBeDisabled();
        expect(tally.count('QueryToolbar')).toBe(1);
        expect(tally.count('QueryResultRows')).toBe(0);
        expect(tally.count('SchemaBrowser')).toBe(0);
        expect(writes.mock.calls.filter(([key]) => key === TABS_KEY)).toHaveLength(0);
        walked.push(tally.reconciled);
        writes.mockRestore();
        unmount();
      }
      expect(walked[0]).toBeGreaterThan(0);
      expect(walked[1]).toBe(walked[0]);
    }
  );

  it('renders the split and nothing either side of it on one divider move', {timeout: 60_000}, async () => {
    const {counter} = await renderWithResult(200);
    const divider = screen.getByRole('separator', {name: 'Resize the editor and results'});
    fireEvent.pointerDown(divider, {clientY: 500});
    counter.reset();

    fireEvent.pointerMove(window, {clientY: 600});

    const tally = counter.read();
    expect(divider).toHaveAttribute('aria-valuenow', '60');
    expect(tally.count('EditorSplitColumn')).toBe(1);
    expect(tally.count('QueryWorkspace')).toBe(0);
    expect(tally.count('QueryResultRows')).toBe(0);
    expect(tally.count('SchemaBrowser')).toBe(0);
    fireEvent.pointerUp(window);
  });

  it('renders the table and no row on one column-resize move', {timeout: 60_000}, async () => {
    const {counter, container} = await renderWithResult(200);
    const handle = screen.getByRole('separator', {name: 'Resize column c0'});
    const width = () => (container.querySelectorAll('colgroup col')[1] as HTMLElement).style.width;
    const before = Number.parseInt(width(), 10);
    fireEvent.pointerDown(handle, {clientX: 100, pointerId: 1});
    counter.reset();

    fireEvent.pointerMove(window, {clientX: 140, pointerId: 1});

    const tally = counter.read();
    expect(width()).toBe(`${before + 40}px`);
    expect(tally.count('QueryResultsTable')).toBe(1);
    expect(tally.count('QueryWorkspace')).toBe(0);
    expect(tally.count('QueryResultRows')).toBe(0);
    expect(tally.count('SchemaBrowser')).toBe(0);
    fireEvent.pointerUp(window, {pointerId: 1});
  });

  it('leaves the workspace alone when the shell above the runs renders and no run has changed', async () => {
    // The shell holds state of its own and hands the workspace down as children, as the
    // signed-in layout does.
    function Shell({children}: {children: ReactNode}) {
      const [renders, setRenders] = useState(0);
      return (
        <>
          <button
            type="button"
            onClick={() => setRenders((n) => n + 1)}>
            Shell rendered {renders}
          </button>
          <QueryRunsProvider username="alice">{children}</QueryRunsProvider>
        </>
      );
    }
    seedSingle('SELECT 1');
    const counter = createRenderCounter();
    renderWithProviders(
      <counter.Probe>
        <Shell>
          <QueryWorkspace />
        </Shell>
      </counter.Probe>,
      {auth: authenticated('alice')}
    );
    await screen.findByRole('button', {name: 'sales_2026'});
    counter.reset();

    fireEvent.click(screen.getByRole('button', {name: 'Shell rendered 0'}));

    const tally = counter.read();
    expect(screen.getByRole('button', {name: 'Shell rendered 1'})).toBeInTheDocument();
    expect(tally.count('QueryRunsProvider')).toBe(1);
    expect(tally.count('QueryWorkspace')).toBe(0);
  });
});
