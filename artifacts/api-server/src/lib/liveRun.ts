/**
 * Which game a shared live game IS (court display, second-coach mode).
 *
 * Reset on the court display deletes the live game, and the next Start makes a new one whose version numbers
 * begin again at 1. A device still holding the old game could not tell the two apart: it never took the new
 * game (its own version number was higher or equal), and its next save went in over it.
 *
 * So every live game carries a run id, made by the server when the game is first saved and kept until it is
 * deleted. It lives inside the stored state under RUN_KEY (no new column), is never taken from a device, and
 * is handed out beside the state, not in it. A device says which run its copy follows; a save that follows a
 * run that is gone or replaced is refused.
 */
export const RUN_KEY = "_run";

export function runOf(state: unknown): string | null {
  const run = (state as Record<string, unknown> | null | undefined)?.[RUN_KEY];
  return typeof run === "string" && run ? run : null;
}

/** The state as devices see it: without the run id. */
export function withoutRun<T extends Record<string, unknown>>(state: T): T {
  if (!(RUN_KEY in state)) return state;
  const { [RUN_KEY]: _run, ...rest } = state;
  return rest as T;
}

/**
 * Is this save built on a game that no longer exists? `claimed` is the run the device says its copy follows
 * (absent from a device that never saw the server's game, or runs an older copy of the app: those are let
 * through, as before). `stored` is the run of the game the server has now (null: none, or one from before
 * run ids).
 */
export function builtOnGoneGame(o: { exists: boolean; stored: string | null; claimed: string | null | undefined }): boolean {
  if (!o.claimed) return false;
  if (!o.exists) return true;
  return o.stored !== null && o.stored !== o.claimed;
}

/**
 * A game that hasn't started never replaces one that has, when it comes from a device that never saw the
 * server's game (no version, no run): a screen still showing "Start game" (a tab that was in the background,
 * a page opened before the other device pressed Start) where someone taps before it has caught up.
 *
 * A device that DID follow the game may send it back to before the start (the "new lineup" offer after a
 * start with no play): it names the version and the run, so it is let through. So is a finished or running
 * game that exists only on a device (it is not "pregame").
 */
export function notStartedOverStarted(o: { baseVersion: number | null; claimed: string | null | undefined; incomingPhase: unknown; storedPhase: unknown }): boolean {
  if (o.baseVersion !== null || o.claimed) return false;
  if (o.incomingPhase !== "pregame") return false;
  return typeof o.storedPhase === "string" && o.storedPhase !== "pregame";
}

/**
 * A save with no version (the device never read the server's game, or hasn't yet since the page opened)
 * over a game under way is refused, and the device is handed that game.
 * - Two devices pressing Start at the same moment both send one; the one that lands second takes the first
 *   one's game (its own holds nothing more) instead of replacing it with a new run, which made the first
 *   device drop its game as "reset elsewhere". A device whose game has play the server's doesn't is asked.
 * - A device reopening a stale copy of THIS game (it names the run, but has no version yet) must not put that
 *   copy over the game as it is now (Auditor 3: a follower's old copy, run on to 0:00, went in as FINAL over
 *   a paused game). A save naming a run that is gone is refused earlier, as a reset (builtOnGoneGame).
 * A game still at "Start game" is not under way.
 */
export function firstSaveOverGame(o: { baseVersion: number | null; exists: boolean; storedPhase: unknown }): boolean {
  if (o.baseVersion !== null || !o.exists) return false;
  return typeof o.storedPhase === "string" && o.storedPhase !== "pregame";
}
