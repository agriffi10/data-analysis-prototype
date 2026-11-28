import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {coalescedWrite} from './coalescedWrite';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('coalescedWrite', () => {
  it('writes twenty changes inside one delay once, holding the last, and leaves no timer', () => {
    const write = vi.fn();
    const persist = coalescedWrite(write, 300);

    for (let i = 1; i <= 20; i += 1) persist.set(`SELECT ${i}`);
    vi.advanceTimersByTime(299);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(write.mock.calls).toEqual([['SELECT 20']]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits from the first unwritten change, so a change every 100 ms still writes about every delay', () => {
    const write = vi.fn();
    const persist = coalescedWrite(write, 300);

    for (let i = 1; i <= 10; i += 1) {
      persist.set(i);
      vi.advanceTimersByTime(100);
    }

    // A wait restarted by every change would not have written once in this second.
    expect(write.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(write.mock.calls.map(([value]) => value)).toEqual([3, 6, 9]);
  });

  it('writes what is held at once on a flush, writes nothing when nothing is held, and leaves no timer', () => {
    const write = vi.fn();
    const persist = coalescedWrite(write, 300);
    persist.set('held');

    persist.flush();
    persist.flush();
    vi.advanceTimersByTime(300);

    expect(write.mock.calls).toEqual([['held']]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
