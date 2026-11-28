import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createProgressCoalescer, createRefreshCoalescer} from './uploadCoalescing';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createProgressCoalescer', () => {
  it('dispatches the first report at once and the rest of a window together, the latest per item winning', () => {
    const dispatch = vi.fn();
    const progress = createProgressCoalescer(dispatch, 100);

    progress.report('a', 1, 100);
    for (let loaded = 2; loaded <= 60; loaded += 1) progress.report('a', loaded, 100);
    progress.report('b', 7, 50);
    expect(dispatch.mock.calls).toEqual([[{a: {loaded: 1, total: 100}}]]);

    vi.advanceTimersByTime(100);

    expect(dispatch.mock.calls[1]).toEqual([{a: {loaded: 60, total: 100}, b: {loaded: 7, total: 50}}]);
    expect(dispatch).toHaveBeenCalledTimes(2);

    // The window that dispatched opened the next, so a report just after it is held too.
    progress.report('a', 61, 100);
    expect(dispatch).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(100);
    expect(dispatch).toHaveBeenLastCalledWith({a: {loaded: 61, total: 100}});
  });

  it('drops a report repeating what was last dispatched, whether it led or was flushed', () => {
    const dispatch = vi.fn();
    const progress = createProgressCoalescer(dispatch, 100);
    progress.report('a', 1, 100);
    progress.report('a', 5, 100);
    vi.advanceTimersByTime(100);
    // Held in the window the flush opened, and the same as what that flush sent.
    progress.report('a', 5, 100);
    vi.advanceTimersByTime(100);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    progress.report('a', 5, 100);
    vi.advanceTimersByTime(100);

    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never dispatches a report held for an item whose attempt settled, and starts the retry afresh', () => {
    const dispatch = vi.fn();
    const progress = createProgressCoalescer(dispatch, 100);
    progress.report('a', 10, 100);
    progress.report('a', 40, 100);

    progress.settle('a');
    vi.advanceTimersByTime(100);
    expect(dispatch).toHaveBeenCalledTimes(1);

    // The retry may report the very figures the first attempt led with; they are news again.
    progress.report('a', 10, 100);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('dispatches nothing after stop, leaves no timer, and works again afterwards', () => {
    const dispatch = vi.fn();
    const progress = createProgressCoalescer(dispatch, 100);
    progress.report('a', 1, 100);
    progress.report('a', 2, 100);

    progress.stop();
    expect(vi.getTimerCount()).toBe(0);

    progress.report('a', 3, 100);
    vi.advanceTimersByTime(1_000);
    // The report held at the stop is never sent, even once the coalescer is used again.
    expect(dispatch.mock.calls).toEqual([[{a: {loaded: 1, total: 100}}], [{a: {loaded: 3, total: 100}}]]);
  });
});

describe('createRefreshCoalescer', () => {
  it('refreshes a folder at once, then once per window while requests keep arriving, then goes idle', () => {
    const invalidate = vi.fn();
    const listing = createRefreshCoalescer(invalidate, 2_000);

    listing.refresh('us', 'alice/');
    expect(invalidate.mock.calls).toEqual([['us', 'alice/']]);

    for (let file = 0; file < 29; file += 1) listing.refresh('us', 'alice/');
    expect(invalidate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2_000);
    expect(invalidate).toHaveBeenCalledTimes(2);

    // The window that refreshed opened the next, so a request just after it waits for its end.
    listing.refresh('us', 'alice/');
    expect(invalidate).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2_000);
    expect(invalidate).toHaveBeenCalledTimes(3);

    // Nothing arrives in the window that opened, so it closes idle.
    vi.advanceTimersByTime(2_000);
    expect(invalidate).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);

    listing.refresh('us', 'alice/');
    expect(invalidate).toHaveBeenCalledTimes(4);
  });

  it('keeps folders apart: a window open on one does not hold another back', () => {
    const invalidate = vi.fn();
    const listing = createRefreshCoalescer(invalidate, 2_000);

    listing.refresh('us', 'alice/');
    listing.refresh('us', 'alice/docs/');
    listing.refresh('shared', 'alice/');
    listing.refresh('us', 'alice/docs/');

    expect(invalidate.mock.calls).toEqual([
      ['us', 'alice/'],
      ['us', 'alice/docs/'],
      ['shared', 'alice/']
    ]);
    vi.advanceTimersByTime(2_000);
    expect(invalidate.mock.calls.slice(3)).toEqual([['us', 'alice/docs/']]);
  });

  it('on stop refreshes each folder still waiting once, leaves alone one that is not, leaves no timer, and works again', () => {
    const invalidate = vi.fn();
    const listing = createRefreshCoalescer(invalidate, 2_000);
    listing.refresh('us', 'waiting/');
    listing.refresh('us', 'waiting/');
    listing.refresh('us', 'settled/');
    invalidate.mockClear();

    listing.stop();

    expect(invalidate.mock.calls).toEqual([['us', 'waiting/']]);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(invalidate).toHaveBeenCalledTimes(1);

    // Still usable: the folder that was waiting refreshes at once again.
    listing.refresh('us', 'waiting/');
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});
