import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, screen, within} from '@testing-library/react';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createRenderCounter, type RenderCounter} from '../../test/renderCounter';
import {authenticated} from '../../test/authFixtures';
import {withFakeTimers} from '../../test/fakeTimers';
import {DataExplorerWorkspace} from './DataExplorerWorkspace';
import {EXPLORATION_TABS_PERSIST_DELAY_MS, EXPLORATION_TABS_STORAGE_PREFIX} from './dataExplorer.constants';
import {DEFAULT_COLUMN_WIDTH} from '../catalog/catalog.constants';
import {newExploration} from './exploration';
import {openExplorationOptions} from './explorationOptions.testkit';
import {flushStoredTabs} from './explorationTabs.testkit';
import {renderExplorationSql} from './renderExplorationSql';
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
// Not a service: wrapped, still calling the real renderer, because how often it runs is the cost
// being budgeted and the string it returns is the same either way.
vi.mock('./renderExplorationSql', async (importOriginal) => {
  const original = await importOriginal<typeof import('./renderExplorationSql')>();
  return {...original, renderExplorationSql: vi.fn(original.renderExplorationSql)};
});

const ok = <T,>(data: T) => ({success: true as const, data});
const ROWS = 100;
const COLUMN_COUNT = 10;
const COLUMNS = Array.from({length: COLUMN_COUNT}, (_, c) => ({name: `c${c}`, type: 'varchar'}));
const KEY = `${EXPLORATION_TABS_STORAGE_PREFIX}alice`;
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
  sessionStorage.setItem(KEY, JSON.stringify(state));
}

/** Five tabs, the active one showing a 100-row by 10-column page, with the counter around it. */
async function renderExplorer(): Promise<{
  counter: RenderCounter;
  user: ReturnType<typeof renderWithProviders>['user'];
}> {
  seedTabs(5);
  const counter = createRenderCounter();
  const {user} = renderWithProviders(
    <counter.Probe>
      <DataExplorerWorkspace />
    </counter.Probe>,
    {route: '/explore', auth: authenticated('alice')}
  );
  await screen.findByText(`r${ROWS - 1}c0`, undefined, {timeout: 20_000});
  return {counter, user};
}

const tabWrites = (writes: {mock: {calls: unknown[][]}}) => writes.mock.calls.filter(([key]) => key === KEY);
const firstColumnWidth = () => (document.querySelectorAll('col')[1] as HTMLTableColElement).style.width;

// The workspace's first render runs the real Athena poll and draws 1,000 cells, which takes
// seconds under a full suite; each case gets the time its arrangement needs.
describe('DataExplorerWorkspace — what a gesture re-renders', {timeout: 30_000}, () => {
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

  it('redraws no cell and renders no statement on one move of a column drag', async () => {
    const {counter} = await renderExplorer();
    const handle = screen.getByRole('separator', {name: 'Resize column c0'});
    fireEvent.pointerDown(handle, {clientX: 100, pointerId: 1});
    counter.reset();
    vi.mocked(renderExplorationSql).mockClear();

    fireEvent.pointerMove(window, {clientX: 140, pointerId: 1});

    const tally = counter.read();
    report('explorer.columnResizeMove', tally);
    expect(firstColumnWidth()).toBe(`${DEFAULT_COLUMN_WIDTH + 40}px`);
    expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_COLUMN_WIDTH + 40));
    expect(tally.count('ExplorationGrid')).toBe(1);
    expect(tally.count('CellValue')).toBe(0);
    expect(renderExplorationSql).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, {pointerId: 1});
  });

  it('redraws only the two rows an ArrowDown moves the cursor between', async () => {
    const {counter, user} = await renderExplorer();
    await user.click(screen.getByRole('gridcell', {name: 'r0c0'}));
    counter.reset();

    await user.keyboard('{ArrowDown}');

    const tally = counter.read();
    report('explorer.cursorMove', tally);
    const entered = screen.getByRole('gridcell', {name: 'r1c0'});
    expect(entered).toHaveFocus();
    expect(entered).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('gridcell', {name: 'r0c0'})).toHaveAttribute('aria-selected', 'false');
    expect(tally.count('ExplorationGridRow')).toBe(2);
    expect(tally.count('CellValue')).toBeLessThanOrEqual(2 * COLUMN_COUNT);
  });

  it('redraws only the rows a Shift+ArrowDown adds to the selection', async () => {
    const {counter, user} = await renderExplorer();
    await user.click(screen.getByRole('gridcell', {name: 'r0c0'}));
    counter.reset();

    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');

    const tally = counter.read();
    expect(screen.getByRole('gridcell', {name: 'r0c0'})).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('gridcell', {name: 'r1c0'})).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('gridcell', {name: 'r2c0'})).toHaveAttribute('aria-selected', 'false');
    expect(tally.count('ExplorationGridRow')).toBeGreaterThan(0);
    expect(tally.count('CellValue')).toBeLessThanOrEqual(2 * COLUMN_COUNT);
  });

  it('redraws no cell and renders no statement when the Value panel opens', async () => {
    const {counter, user} = await renderExplorer();
    await user.click(screen.getByRole('gridcell', {name: 'r0c0'}));
    const menu = await openExplorationOptions(user);
    counter.reset();
    vi.mocked(renderExplorationSql).mockClear();

    await user.click(within(menu).getByRole('menuitem', {name: 'Value'}));

    const tally = counter.read();
    expect(screen.getByRole('complementary', {name: /value/i})).toBeInTheDocument();
    expect(tally.count('ValuePanel')).toBe(1);
    expect(tally.count('CellValue')).toBe(0);
    expect(renderExplorationSql).not.toHaveBeenCalled();
  });

  it('writes twenty moves of a drag to session storage once, a delay after the first, holding the last width', async () => {
    await renderExplorer();
    const handle = screen.getByRole('separator', {name: 'Resize column c0'});
    // The page's own loading (the scan it records) may still have a write pending on the real
    // clock; written now, so the window measured is the drag's.
    flushStoredTabs();
    const writes = vi.spyOn(Storage.prototype, 'setItem');

    // `fireEvent` on the fake clock: `userEvent` settles each step on a timer, and a pointer
    // drag has no `userEvent` form that leaves the window to the coalescer alone.
    await withFakeTimers(async () => {
      fireEvent.pointerDown(handle, {clientX: 100, pointerId: 1});
      for (let move = 1; move <= 20; move += 1) fireEvent.pointerMove(window, {clientX: 100 + move, pointerId: 1});
      act(() => void vi.advanceTimersByTime(EXPLORATION_TABS_PERSIST_DELAY_MS - 1));
      expect(tabWrites(writes)).toHaveLength(0);
      act(() => void vi.advanceTimersByTime(1));
      fireEvent.pointerUp(window, {pointerId: 1});
    });

    expect(firstColumnWidth()).toBe(`${DEFAULT_COLUMN_WIDTH + 20}px`);
    expect(tabWrites(writes)).toHaveLength(1);
    const stored = JSON.parse(String(tabWrites(writes)[0][1])) as ExplorationTabsState;
    expect(stored.tabs[0].exploration.presentation.columnWidths).toEqual({c0: DEFAULT_COLUMN_WIDTH + 20});
  });
});
