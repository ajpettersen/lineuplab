/**
 * Which "made on" stamp a lineup save sends.
 *
 * A save must say which saved lineup its CONTENT was built from, so the server can refuse it when that lineup
 * has been replaced. The stamp therefore travels with the content (the lineup object's own updatedAt, or the
 * stamp a window took when it opened), and is never looked up again when the save goes out: a re-read in
 * between would hand old content a fresh stamp, and the server would store it over another device's change.
 *
 * One exception, for this device's own changes made one after another: a change made while an earlier save was
 * still on its way was built on content carrying an earlier stamp of the same run of saves. Every stamp in that
 * run came from this device's own save, each stored on the one before, so nothing of another device's lies in
 * between: such a change goes out on the run's latest stamp. A refusal ends the run.
 *
 * No browser here, so it can be tested.
 */
export function createStampBook() {
  /** Per game: the stamps of this device's unbroken run of stored saves (what the first was built on, and each answer), and the latest. */
  const runs = new Map<number, { stamps: (string | null)[]; latest: string }>();
  return {
    /** `builtOn`: the stamp the content was built from (null = "no lineup yet"). */
    toSend(gameId: number, builtOn: string | null): string | null {
      const run = runs.get(gameId);
      return run && run.stamps.includes(builtOn) ? run.latest : builtOn;
    },
    /** A save sent on `sentOn` was stored and came back with `got`. */
    storedWith(gameId: number, sentOn: string | null, got: string): void {
      const run = runs.get(gameId);
      if (run && run.latest === sentOn) runs.set(gameId, { stamps: [...run.stamps.slice(-40), got], latest: got });
      else runs.set(gameId, { stamps: [sentOn, got], latest: got });
    },
    /** The server refused a save: what is saved now is not this device's. */
    refused(gameId: number): void {
      runs.delete(gameId);
    },
  };
}
