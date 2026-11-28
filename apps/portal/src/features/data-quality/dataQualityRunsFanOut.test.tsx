import {useState} from 'react';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, screen, within} from '@testing-library/react';
import {authenticated} from '../../test/authFixtures';
import {deferredReads, type DeferredReads} from '../../test/deferredReads';
import {withFakeTimers} from '../../test/fakeTimers';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createQueryClient} from '../../lib/queryClient';
import {DataQualityPage} from './DataQualityPage';
import type {DataQualityRunSummary} from './dataQuality.types';
import * as runsService from './dataQualityRuns.service';
import * as sharedSpaces from '../shared-spaces/sharedSpaces.service';

// How many spaces' indexes the list reads at once. Every index read is a promise the test settles
// by hand, so the overlap is counted and not inferred.

vi.mock('./dataQualityRuns.service', async (importActual) => ({
  ...(await importActual<typeof runsService>()),
  getRunsIndex: vi.fn()
}));
vi.mock('../shared-spaces/sharedSpaces.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared-spaces/sharedSpaces.service')>()),
  readSharedConnectionsCache: vi.fn()
}));
vi.mock('./dataQuality.service', () => ({enqueueQualityCheck: vi.fn()}));

describe('DataQualityPage — the list’s fan-out across spaces', () => {
  const SHARED = Array.from({length: 11}, (_, i) => `team-${String(i + 1).padStart(2, '0')}`);
  /** Twelve spaces, in the order the list asks for them: personal, then shared A–Z. */
  const SPACES = ['alice', ...SHARED];

  let reads: DeferredReads;

  /** One check per space, each a day newer than the space before it, so the newest is team-11's. */
  const checkOf = (space: string): DataQualityRunSummary => ({
    requestId: `r-${space}`,
    space,
    location: `${space}/sales/`,
    format: 'csv',
    verdict: 'clean',
    fileCount: 1,
    hasIncompleteFigures: false,
    timestamp: `2026-07-${String(SPACES.indexOf(space) + 1).padStart(2, '0')}T10:00:00Z`
  });
  const ok = (runs: DataQualityRunSummary[]) => ({success: true as const, data: runs});
  const unavailable = {success: false as const, error: {message: 'nope', code: 'ApiUnavailable'}};

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_S3_USER_SPACE_BUCKET', 'user-space');
    vi.stubEnv('VITE_S3_SHARED_SPACE_BUCKET', 'shared-space');
    reads = deferredReads();
    vi.mocked(sharedSpaces.readSharedConnectionsCache).mockResolvedValue({
      success: true,
      data: {version: 1, connections: SHARED.map((name) => ({name, role: 'member', status: 'active'}))}
    });
    vi.mocked(runsService.getRunsIndex).mockImplementation((_bucket, space) => reads.start(space));
  });

  /** Lets everything a settle or a clock move woke run to rest, on whichever clock the case uses. */
  const rest = (ms = 0) =>
    act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(ms);
      else await new Promise((done) => setTimeout(done, ms));
    });

  /** Rests until `check` holds. */
  async function until(check: () => boolean, what: string) {
    for (let turn = 0; turn < 50 && !check(); turn++) await rest();
    if (!check()) throw new Error(`never happened: ${what}`);
  }

  /** Answers every read in flight, and every read that answer lets start, until none is left. */
  async function answerAll(answerOf: (space: string) => unknown = (space) => ok([checkOf(space)])) {
    while (reads.inFlight().length > 0) {
      for (const space of reads.inFlight()) reads.resolve(space, answerOf(space));
      await rest();
    }
  }

  /** The page behind a toggle, standing in for leaving it and coming back. */
  function Leavable() {
    const [shown, setShown] = useState(true);
    return (
      <>
        {shown && <DataQualityPage />}
        <button
          type="button"
          onClick={() => setShown((s) => !s)}>
          {shown ? 'Leave the page' : 'Return to the page'}
        </button>
      </>
    );
  }

  const renderPage = () =>
    renderWithProviders(<DataQualityPage />, {route: '/data-quality', auth: authenticated('alice')});

  /** The locations of the listed checks, in the order the list shows them. */
  const listed = () =>
    screen.getAllByRole('link', {name: /\/sales\//}).map((link) => /(\S+)\/sales\//.exec(link.textContent ?? '')?.[1]);

  // TEMPORARY: the baseline readout, removed once the numbers are recorded.
  const report = (what: string, figures: Record<string, unknown>) =>
    console.log(`INDEX_READS ${what} ${JSON.stringify(figures)}`);

  it('reads twelve spaces four at a time and lists every space’s checks, newest first', async () => {
    renderPage();
    await until(() => reads.inFlight().length > 0, 'the first index read');
    const atOpen = reads.inFlight().length;

    await answerAll();

    report('open', {atOpen, max: reads.maxInFlight(), started: reads.started().length});
    expect(atOpen).toBe(4);
    expect(reads.maxInFlight()).toBe(4);
    expect(reads.started()).toEqual(SPACES);
    // The first ten of twelve, newest first; the pager holds the rest.
    expect(listed()).toEqual(SPACES.toReversed().slice(0, 10));
    expect(screen.getByText(/1–10 of 12/)).toBeInTheDocument();
  });

  it('lists the other eleven and names the space whose read a retry could clear', async () => {
    renderPage();
    await until(() => reads.inFlight().length > 0, 'the first index read');

    await answerAll((space) => (space === 'team-02' ? unavailable : ok([checkOf(space)])));

    expect(reads.maxInFlight()).toBe(4);
    expect(screen.getByText(/1–10 of 11/)).toBeInTheDocument();
    expect(listed()).not.toContain('team-02');
    expect(screen.getByText('Checks from team-02 couldn’t be loaded.')).toBeInTheDocument();
  });

  it('shows its error, not an empty history, when every space’s read fails', async () => {
    renderPage();
    await until(() => reads.inFlight().length > 0, 'the first index read');

    await answerAll(() => unavailable);

    report('all failed', {max: reads.maxInFlight(), started: reads.started().length});
    expect(reads.maxInFlight()).toBe(4);
    expect(reads.started()).toEqual(SPACES);
    expect(within(screen.getByRole('alert')).getByRole('button', {name: /try again/i})).toBeInTheDocument();
    expect(screen.queryByText('No quality checks yet')).not.toBeInTheDocument();
  });

  it('keeps four in flight across both runs when Refresh is pressed while a re-read is running', async () => {
    await withFakeTimers(async () => {
      const {user} = renderWithProviders(<Leavable />, {
        route: '/data-quality',
        auth: authenticated('alice'),
        queryClient: createQueryClient()
      });
      await until(() => reads.inFlight().length > 0, 'the first index read');
      await answerAll();
      const loaded = reads.started().length;

      // Back on the page after the list went stale: it is shown at once and read again behind it.
      await user.click(screen.getByRole('button', {name: 'Leave the page'}));
      await rest(31_000);
      await user.click(screen.getByRole('button', {name: 'Return to the page'}));
      await until(() => reads.started().length > loaded, 'the re-read on return');
      await user.click(screen.getByRole('button', {name: 'Refresh data quality checks'}));
      await rest();
      const afterRefresh = reads.inFlight().length;
      await answerAll();

      report('refresh', {afterRefresh, max: reads.maxInFlight(), reread: reads.started().length - loaded});
      expect(afterRefresh).toBe(4);
      expect(reads.maxInFlight()).toBe(4);
      // Both runs read every space: the re-read Refresh replaced is not cancelled, only kept in line.
      expect(reads.started().slice(loaded).toSorted()).toEqual([...SPACES, ...SPACES].toSorted());
      expect(listed()).toEqual(SPACES.toReversed().slice(0, 10));
    });
  });
});
