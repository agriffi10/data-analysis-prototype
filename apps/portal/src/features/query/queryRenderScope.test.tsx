import {QueryWorkspace} from './QueryWorkspace';
import {QueryRunsProvider} from './QueryRunsProvider';
import {authenticated} from '../../test/authFixtures';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, screen} from '@testing-library/react';
import {QUERY_RESULTS_PAGE_SIZE_STORAGE_PREFIX} from './query.constants';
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

const ROWS = Number(process.env.RENDER_SCOPE_ROWS ?? 200);
const COLUMNS = 10;
const report = (label: string, value: unknown) =>
  process.env.RENDER_SCOPE_REPORT && console.log(`RENDER_SCOPE ${label} ${JSON.stringify(value)}`);

describe('QueryWorkspace — what a gesture re-renders', () => {
  beforeEach(installWorkspaceMocks);
  afterEach(resetViewport);

  let heights: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    heights = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(1000);
  });
  afterEach(() => heights.mockRestore());

  async function renderWithResult() {
    sessionStorage.setItem(`${QUERY_RESULTS_PAGE_SIZE_STORAGE_PREFIX}alice`, '1000');
    mockGetResults.mockResolvedValue(
      ok({
        columns: Array.from({length: COLUMNS}, (_, c) => ({name: `c${c}`, type: 'string'})),
        rows: Array.from({length: ROWS}, (_, r) => Array.from({length: COLUMNS}, (_, c) => `r${r}c${c}`)),
        nextToken: undefined
      })
    );
    seedSingle('SELECT 1');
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
    await screen.findByText(`r${ROWS - 1}c0`, undefined, {timeout: 20_000});
    return {...rendered, counter};
  }

  it('measures one keystroke, one divider move and one column-resize move', {timeout: 60_000}, async () => {
    const {counter} = await renderWithResult();
    const writes = vi.spyOn(Storage.prototype, 'setItem');

    counter.reset();
    writes.mockClear();
    fireEvent.change(editor(), {target: {value: 'SELECT 12'}});
    report('query.keystroke', {...counter.read(), storageWrites: writes.mock.calls.length});

    const divider = screen.getByRole('separator', {name: 'Resize the editor and results'});
    fireEvent.pointerDown(divider, {clientY: 500});
    counter.reset();
    fireEvent.pointerMove(window, {clientY: 600});
    report('query.dividerMove', counter.read());
    fireEvent.pointerUp(window);

    const handle = screen.getByRole('separator', {name: 'Resize column c0'});
    fireEvent.pointerDown(handle, {clientX: 100, pointerId: 1});
    counter.reset();
    fireEvent.pointerMove(window, {clientX: 140, pointerId: 1});
    report('query.columnResizeMove', counter.read());
    fireEvent.pointerUp(window, {pointerId: 1});
    expect(true).toBe(true);
  });
});
