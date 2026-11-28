import {beforeEach, describe, expect, it} from 'vitest';
import {deferredReads, type DeferredReads} from '../test/deferredReads';
import {limitConcurrency} from './limitConcurrency';

describe('limitConcurrency', () => {
  let reads: DeferredReads;

  beforeEach(() => {
    reads = deferredReads();
  });

  /** Lets every promise chain a settle woke run. */
  const settle = () => new Promise<void>((done) => setTimeout(done, 0));

  it('runs twelve tasks four at a time, in the order asked, and holds nothing once they settle', async () => {
    const gate = limitConcurrency(4);
    const names = Array.from({length: 12}, (_, i) => `task ${i + 1}`);

    const outcomes = names.map((name) => gate(() => reads.start<string>(name)));
    const atFirst = reads.inFlight();
    reads.resolve('task 3', 'three');
    await settle();
    const afterOne = reads.inFlight();
    while (reads.inFlight().length > 0) {
      for (const name of reads.inFlight()) reads.resolve(name, name);
      await settle();
    }
    const results = await Promise.all(outcomes);
    // Five more once all twelve have settled: a gate that leaked a place would start fewer than four.
    const more = ['task 13', 'task 14', 'task 15', 'task 16', 'task 17'];
    for (const name of more) void gate(() => reads.start(name));
    const atOnce = reads.inFlight();
    for (const name of more.slice(0, 4)) reads.resolve(name, name);
    await settle();
    reads.resolve('task 17', 'task 17');

    expect(atFirst).toEqual(['task 1', 'task 2', 'task 3', 'task 4']);
    expect(afterOne).toEqual(['task 1', 'task 2', 'task 4', 'task 5']);
    expect(reads.maxInFlight()).toBe(4);
    expect(reads.started()).toEqual([...names, ...more]);
    expect(results).toEqual(['task 1', 'task 2', 'three', ...names.slice(3)]);
    expect(atOnce).toEqual(['task 13', 'task 14', 'task 15', 'task 16']);
  });

  it('hands a rejection to its own caller and gives its place to the next waiting task', async () => {
    const gate = limitConcurrency(1);
    const refused = gate(() => reads.start('first'));
    const next = gate(() => reads.start<string>('second'));
    const outcome = refused.catch((reason: unknown) => reason);

    reads.reject('first', new Error('the first was refused'));
    await settle();
    const afterRejection = reads.inFlight();
    reads.resolve('second', 'answered');

    expect(await outcome).toEqual(new Error('the first was refused'));
    expect(afterRejection).toEqual(['second']);
    expect(await next).toBe('answered');
  });

  it('rejects the caller of a task that throws before returning a promise, and frees its place', async () => {
    const gate = limitConcurrency(1);
    const thrown = gate((): Promise<string> => {
      throw new Error('thrown before any promise');
    });
    const next = gate(() => reads.start<string>('after the throw'));
    const outcome = thrown.catch((reason: unknown) => reason);

    await settle();
    const afterThrow = reads.inFlight();
    reads.resolve('after the throw', 'answered');

    expect(await outcome).toEqual(new Error('thrown before any promise'));
    expect(afterThrow).toEqual(['after the throw']);
    expect(await next).toBe('answered');
  });
});
