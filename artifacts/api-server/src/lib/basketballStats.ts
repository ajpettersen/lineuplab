/**
 * Whether to accept a save of a game's starters and playing time.
 *
 * The court display saves as it goes, and re-sends what it couldn't when the
 * gym's connection comes back, which can be after the final score was logged
 * or after another device saved more. The checks keep a stray run (an old
 * game's court display reopened and its clock started from zero) or an
 * out-of-date device from wiping real numbers.
 */

const HOUR = 60 * 60 * 1000;
/** A late save must have been recorded this close to the game. */
const NEAR_GAME_MS = 24 * HOUR;
/** Putting time back on the clock can lower a player's total a little. */
const SLACK_SEC = 120;
/** Older than this counts as re-sent, not live. */
const LATE_SEC = 60;

type Played = Record<string, number>;

/** Total seconds in a playedSec map. */
export const totalSec = (played: Played | null | undefined) =>
  Object.values(played ?? {}).reduce((sum, sec) => sum + (Number(sec) || 0), 0);

export function keepStoredStats(opts: {
  completed: boolean;
  gameDate: Date;
  stored: { starterIds: number[]; playedSec: Played; updatedAt: Date } | null;
  incoming: { starterIds: number[]; playedSec: Played };
  /** Seconds since these totals were recorded; null from older clients. */
  ageSec: number | null;
  now: Date;
}): "final" | "larger" | "newer" | null {
  const { completed, gameDate, stored, incoming, ageSec, now } = opts;
  const storedTotal = totalSec(stored?.playedSec);
  const total = totalSec(incoming.playedSec);
  const recordedAt = now.getTime() - (ageSec ?? 0) * 1000;

  if (completed) {
    if (ageSec === null || total === 0) return "final";
    if (Math.abs(recordedAt - gameDate.getTime()) > NEAR_GAME_MS) return "final";
    if (!stored || storedTotal === 0) return null;
    // Only the rest of the same run: same starters, and nobody's minutes drop.
    const sameStarters =
      stored.starterIds.length === incoming.starterIds.length && stored.starterIds.every((id) => incoming.starterIds.includes(id));
    const continues = Object.entries(stored.playedSec).every(([id, sec]) => (incoming.playedSec[id] ?? 0) >= sec - SLACK_SEC);
    if (!sameStarters || !continues) return "final";
  }
  if (!stored) return null;
  if (total < storedTotal / 2) return "larger"; // a new run starting over
  // Re-sent totals from before what another device has saved since.
  if ((ageSec ?? 0) > LATE_SEC && total < storedTotal && recordedAt < stored.updatedAt.getTime()) return "newer";
  return null;
}
