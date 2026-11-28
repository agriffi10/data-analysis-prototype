import {beforeEach, describe, expect, it, vi} from 'vitest';
import {screen} from '@testing-library/react';
import {QueryRunsProvider} from './QueryRunsProvider';
import {useQueryRuns, type QueryRunsContextValue} from './queryRunsContext';
import {getQueryStatus, runQuery} from '../catalog/athena.service';
import {appendQueryHistory, updateQueryHistoryEntry} from './queryHistory.service';
import {renderWithProviders} from '../../test/renderWithProviders';
import {authenticated} from '../../test/authFixtures';

vi.mock('../catalog/athena.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/athena.service')>()),
  runQuery: vi.fn(),
  stopQuery: vi.fn(),
  getQueryStatus: vi.fn()
}));
vi.mock('./queryHistory.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./queryHistory.service')>()),
  appendQueryHistory: vi.fn(),
  updateQueryHistoryEntry: vi.fn()
}));

const ok = <T,>(data: T) => ({success: true as const, data});
type Operations = Pick<QueryRunsContextValue, 'submitBatch' | 'handleStop' | 'dropRunState'>;

/** Reads the provider as a page does, and records the operations it was handed on every render. */
function Consumer({seen}: {seen: Operations[]}) {
  const {runs, submitBatch, handleStop, dropRunState} = useQueryRuns();
  seen.push({submitBatch, handleStop, dropRunState});
  const run = runs.t;
  return (
    <>
      <button
        type="button"
        onClick={() => submitBatch([{index: 0, sql: 'SELECT 1', range: {start: 0, end: 8}}], 'statement', 't')}>
        Run
      </button>
      <p>{run ? (run.done ? 'settled' : 'running') : 'idle'}</p>
    </>
  );
}

describe('QueryRunsProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(runQuery).mockResolvedValue(ok({queryExecutionId: 'q-1'}));
    vi.mocked(getQueryStatus).mockResolvedValue(
      ok({queryExecutionId: 'q-1', state: 'SUCCEEDED', dataScannedBytes: 1, engineExecutionTimeMillis: 1})
    );
    vi.mocked(appendQueryHistory).mockResolvedValue(ok({version: 1, entries: []}));
    vi.mocked(updateQueryHistoryEntry).mockResolvedValue(ok({version: 1, entries: []}));
  });

  it('hands out the same submitBatch, handleStop and dropRunState before a run and after it settles', async () => {
    const seen: Operations[] = [];
    const {user} = renderWithProviders(
      <QueryRunsProvider username="alice">
        <Consumer seen={seen} />
      </QueryRunsProvider>,
      {auth: authenticated('alice')}
    );

    await user.click(screen.getByRole('button', {name: 'Run'}));
    expect(await screen.findByText('settled')).toBeInTheDocument();

    expect(seen.length).toBeGreaterThan(2);
    for (const name of ['submitBatch', 'handleStop', 'dropRunState'] as const) {
      expect(new Set(seen.map((operations) => operations[name])).size, name).toBe(1);
    }
    expect(runQuery).toHaveBeenCalledTimes(1);
  });
});
