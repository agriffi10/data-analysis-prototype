/**
 * Makes a gate that runs at most `max` tasks at once, the rest in the order they were asked for.
 *
 * A task starts the moment a place is free: at once if one is free when it is asked for, otherwise
 * as an earlier task settles. A task that rejects, or throws before returning a promise, frees its
 * place exactly as one that resolves does, and its rejection reaches its own caller and no other.
 * Nothing is cancellable: a task that is waiting when its caller loses interest still runs when its
 * turn comes.
 *
 * @param max - How many tasks may run at once; a positive integer.
 * @returns The gate: give it a task, get back the task's own outcome.
 * @throws RangeError when `max` is not a positive integer.
 *
 * @example
 * const reads = limitConcurrency(4);
 * const schemas = await Promise.all(databases.map((db) => reads(() => fetchSchema(db))));
 */
export function limitConcurrency(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  if (!Number.isInteger(max) || max < 1) throw new RangeError(`a limit must be a positive integer, not ${max}`);
  let running = 0;
  const waiting: (() => void)[] = [];

  const startNext = () => {
    while (running < max && waiting.length > 0) waiting.shift()?.();
  };

  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        running++;
        new Promise<T>((settle) => settle(task())).then(resolve, reject).finally(() => {
          running--;
          startNext();
        });
      });
      startNext();
    });
}
