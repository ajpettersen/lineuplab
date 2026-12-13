/**
 * Saves of one thing (a game's lineup) go out one at a time, in the order they were made.
 *
 * When one is refused because the thing changed elsewhere, the saves already waiting behind it are dropped
 * without being sent: they were made on what the coach saw before the refusal, and the coach has just been
 * told the change wasn't saved. A save made after the refusal goes out as usual.
 *
 * No browser or react-query here, so it can be tested.
 */
export function createSaveLine() {
  const tail = new Map<number, Promise<unknown>>();
  const refusals = new Map<number, number>();
  /**
   * `send` does the save. `refused(err)`: the save was refused because of a change elsewhere.
   * `dropped()`: the error for a save dropped behind a refusal.
   */
  return function inLine<T>(id: number, send: () => Promise<T>, refused: (err: unknown) => boolean, dropped: () => Error): Promise<T> {
    const seen = refusals.get(id) ?? 0;
    const run = async (): Promise<T> => {
      if ((refusals.get(id) ?? 0) !== seen) throw dropped();
      try {
        return await send();
      } catch (err) {
        if (refused(err)) refusals.set(id, (refusals.get(id) ?? 0) + 1);
        throw err;
      }
    };
    const next = (tail.get(id) ?? Promise.resolve()).then(run, run);
    const settled = next.catch(() => undefined);
    tail.set(id, settled);
    void settled.then(() => {
      if (tail.get(id) === settled) tail.delete(id);
    });
    return next;
  };
}
