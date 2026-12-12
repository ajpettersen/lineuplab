/**
 * What the court page draws at the five spots.
 *
 * The rule: the page draws what `courtSpots` answers for the game as it stands now, every time it draws.
 * The page used to keep its last drawing until "who is on court" or "the coach's moved spots" changed. A
 * device opening the page late first draws the lineup from before tip-off; when the game then arrives with
 * the same five in the same order but standing at other spots (a trade earlier in the game, carried in the
 * saved floor), neither of those had changed, and the page kept the wrong drawing.
 *
 * The court page must take its spots from here and nowhere else (test/basketball-court-drawing.test.ts
 * checks that), so the page and the library cannot come apart again.
 */
import { courtSpots, type LiveState } from "./basketball-live.ts";
import type { CourtSpot } from "./basketball-rotation.ts";

export type DrawnSpot = { spot: CourtSpot | null; id: string };

/** Spot by player, for `courtSpots`' "keep them where they were" (games saved before the floor was). */
export function spotsById(drawn: DrawnSpot[]): Map<string, CourtSpot> {
  return new Map(drawn.filter((x) => x.spot !== null).map((x) => [x.id, x.spot as CourtSpot]));
}

/**
 * The drawing for this state. `previous` is where the page last had each player; `last` is the list it last
 * drew. Returns `last` itself when nothing changed, so the page doesn't redraw twice a second for nothing.
 */
export function drawnSpots(view: LiveState, previous: Map<string, CourtSpot> | null, last: DrawnSpot[] | null): DrawnSpot[] {
  const next = courtSpots(view, previous);
  const same = !!last && last.length === next.length && last.every((x, i) => x.id === next[i].id && x.spot === next[i].spot);
  return same ? last : next;
}
