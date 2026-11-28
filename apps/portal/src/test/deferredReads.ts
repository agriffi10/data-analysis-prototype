import {onTestFinished} from 'vitest';

/** One read the double started: what it was for, and the two ways the test can settle it. */
type StartedRead = {
  label: string;
  settled: boolean;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

/** How a test's finish hook is registered; `onTestFinished` unless a test of this file passes its own. */
type FinishRegistrar = (finish: () => Promise<void>) => void;

export type DeferredReads = {
  /**
   * Starts a read that stays in flight until the test settles it. Give it to a mocked service as
   * its implementation.
   *
   * @param label - What the read is for, as the test will name it when settling.
   * @returns The promise the service's caller waits on.
   */
  start: <T>(label: string) => Promise<T>;
  /** Resolves the oldest unsettled read with this label. Throws when no such read is in flight. */
  resolve: (label: string, value: unknown) => void;
  /** Rejects the oldest unsettled read with this label. Throws when no such read is in flight. */
  reject: (label: string, reason: unknown) => void;
  /** The labels of the reads in flight, in the order they started. */
  inFlight: () => string[];
  /** Every label started so far, settled or not, in the order they started. */
  started: () => string[];
  /** The most reads that have ever been in flight at one moment. */
  maxInFlight: () => number;
};

/** The real `setTimeout`, captured before any test can install a fake clock. */
const realSetTimeout = globalThis.setTimeout;

/** A macrotask on the real clock, so every promise chain a settle woke has run. */
const realMacrotask = () => new Promise<void>((done) => realSetTimeout(done, 0));

/**
 * A test double for reads whose overlap is the subject: every read is a promise the test settles
 * by hand, and the double counts how many were in flight at once.
 *
 * How many reads overlap is a property of an execution, so it is asserted on `maxInFlight()`,
 * never read off the code. One double can stand behind several mocked services, which then share
 * the one count.
 *
 * A limiter at module scope outlives the test that filled it. So a test that ends with a read
 * still in flight fails, naming the reads it left, and the leftovers are rejected, round after
 * round, until nothing a limiter was holding back starts another: the next test begins with every
 * place free.
 *
 * @param register - How the finish hook is registered. Only a test of this double passes one.
 * @returns The double.
 *
 * @example
 * const reads = deferredReads();
 * mockGetIndex.mockImplementation((_bucket, space) => reads.start(space));
 * renderPage();
 * await act(() => vi.advanceTimersByTimeAsync(0)); // never `waitFor`: each poll moves a fake clock
 * expect(reads.inFlight()).toHaveLength(4);
 * reads.resolve('alice', ok([]));
 */
export function deferredReads(register: FinishRegistrar = onTestFinished): DeferredReads {
  const reads: StartedRead[] = [];
  let max = 0;

  const unsettled = () => reads.filter((read) => !read.settled);

  const oldest = (label: string): StartedRead => {
    const read = reads.find((candidate) => !candidate.settled && candidate.label === label);
    if (!read) {
      const flying = unsettled().map((candidate) => candidate.label);
      throw new Error(`no read "${label}" is in flight; in flight: ${flying.join(', ') || 'none'}`);
    }
    return read;
  };

  register(async () => {
    await realMacrotask();
    const left = unsettled().map((read) => read.label);
    while (unsettled().length > 0) {
      for (const read of unsettled()) read.reject(new Error(`the test ended with the read "${read.label}" in flight`));
      await realMacrotask();
    }
    if (left.length > 0) throw new Error(`the test ended with reads in flight: ${left.join(', ')}`);
  });

  return {
    start<T>(label: string): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const read: StartedRead = {
          label,
          settled: false,
          resolve: (value) => {
            read.settled = true;
            resolve(value as T);
          },
          reject: (reason) => {
            read.settled = true;
            reject(reason);
          }
        };
        reads.push(read);
        max = Math.max(max, unsettled().length);
      });
    },
    resolve: (label, value) => oldest(label).resolve(value),
    reject: (label, reason) => oldest(label).reject(reason),
    inFlight: () => unsettled().map((read) => read.label),
    started: () => reads.map((read) => read.label),
    maxInFlight: () => max
  };
}
