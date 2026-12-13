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
  /** The server answered the role request with 401: nobody is signed in any more. */
  signedOut?: boolean;
}

/**
 * Asking for the role got a 401: the sign-in has ended. "Checking your access…" would never end (Auditor 4:
 * a coach whose session ended before the role was known sat on it for good, the request answering 401 twice
 * a second and Try again doing nothing). It stops, the page stops asking, and the coach is sent to sign in.
 */
export const SIGNED_OUT_NOTE = "Your sign-in has ended. Sign in again to run this game.";

/** The status a failed request carried, if any (hooks/use-team-context attaches it). */
export function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

export function cantSaveHere(f: CantSaveFacts): boolean {
  return !f.loading && !f.canWrite && f.ownData;
}

/**
 * The server refused a save from the court display (lib/live-sync-engine.ts): what the coach is told. It is
 * not "offline", and it must not promise the change will sync.
 */
export function refusedNote(r: { why: "no-access" | "signed-out" | "other-team" | "left-team"; change: string; teamName?: string | null }): string {
  if (r.why === "signed-out") return "Your sign-in has ended, so this game isn't being saved. It is kept on this device: sign in again here to save it.";
  if (r.why === "left-team") return `Not saved: ${r.change}. You are no longer on this team.`;
  if (r.why === "other-team")
    return `Not saved: ${r.change}. Another team is open on your account. Switch back to ${r.teamName || "this game's team"} to save it; it is kept on this device.`;
  return `Not saved: ${r.change}. You no longer have edit access.`;
}

/**
 * The app doesn't know yet whether this coach can save: Start stays off (pressing it as a coach who turns out
 * to be read-only would run a game that is never saved). The team request gives up after a few tries, so the
 * page keeps asking for as long as this lasts, and says so; otherwise a head coach on a new device with a bad
 * connection at page open was left with a dead Start button and no words.
 */
export const CHECKING_NOTE = "Checking your access… Start is off until this device hears back.";
/** While the role is unknown: how often the page asks again. */
export const ROLE_ASK_MS = 4_000;
/** A team request that has been out this long is given up on and replaced. */
export const ROLE_ASK_STUCK_MS = 12_000;
/** The words wait this long, so an ordinary page open doesn't flash them. */
export const CHECKING_NOTE_AFTER_MS = 1_500;
/** While the "can't save" bar shows: how often the role is read again, so it clears by itself when access is given. */
export const CANT_SAVE_RECHECK_MS = 15_000;

export function accessUnknown(f: CantSaveFacts): boolean {
  return f.loading && !f.signedOut;
}

/** The role can't be known because the sign-in ended: say so instead of "checking". */
export function signedOutHere(f: CantSaveFacts): boolean {
  return f.loading && !!f.signedOut;
}

/** Ask the server for the role again when the page opens: the copy on the device says "can't save" and may be out of date. */
export function shouldAskAgain(f: CantSaveFacts & { fresh: boolean }): boolean {
  return cantSaveHere(f) && !f.fresh;
}
