import {describe, expect, it} from 'vitest';
import {limitConcurrency} from '../lib/limitConcurrency';
import {deferredReads} from './deferredReads';

describe('deferredReads', () => {
  /** A double whose finish hook the test runs itself, so a failing finish is the assertion, not the test's end. */
  function captured() {
    let finish: (() => Promise<void>) | undefined;
    const reads = deferredReads((hook) => {
      finish = hook;
    });
    return {
      reads,
      finish: () => {
        if (!finish) throw new Error('the double registered no finish hook');
        return finish();
      }
    };
  }

  it('finishes quietly once every read it started has settled', async () => {
    const {reads, finish} = captured();
    const read = reads.start<string>('alice');
    reads.resolve('alice', 'answered');

    await expect(read).resolves.toBe('answered');
    await expect(finish()).resolves.toBeUndefined();
  });

  it('fails a test that ends with reads in flight, naming them, and drains what a limiter held back', async () => {
    const {reads, finish} = captured();
    const gate = limitConcurrency(1);
    const outcomes = ['alice', 'team-01', 'team-02'].map((name) =>
      gate(() => reads.start(name)).catch((reason: unknown) => reason)
    );

    await expect(finish()).rejects.toThrow('the test ended with reads in flight: alice');
    // The two the limiter was holding back were started and rejected in later rounds, so the gate is free.
    expect(reads.started()).toEqual(['alice', 'team-01', 'team-02']);
    expect(reads.inFlight()).toEqual([]);
    expect(await Promise.all(outcomes)).toEqual([
      new Error('the test ended with the read "alice" in flight'),
      new Error('the test ended with the read "team-01" in flight'),
      new Error('the test ended with the read "team-02" in flight')
    ]);
  });
});
