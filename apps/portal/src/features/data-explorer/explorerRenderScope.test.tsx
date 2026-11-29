import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, screen} from '@testing-library/react';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createRenderCounter} from '../../test/renderCounter';
import {authenticated} from '../../test/authFixtures';
import {DataExplorerWorkspace} from './DataExplorerWorkspace';
import {EXPLORATION_TABS_STORAGE_PREFIX} from './dataExplorer.constants';
import {newExploration} from './exploration';
import {getDatabase, listTables} from '../catalog/glue.service';
import {getQueryResults, getQueryStatus, runQuery} from '../catalog/athena.service';
import {readSharedConnectionsCache} from '../shared-spaces/sharedSpaces.service';
import type {ExplorationTab, ExplorationTabsState} from './dataExplorer.types';

vi.mock('../catalog/glue.service', () => ({getDatabase: vi.fn(), listTables: vi.fn()}));
vi.mock('../catalog/athena.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/athena.service')>()),
  runQuery: vi.fn(),
  getQueryStatus: vi.fn(),
  getQueryResults: vi.fn()
}));
vi.mock('../shared-spaces/sharedSpaces.service', () => ({
  readSharedConnectionsCache: vi.fn(),
  enqueueSharedSpaceRequest: vi.fn()
}));

const ok = <T,>(data: T) => ({success: true as const, data});
const ROWS = 100;
const COLUMN_COUNT = 10;
const COLUMNS = Array.from({length: COLUMN_COUNT}, (_, c) => ({name: `c${c}`, type: 'varchar'}));
const report = (label: string, value: unknown) =>
  process.env.RENDER_SCOPE_REPORT && console.log(`RENDER_SCOPE ${label} ${JSON.stringify(value)}`);

function seedTabs(count: number) {
  const state: ExplorationTabsState = {
    version: 1,
    tabs: Array.from({length: count}, (_, i): ExplorationTab => ({
      id: `t${i}`,
      label: 'orders',
      exploration: newExploration({kind: 'table', spaceId: 'personal', database: 'alice', table: 'orders'}, `t${i}`),
      scannedByExecution: {},
      history: {past: [], future: []}
    })),
    activeTabId: 't0'
  };
  sessionStorage.setItem(`${EXPLORATION_TABS_STORAGE_PREFIX}alice`, JSON.stringify(state));
}

describe('DataExplorerWorkspace — what a gesture re-renders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.stubEnv('VITE_S3_USER_SPACE_BUCKET', 'user-space');
    vi.stubEnv('VITE_S3_SHARED_SPACE_BUCKET', 'shared-space');
    vi.mocked(readSharedConnectionsCache).mockResolvedValue(ok({version: 1, connections: []}) as never);
    vi.mocked(getDatabase).mockResolvedValue(ok({name: 'alice'}) as never);
    vi.mocked(listTables).mockResolvedValue(
      ok([{name: 'orders', tableType: 'EXTERNAL_TABLE', columns: COLUMNS}]) as never
    );
    vi.mocked(runQuery).mockResolvedValue(ok({queryExecutionId: 'exec-1'}) as never);
    vi.mocked(getQueryStatus).mockResolvedValue(
      ok({queryExecutionId: 'exec-1', state: 'SUCCEEDED', dataScannedBytes: 2048, engineExecutionTimeMillis: 120})
    );
    vi.mocked(getQueryResults).mockResolvedValue(
      ok({
        columns: COLUMNS,
        rows: Array.from({length: ROWS}, (_, r) => COLUMNS.map((_, c) => `r${r}c${c}`))
      }) as never
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('measures one column-resize move and one cursor move', {timeout: 30_000}, async () => {
    seedTabs(5);
    const counter = createRenderCounter();
    const {user} = renderWithProviders(
      <counter.Probe>
        <DataExplorerWorkspace />
      </counter.Probe>,
      {route: '/explore', auth: authenticated('alice')}
    );
    await screen.findByText(`r${ROWS - 1}c0`, undefined, {timeout: 20_000});
    const writes = vi.spyOn(Storage.prototype, 'setItem');

    const handle = screen.getByRole('separator', {name: 'Resize column c0'});
    fireEvent.pointerDown(handle, {clientX: 100, pointerId: 1});
    counter.reset();
    writes.mockClear();
    fireEvent.pointerMove(window, {clientX: 140, pointerId: 1});
    report('explorer.columnResizeMove', {
      ...counter.read(),
      storageWrites: writes.mock.calls.length,
      storageBytes: writes.mock.calls.reduce((sum, [, value]) => sum + String(value).length, 0)
    });
    fireEvent.pointerUp(window, {pointerId: 1});

    await user.click(screen.getByRole('gridcell', {name: 'r0c0'}));
    counter.reset();
    writes.mockClear();
    await user.keyboard('{ArrowDown}');
    report('explorer.cursorMove', {...counter.read(), storageWrites: writes.mock.calls.length});
    expect(true).toBe(true);
  });
});
