/**
 * Does the game kept on this device hold play that another game doesn't?
 *
 * The court display takes the server's game over its own copy all the time: that is how a second coach's
 * device follows the game. It must not do that to a game that exists only here (run by a coach who couldn't
 * save, or never sent): that game would be gone from the only place it was.
 *
 * lib/live-sync-engine.ts asks this only about a copy it doesn't know to match the server. "More" means more
 * playing time, a later period, or baskets the other game doesn't have. No browser here, so it can be tested
 * (test/basketball-unsent.test.ts).
 */
import { settle, type LiveState } from "./basketball-live.ts";
import { periodName, periodsOf } from "./basketball-rotation.ts";

/** Total seconds of playing time across the players. */
const played = (s: LiveState) => Object.values(s.playedSec ?? {}).reduce((sum, sec) => sum + (Number(sec) || 0), 0);

/** How far along the game is: before tip-off, each period and the break after it, the end. */
function stage(s: LiveState): number {
  if (s.phase === "pregame") return -1;
  if (s.phase === "final") return Number.MAX_SAFE_INTEGER;
  return s.half * 2 + (s.phase === "halftime" ? 1 : 0);
}

const basketKey = (e: { team: string; pts: number; half: number; at: number }) => `${e.team}|${e.pts}|${e.half}|${e.at}`;

/** Two devices' clocks differ a little, and a running clock is counted up to "now" on each: 12 seconds of game clock. */
const SLACK_SEC = 60;

export function holdsMore(mine: LiveState, theirs: LiveState, now: number): boolean {
  if (mine.phase === "pregame") return false;
  if (theirs.phase === "pregame") return true;
  const a = settle(mine, now);
  const b = settle(theirs, now);
  if (stage(a) > stage(b)) return true;
  if (played(a) > played(b) + SLACK_SEC) return true;
  const have = new Map<string, number>();
  for (const e of b.scoreLog ?? []) have.set(basketKey(e), (have.get(basketKey(e)) ?? 0) + 1);
  for (const e of a.scoreLog ?? []) {
    const left = have.get(basketKey(e)) ?? 0;
    if (left === 0) return true;
    have.set(basketKey(e), left - 1);
  }
  return false;
}

/** "FINAL 20–22", "HALFTIME 10–8", "2ND HALF 14–12": enough for a coach to know which game it is. */
export function gameLabel(s: LiveState, now: number): string {
  const v = settle(s, now);
  const when = v.phase === "final" ? "FINAL" : v.phase === "halftime" ? "HALFTIME" : v.phase === "pregame" ? "NOT STARTED" : periodName(v.half, periodsOf(v.settings)).toUpperCase();
  return `${when} ${v.score?.us ?? 0}–${v.score?.them ?? 0}`;
}

/** What the other devices are told when a coach keeps their own device's game over the shared one. */
export function takenOverNote(name: string, label: string): string {
  return `${name}'s device replaced this game with its own: ${label}.`;
}
