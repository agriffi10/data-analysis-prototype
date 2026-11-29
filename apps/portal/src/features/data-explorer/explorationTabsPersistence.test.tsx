import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, screen} from '@testing-library/react';
import {renderWithProviders} from '../../test/renderWithProviders';
import {authenticated} from '../../test/authFixtures';
import {withFakeTimers} from '../../test/fakeTimers';
import {DataExplorerWorkspace} from './DataExplorerWorkspace';
import {EXPLORATION_TABS_PERSIST_DELAY_MS, EXPLORATION_TABS_STORAGE_PREFIX} from './dataExplorer.constants';
import {COLUMN_RESIZE_STEP_PX, DEFAULT_COLUMN_WIDTH} from '../catalog/catalog.constants';
import {newExploration} from './exploration';
import {flushStoredTabs} from './explorationTabs.testkit';
import {getDatabase, listTables} from '../catalog/glue.service';
import {getQueryResults, getQueryStatus, runQuery} from '../catalog/athena.service';
import {readSharedConnectionsCache} from '../shared-spaces/sharedSpaces.service';
import type {ExplorationTabsState} from './dataExplorer.types';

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
const KEY = `${EXPLORATION_TABS_STORAGE_PREFIX}alice`;
const COLUMNS = [
  {name: 'state', type: 'varchar'},
  {name: 'qty', type: 'integer'}
];
const WIDER = DEFAULT_COLUMN_WIDTH + COLUMN_RESIZE_STEP_PX;

/** The tabs exactly as storage holds them now, with no flush: what is pending is the point. */
const storedAsIs = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as ExplorationTabsState | null;
const storedWidths = () => storedAsIs()?.tabs[0].exploration.presentation.columnWidths;

function seedTab() {
  const state: ExplorationTabsState = {
    version: 1,
    tabs: [
      {
        id: 't1',
        label: 'orders',
        exploration: newExploration({kind: 'table', spaceId: 'personal', database: 'alice', table: 'orders'}, 't1'),
        scannedByExecution: {},
        history: {past: [], future: []}
      }
    ],
    activeTabId: 't1'
  };
  sessionStorage.setItem(KEY, JSON.stringify(state));
}

/**
 * Renders the workspace on the real clock and waits for its rows, then writes whatever its loading
 * left pending, so a test's window starts with nothing unwritten.
 */
async function renderSettled(options: {strictMode?: boolean} = {}) {
  const view = renderWithProviders(<DataExplorerWorkspace />, {
    route: '/explore',
    auth: authenticated('alice'),
    ...options
  });
  await screen.findByRole('gridcell', {name: 'NY'});
  flushStoredTabs();
  return view;
}

const widen = () =>
  fireEvent.keyDown(screen.getByRole('separator', {name: 'Resize column state'}), {key: 'ArrowRight'});

// The gestures run on the fake clock with `fireEvent` and synchronous queries: a `userEvent` step
// or a `findBy` poll would move the fake clock itself, and with it the window being measured.
describe('DataExplorerWorkspace — when the tabs reach session storage', () => {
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
    let seq = 0;
    vi.mocked(runQuery).mockImplementation((async () => {
      seq += 1;
      return ok({queryExecutionId: `exec-${seq}`});
    }) as never);
    vi.mocked(getQueryStatus).mockImplementation((async (queryExecutionId: string) =>
      ok({queryExecutionId, state: 'SUCCEEDED', dataScannedBytes: 2048, engineExecutionTimeMillis: 120})) as never);
    vi.mocked(getQueryResults).mockResolvedValue(ok({columns: COLUMNS, rows: [['NY', '9']]}) as never);
    seedTab();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('writes a change made inside the delay as the workspace unmounts, and the next mount restores it, under StrictMode', async () => {
    const first = await renderSettled({strictMode: true});

    await withFakeTimers(async () => {
      widen();
      expect(storedWidths()).toEqual({});
      first.unmount();
    });

    expect(storedWidths()).toEqual({state: WIDER});
    await renderSettled({strictMode: true});
    expect(screen.getByRole('separator', {name: 'Resize column state'})).toHaveAttribute(
      'aria-valuenow',
      String(WIDER)
    );
  });

  it('writes a change made inside the delay when the page is hidden', async () => {
    await renderSettled();

    await withFakeTimers(async () => {
      widen();
      expect(storedWidths()).toEqual({});
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(storedWidths()).toEqual({state: WIDER});
  });

  it('writes an applied filter a delay after it, and a remount restores the filter', async () => {
    const first = await renderSettled();

    await withFakeTimers(async () => {
      fireEvent.click(screen.getByRole('button', {name: /^Column options: state/}));
      fireEvent.click(screen.getByRole('menuitem', {name: 'Filter: equals…'}));
      fireEvent.change(screen.getByLabelText('Value'), {target: {value: 'NY'}});
      fireEvent.click(screen.getByRole('button', {name: 'Apply filter'}));
      expect(storedAsIs()?.tabs[0].exploration.query.filters).toEqual([]);
      act(() => void vi.advanceTimersByTime(EXPLORATION_TABS_PERSIST_DELAY_MS));
    });

    expect(storedAsIs()?.tabs[0].exploration.query.filters).toEqual([
      {column: 'state', operator: '=', value: 'NY', valueKind: 'string'}
    ]);
    first.unmount();
    renderWithProviders(<DataExplorerWorkspace />, {route: '/explore', auth: authenticated('alice')});
    expect(await screen.findByRole('button', {name: 'Remove filter: state equals “NY”'})).toBeInTheDocument();
  });
});
