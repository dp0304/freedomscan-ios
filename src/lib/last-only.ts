/**
 * One look at a time, and of those that wait only the last: typing is faster than the search in a large library.
 * Null for a look that a later one replaced.
 */
export function lastOnly(): <T>(look: () => Promise<T>) => Promise<T | null> {
  let turn = 0;
  let running: Promise<unknown> = Promise.resolve();
  return async (look) => {
    const mine = ++turn;
    await running;
    if (mine !== turn) return null;
    const result = look();
    running = result.catch(() => undefined);
    return result;
  };
}
