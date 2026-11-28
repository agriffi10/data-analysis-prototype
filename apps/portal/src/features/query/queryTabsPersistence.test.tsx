import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, screen} from '@testing-library/react';
import {QUERY_TABS_STORAGE_PREFIX, TAB_PERSIST_DELAY_MS} from './query.constants';
import {
  editor,
  installWorkspaceMocks,
  remountableWorkspace,
  renderWorkspace,
  resetViewport,
  seedSingle
} from '../../test/queryWorkspaceSupport';
import {renderWithProviders} from '../../test/renderWithProviders';
import {authenticated} from '../../test/authFixtures';
import {withFakeTimers} from '../../test/fakeTimers';
import {buildOpenSqlHandoff} from '../../lib/routeHandoff';
import type {QueryTabsState} from './query.types';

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

const KEY = `${QUERY_TABS_STORAGE_PREFIX}alice`;
const stored = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as QueryTabsState | null;

// The workspace is rendered on the real clock, so its lazy editor and its queries settle, and
// the gesture is then driven on the fake one with `act` and synchronous queries: a failed
// `findBy` or `waitFor` poll would move the fake clock itself.
describe('QueryWorkspace — when the tabs reach session storage', () => {
  beforeEach(installWorkspaceMocks);
  afterEach(resetViewport);

  it('writes twenty keystrokes once, holding the last, a delay after the first', async () => {
    seedSingle('SELECT 1');
    renderWorkspace();
    await screen.findByLabelText('SQL editor');
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const tabWrites = () => writes.mock.calls.filter(([key]) => key === KEY);

    await withFakeTimers(async () => {
      for (let i = 1; i <= 20; i += 1) fireEvent.change(editor(), {target: {value: `SELECT ${i}`}});
      act(() => void vi.advanceTimersByTime(TAB_PERSIST_DELAY_MS - 1));
      expect(tabWrites()).toHaveLength(0);
      act(() => void vi.advanceTimersByTime(1));
    });

    expect(editor()).toHaveValue('SELECT 20');
    expect(tabWrites()).toHaveLength(1);
    expect(stored()?.tabs[0].sql).toBe('SELECT 20');
    writes.mockRestore();
  });

  it('stores an opened, a switched and a closed tab within the delay, and a remount restores them', async () => {
    seedSingle('SELECT 1');
    const workspace = remountableWorkspace();
    renderWithProviders(workspace, {auth: authenticated('alice')});
    await screen.findByLabelText('SQL editor');

    await withFakeTimers(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'New query tab'}));
      fireEvent.click(screen.getByRole('button', {name: 'New query tab'}));
      fireEvent.click(screen.getByRole('tab', {name: /Query 2/}));
      fireEvent.keyDown(screen.getByRole('tab', {name: /Query 3/}), {key: 'Delete'});
      act(() => void vi.advanceTimersByTime(TAB_PERSIST_DELAY_MS));
      expect(stored()?.tabs.map((t) => t.label)).toEqual(['Query 1', 'Query 2']);
    });
    fireEvent.click(screen.getByRole('button', {name: 'Hide the workspace'}));
    fireEvent.click(screen.getByRole('button', {name: 'Show the workspace'}));

    expect(await screen.findByRole('tab', {name: /Query 2/})).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Query 1', 'Query 2']);
  });

  it('stores a tab a hand-off opens on the phone within the delay, as any other', async () => {
    window.innerWidth = 390;
    seedSingle('SELECT 1');

    await withFakeTimers(async () => {
      renderWorkspace({pathname: '/query', state: buildOpenSqlHandoff({sql: 'SELECT 2', label: 'orders'})});
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('heading', {name: 'orders'})).toBeInTheDocument();
      expect(stored()?.tabs.map((t) => t.label)).toEqual(['Query 1']);

      await act(() => vi.advanceTimersByTimeAsync(TAB_PERSIST_DELAY_MS));
    });

    expect(stored()?.tabs.map((t) => t.label)).toEqual(['Query 1', 'orders']);
    expect(stored()?.tabs[1].sql).toBe('SELECT 2');
  });

  it('keeps text typed inside the delay across an unmount, under StrictMode', async () => {
    seedSingle('SELECT 1');
    const first = renderWorkspace(undefined, {strictMode: true});
    await screen.findByLabelText('SQL editor');

    fireEvent.change(editor(), {target: {value: 'SELECT typed just now'}});
    first.unmount();

    expect(stored()?.tabs[0].sql).toBe('SELECT typed just now');
    renderWorkspace(undefined, {strictMode: true});
    expect(await screen.findByLabelText('SQL editor')).toHaveValue('SELECT typed just now');
  });
});
