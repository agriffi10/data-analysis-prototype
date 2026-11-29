import {describe, it, expect, vi, beforeEach} from 'vitest';
import {waitFor, act} from '@testing-library/react';
import {renderHookWithProviders} from '../../test/renderWithProviders';

// Boundary-only mocks (react.md §21): the shared-connections cache read and the
// token re-mint are the seam. Everything else — the hook's merge,
// ordering, reconcile/refresh, polling window — runs for real.
vi.mock('../shared-spaces/sharedSpaces.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared-spaces/sharedSpaces.service')>()),
  readSharedConnectionsCache: vi.fn()
}));
vi.mock('../../lib/idToken', () => ({getIdToken: vi.fn()}));

import {readSharedConnectionsCache} from '../shared-spaces/sharedSpaces.service';
import {getIdToken} from '../../lib/idToken';
import {useConnections} from './useConnections';
import type {SharedConnectionsCache} from '../shared-spaces/sharedSpaces.types';

const mockRead = vi.mocked(readSharedConnectionsCache);
const mockForceRefresh = vi.mocked(getIdToken);

function cache(connections: SharedConnectionsCache['connections']): SharedConnectionsCache {
  return {version: 1, connections};
}

beforeEach(() => {
  vi.clearAllMocks();
  mockForceRefresh.mockResolvedValue({success: true, data: {} as never});
});

describe('useConnections (SPEC-052 FR-001)', () => {
  it('merges the personal database with shared entries (personal first, shared A–Z)', async () => {
    mockRead.mockResolvedValueOnce({
      success: true,
      data: cache([
        {name: 'zeta', role: 'member', status: 'active'},
        {name: 'alpha', role: 'owner', status: 'provisioning'}
      ])
    });
    const {result} = renderHookWithProviders(() => useConnections('alice'));

    await waitFor(() => expect(result.current.connections).toHaveLength(3));
    expect(result.current.error).toBeNull();
    expect(result.current.connections).toEqual([
      {id: 'personal', label: 'alice', database: 'alice', kind: 'personal'},
      {id: 'alpha', label: 'alpha', database: 'alpha', kind: 'shared', status: 'provisioning', role: 'owner'},
      {id: 'zeta', label: 'zeta', database: 'zeta', kind: 'shared', status: 'active', role: 'member'}
    ]);
  });

  it('yields personal-only on a missing/empty cache (not an error)', async () => {
    mockRead.mockResolvedValueOnce({success: true, data: cache([])});
    const {result} = renderHookWithProviders(() => useConnections('alice'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.connections).toEqual([{id: 'personal', label: 'alice', database: 'alice', kind: 'personal'}]);
  });

  it('surfaces a read error while leaving no connections (consumer falls back)', async () => {
    mockRead.mockResolvedValueOnce({success: false, error: {message: 'boom'}});
    const {result} = renderHookWithProviders(() => useConnections('alice'));

    await waitFor(() => expect(result.current.error).toEqual(expect.objectContaining({message: 'boom'})));
  });

  it('returns an empty list and never reads the cache when username is null', () => {
    const {result} = renderHookWithProviders(() => useConnections(null));
    expect(result.current.connections).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('refresh forces a credential refresh, then re-reads the cache', async () => {
    mockRead.mockResolvedValueOnce({success: true, data: cache([])});
    const {result} = renderHookWithProviders(() => useConnections('alice'));
    await waitFor(() => expect(result.current.connections).toHaveLength(1));
    expect(mockRead).toHaveBeenCalledTimes(1);

    // The pipeline has since flipped a connection to active; Refresh picks it up.
    mockRead.mockResolvedValueOnce({success: true, data: cache([{name: 'team', role: 'owner', status: 'active'}])});
    await act(async () => {
      await result.current.refresh();
    });

    expect(mockForceRefresh).toHaveBeenCalledWith(true);
    await waitFor(() => expect(result.current.connections).toHaveLength(2));
    expect(result.current.connections[1].database).toBe('team');
  });

  it('re-mints after the read that shows each of two close creates active, not at submit', async () => {
    // Each read and each re-mint, in order: a re-mint carries only the slots the
    // pipeline wrote before it, so what matters is which read it follows.
    const events: string[] = [];
    const reads = [
      cache([]),
      cache([
        {name: 'space_a', role: 'owner', status: 'provisioning'},
        {name: 'space_b', role: 'owner', status: 'provisioning'}
      ]),
      cache([
        {name: 'space_a', role: 'owner', status: 'active'},
        {name: 'space_b', role: 'owner', status: 'provisioning'}
      ]),
      cache([
        {name: 'space_a', role: 'owner', status: 'active'},
        {name: 'space_b', role: 'owner', status: 'active'}
      ])
    ];
    mockRead.mockImplementation(() => {
      const data = reads.shift() ?? cache([]);
      events.push(
        `read:${data.connections
          .filter((c) => c.status === 'active')
          .map((c) => c.name)
          .join(',')}`
      );
      return Promise.resolve({success: true, data});
    });
    mockForceRefresh.mockImplementation(() => {
      events.push('remint');
      return Promise.resolve({success: true, data: undefined});
    });
    const {result} = renderHookWithProviders(() => useConnections('alice'));
    await waitFor(() => expect(result.current.listReadsSettled).toBe(1));

    // Both creates submitted back to back; then the polls see a turn active, b turn active.
    await act(async () => {
      await result.current.reconcile();
    });
    await act(async () => {
      await result.current.reconcile();
    });
    await act(async () => {
      await result.current.rereadList();
    });

    expect(events).toEqual(['read:', 'read:', 'read:space_a', 'remint', 'read:space_a,space_b', 'remint']);
    await waitFor(() =>
      expect(result.current.connections.map((c) => c.database)).toEqual(['alice', 'space_a', 'space_b'])
    );
  });

  it('re-mints on the first read of a page that finds a space already active, and answers only after it', async () => {
    let settle: () => void = () => undefined;
    mockForceRefresh.mockImplementationOnce(
      () => new Promise((resolve) => (settle = () => resolve({success: true, data: undefined})))
    );
    mockRead.mockResolvedValue({success: true, data: cache([{name: 'team', role: 'member', status: 'active'}])});
    const {result} = renderHookWithProviders(() => useConnections('alice'));
    await waitFor(() => expect(mockForceRefresh).toHaveBeenCalledTimes(1));

    // Until the token carries the claim, no consumer may see the space and read it.
    expect(result.current.connections.map((c) => c.database)).toEqual(['alice']);
    await act(async () => settle());
    await waitFor(() => expect(result.current.connections.map((c) => c.database)).toEqual(['alice', 'team']));

    await act(async () => {
      await result.current.rereadList();
    });
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(mockForceRefresh).toHaveBeenCalledTimes(1);
  });

  it('retries a failed re-mint on the next read, and re-mints when a space disappears', async () => {
    const team = cache([{name: 'team', role: 'member', status: 'active'}]);
    mockRead
      .mockResolvedValueOnce({success: true, data: cache([])})
      .mockResolvedValueOnce({success: true, data: team})
      .mockResolvedValueOnce({success: true, data: team})
      .mockResolvedValueOnce({success: true, data: team})
      .mockResolvedValueOnce({success: true, data: cache([])});
    const {result} = renderHookWithProviders(() => useConnections('alice'));
    await waitFor(() => expect(result.current.listReadsSettled).toBe(1));
    expect(mockForceRefresh).not.toHaveBeenCalled();

    // The read that shows 'team' active re-mints, and the session store is down.
    mockForceRefresh.mockResolvedValueOnce({success: false, error: {message: '', code: 'ApiUnavailable'}});
    const reread = async () =>
      act(async () => {
        await result.current.rereadList();
      });
    await reread();
    expect(mockForceRefresh).toHaveBeenCalledTimes(1);
    // The cache already shows it active, so only the remembered failure makes this read retry.
    await reread();
    expect(mockForceRefresh).toHaveBeenCalledTimes(2);
    await reread();
    expect(mockForceRefresh).toHaveBeenCalledTimes(2);

    // Leaving clears the slot before the card goes, so the read without it re-mints.
    await reread();
    expect(mockRead).toHaveBeenCalledTimes(5);
    expect(mockForceRefresh).toHaveBeenCalledTimes(3);
  });
});
