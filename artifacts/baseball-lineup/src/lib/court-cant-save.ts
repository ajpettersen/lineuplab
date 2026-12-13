/**
 * The court display for a coach who can't save there (read-only, or uploads only).
 *
 * Their taps used to run a whole game on their own screen that was never sent anywhere, with nothing saying
 * so. Now the page says so in a bar all game long, and nothing they press changes the game: they follow the
 * game another coach's device runs.
 *
 * This decides only WHETHER the app knows the coach can't save. It must not guess: while the role is still
 * loading, or the team data on the device isn't known to be this coach's own, a coach who can save would see
 * the bar flash and have a tap refused. The role kept on the device from last time does count when it is this
 * coach's own (it is all there is with no connection, and waiting for the server would leave Start open for a
 * read-only coach meanwhile); the page asks the server again when it opens, so a coach raised since then sees
 * the bar only until that answer arrives. No browser here, so it can be tested (test/court-cant-save.test.ts).
 */
export const CANT_SAVE_NOTE = "You can watch this game but not save it. Ask the head coach for edit access.";

export interface CantSaveFacts {
  /** The coach's role allows saving the game (partial or full). */
  canWrite: boolean;
  /** The team data (where the role comes from) is still loading, or there is none. */
  loading: boolean;
  /** The team data is this coach's own (not the last coach's on this device, not from before the app noted whose it is). */
  ownData: boolean;
}

export function cantSaveHere(f: CantSaveFacts): boolean {
  return !f.loading && !f.canWrite && f.ownData;
}

/**
 * The server refused a save from the court display (lib/live-sync-engine.ts): what the coach is told. It is
 * not "offline", and it must not promise the change will sync.
 */
export function refusedNote(r: { why: "no-access" | "signed-out"; change: string }): string {
  return r.why === "signed-out"
    ? "Your sign-in has ended, so this game isn't being saved. It is kept on this device: sign in again here to save it."
    : `Not saved: ${r.change}. You no longer have edit access.`;
}

/** Ask the server for the role again when the page opens: the copy on the device says "can't save" and may be out of date. */
export function shouldAskAgain(f: CantSaveFacts & { fresh: boolean }): boolean {
  return cantSaveHere(f) && !f.fresh;
}
