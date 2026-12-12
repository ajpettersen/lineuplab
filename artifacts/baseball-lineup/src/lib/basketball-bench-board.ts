// The floor and the bench, as one board: the five on court in spot order, and
// each bench player with when they next come in, at which spot and for whom.
//
// It says exactly what the live court page shows and then does:
// - the floor is courtSpots: the floor saved in the game, so the same on the
//   open page, after a reload and on a second device;
// - "next" is the next-sub line's own answer (nextSub, nextSubPairs), also
//   right after a sub made early, when the shift just made has no changes;
// - a bench player's spot is where the game will draw them when their sub is
//   made (upcomingSubs' spots: the floor carried forward sub by sub), also
//   with fewer than five on court, where the spots have a gap.
// At any number of subs at a time (five included), with a coach's own plan,
// and before the game starts (then the floor is the starting five and "next"
// is the first sub).
//
// Pure functions, tested in test/basketball-bench-board.test.ts.
import { minutesBefore, shiftSlots, type CourtSpot } from "./basketball-rotation.ts";
import { bench, courtSpots, elapsedGameSec, nextSub, nextSubPairs, stintSec, upcomingSubs, type LiveState } from "./basketball-live.ts";

export interface FloorEntry {
  playerId: string;
  /** Null only when the court is short-handed and nobody has been placed. */
  spot: CourtSpot | null;
  /** Comes off at the next sub. */
  outInNextSub: boolean;
  /**
   * The coach gave this player a spot for this game (a move on court, or the
   * coach's own fives), and they're standing at it. See coachPlaced.
   */
  coachPlaced: boolean;
}

export interface BenchEntry {
  playerId: string;
  /** The shift they next come in at (the plan's shift number, 0 = the start); null = not again as planned. */
  nextInShift: number | null;
  /** The period of that sub, and what the clock reads then (seconds left in the period). A sub that's waiting: the clock now. */
  nextInPeriod: number | null;
  nextInClockSec: number | null;
  /** Game time from now until then, in seconds (0 when the sub is waiting). */
  waitSec: number | null;
  /** The spot they come in at: where the court page draws them once that sub is made. */
  spot: CourtSpot | null;
  /** Who they come in for, as the next-sub line pairs them; null when nobody (an open spot) or not coming in. */
  replacesPlayerId: string | null;
  /** They come in at the very next sub (the next-sub line names them). */
  inNextSub: boolean;
  /** It's the closing five (the flex) they come in for. */
  flex: boolean;
}

export interface BenchBoard {
  /** On court, spot order 1 to 5. */
  floor: FloorEntry[];
  /** Everyone else who's in the game: next in first, then whoever has sat longest; those not coming in again last. */
  bench: BenchEntry[];
}

/**
 * Did the coach put this player at this spot for this game? True when the
 * game holds a spot for them and it isn't simply the one the lineup started
 * with (`startHomes`: the saved lineup's own spots, for the coach's fives).
 * Without `startHomes`, any spot the game holds counts.
 */
export function coachPlaced(s: Pick<LiveState, "homes">, id: string, startHomes?: Record<string, CourtSpot> | null): boolean {
  const spot = s.homes?.[id];
  return spot != null && startHomes?.[id] !== spot;
}

export function benchBoard(s: LiveState, startHomes?: Record<string, CourtSpot> | null): BenchBoard {
  // Before tip-off the plan is read as if the game had just started.
  const view: LiveState = s.phase === "pregame" ? { ...s, phase: "live" } : s;
  const subs = s.phase === "final" ? [] : upcomingSubs(view);
  const slots = shiftSlots(s.settings);
  const now = elapsedGameSec(s);
  // "Next" is what the next-sub line says. (The first row of `subs` can be a shift already made early, with no changes.)
  const live = s.phase !== "final";
  const next = live ? nextSub(view) : { in: [], out: [] };
  const nextPairs = live ? nextSubPairs(view) : [];
  const comingIn = new Set(next.in);
  const goingOut = new Set(next.out);

  const floor: FloorEntry[] = courtSpots(s).map(({ id, spot }) => ({
    playerId: id,
    spot,
    outInNextSub: goingOut.has(id),
    coachPlaced: spot !== null && s.homes?.[id] === spot && coachPlaced(s, id, startHomes),
  }));

  const sitting = bench(s);
  const entries = sitting.map((id, order) => {
    // The first sub that brings them on: they're in its five and it names them coming in (or they weren't in the five before).
    let on = new Set(floor.map((x) => x.playerId));
    let found = -1;
    for (let k = 0; k < subs.length && found < 0; k++) {
      if (subs[k].five.includes(id) && (subs[k].pairs.some((p) => p.in === id) || !on.has(id))) found = k;
      if (subs[k].five.length) on = new Set(subs[k].five);
    }
    const sub = found >= 0 ? subs[found] : null;
    const slot = sub ? slots[sub.shift] : undefined;
    const at = sub && slot ? (minutesBefore(s.settings, slot.period) + slot.startMin) * 60 : null;
    const waiting = !!sub?.waiting;
    const waitSec = at === null ? null : waiting ? 0 : Math.max(0, at - now);
    const entry: BenchEntry = {
      playerId: id,
      nextInShift: sub ? sub.shift : null,
      nextInPeriod: slot ? slot.period : null,
      nextInClockSec: at === null || !slot ? null : waiting ? s.clockSec : minutesBefore(s.settings, slot.period + 1) * 60 - Math.max(at, now),
      waitSec,
      spot: sub?.spots.find((x) => x.id === id)?.spot ?? null,
      replacesPlayerId: (comingIn.has(id) ? nextPairs : sub?.pairs ?? []).find((p) => p.in === id)?.out ?? null,
      inNextSub: comingIn.has(id),
      flex: !!sub?.flex,
    };
    return { entry, found: comingIn.has(id) ? -1 : found < 0 ? Infinity : found, sat: stintSec(s, id), order };
  });
  entries.sort((a, b) => a.found - b.found || b.sat - a.sat || a.order - b.order);
  return { floor, bench: entries.map((x) => x.entry) };
}
