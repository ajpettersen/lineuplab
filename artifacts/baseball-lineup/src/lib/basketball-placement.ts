// Who stands at which of the five spots, by one rule: a player plays their
// home spot or the one next to it (a 2 can play the 1 or the 3, never the 4).
//
// A home spot is the 1–5 the coach gave the player (Bench Sheet), or where the
// coach put them in this game. A player without one is free within their
// position group's spots, as before there were home spots. Where the coach
// placed someone by hand (`pinned`), they stay there whatever the rule says:
// the rule is for the app's own choices, never the coach's.
//
// When five players can't all be in range, the fewest are put out of range,
// by the smallest distance, and `outOfRange` says who, so the app can tell
// the coach instead of breaking the rule silently.
//
// Pure functions, tested in test/basketball-placement.test.ts.
import type { CourtSpot, PositionGroup } from "./basketball-rotation.ts";

export const COURT_SPOTS: CourtSpot[] = [1, 2, 3, 4, 5];

/** How far from home the app may put a player by itself. */
export const MAX_STEPS_FROM_HOME = 1;

export interface PlacementPlayer {
  id: string;
  /** Home spot, or null when the player has none. */
  home: CourtSpot | null;
  /** Without a home spot: the spots of the player's position group. Empty or left out = any spot. */
  groupSpots?: CourtSpot[];
}

export interface PlacementInput {
  /** The players on court (up to five), in the order ties are settled: earlier stays nearer home, then takes the lower spot. */
  players: PlacementPlayer[];
  /** Where the coach put players by hand. They stay there. */
  pinned?: Record<string, CourtSpot> | null;
  /** Where players stand now. Players who stay on aren't moved unless that's the only way to keep everyone in range. */
  previous?: Record<string, CourtSpot> | null;
  /** The spots that can be filled (default all five). With fewer than five players the rest stay open. */
  spots?: CourtSpot[];
}

export interface OutOfRange {
  id: string;
  /** Null for a player without a home spot who had to leave their group's spots. */
  home: CourtSpot | null;
  spot: CourtSpot;
  /** Steps past the allowed range (a 2 at the 4 = 1). */
  stepsOver: number;
}

export interface Placement {
  /** Spot order, 1 first. A player there was no spot for comes last with `spot: null`. */
  spots: { spot: CourtSpot | null; id: string }[];
  /** Players the app had to put out of range (never the coach's own placements). Empty = the rule holds. */
  outOfRange: OutOfRange[];
}

/** "1"–"5" (as saved in a player's tags) or a number, as a spot; anything else is no home spot. */
export function asCourtSpot(value: unknown): CourtSpot | null {
  const n = typeof value === "string" && /^[1-5]$/.test(value) ? Number(value) : value;
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? n : null;
}

/** A player's home spot in a game: where the coach put them in this game, else their own. */
export function homeSpotOf(player: { id: string; position?: string | null }, gameHomes?: Record<string, CourtSpot> | null): CourtSpot | null {
  return asCourtSpot(gameHomes?.[player.id]) ?? asCourtSpot(player.position);
}

/** Steps past the allowed range for this player at this spot; 0 = in range. */
export function stepsOver(player: PlacementPlayer, spot: CourtSpot): number {
  if (player.home !== null) return Math.max(0, Math.abs(spot - player.home) - MAX_STEPS_FROM_HOME);
  const own = player.groupSpots ?? [];
  if (own.length === 0) return 0;
  return Math.min(...own.map((s) => Math.abs(spot - s)));
}

/** Can the app put this player at this spot by itself? */
export function inRange(player: PlacementPlayer, spot: CourtSpot): boolean {
  return stepsOver(player, spot) === 0;
}

/** Lower is better, compared left to right. */
type Score = number[];
const better = (a: Score, b: Score) => {
  const k = a.findIndex((x, i) => x !== b[i]);
  return k >= 0 && a[k] < b[k];
};

/**
 * Put the players on the spots. In order of what matters:
 *   1. the coach's own placements hold;
 *   2. as few players out of range as possible, 3. by as little as possible;
 *   4. players already on court keep their spot;
 *   5. everyone as close to home as possible;
 *   6. ties: earlier in `players` stays nearer home (two 2s: the first keeps the 2), then takes the lower spot.
 */
export function placeFive(input: PlacementInput): Placement {
  const spots = [...new Set(input.spots ?? COURT_SPOTS)].sort((a, b) => a - b);
  const seen = new Set<string>();
  const players = input.players.filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  const placing = players.slice(0, spots.length);
  const extra = players.slice(spots.length);

  // The coach's placements first; two players pinned to one spot: the first keeps it.
  const pinned = new Map<string, CourtSpot>();
  for (const p of placing) {
    const spot = asCourtSpot(input.pinned?.[p.id]);
    if (spot && spots.includes(spot) && ![...pinned.values()].includes(spot)) pinned.set(p.id, spot);
  }
  const free = spots.filter((s) => ![...pinned.values()].includes(s));
  const rest = placing.filter((p) => !pinned.has(p.id));

  const scoreOf = (chosen: CourtSpot[]): Score => {
    let out = 0;
    let over = 0;
    let moved = 0;
    let fromHome = 0;
    const order: number[] = [];
    const away: number[] = [];
    rest.forEach((p, i) => {
      const spot = chosen[i];
      const steps = stepsOver(p, spot);
      if (steps > 0) out += 1;
      over += steps;
      const was = asCourtSpot(input.previous?.[p.id]);
      if (was && was !== spot) moved += 1;
      if (p.home !== null) fromHome += Math.abs(spot - p.home);
      away.push(p.home === null ? 0 : Math.abs(spot - p.home));
      order.push(spot);
    });
    return [out, over, moved, fromHome, ...away, ...order];
  };

  let best: { chosen: CourtSpot[]; score: Score } | null = null;
  const tryAll = (chosen: CourtSpot[]) => {
    if (chosen.length === rest.length) {
      const score = scoreOf(chosen);
      if (!best || better(score, best.score)) best = { chosen, score };
      return;
    }
    for (const spot of free) if (!chosen.includes(spot)) tryAll([...chosen, spot]);
  };
  tryAll([]);
  const found = best as { chosen: CourtSpot[]; score: Score } | null;

  const at = new Map<CourtSpot, string>();
  for (const [id, spot] of pinned) at.set(spot, id);
  rest.forEach((p, i) => found && at.set(found.chosen[i], p.id));
  const outOfRange: OutOfRange[] = [];
  rest.forEach((p, i) => {
    const spot = found?.chosen[i];
    if (!spot) return;
    const over = stepsOver(p, spot);
    if (over > 0) outOfRange.push({ id: p.id, home: p.home, spot, stepsOver: over });
  });
  return {
    spots: [
      ...spots.filter((s) => at.has(s)).map((s) => ({ spot: s as CourtSpot | null, id: at.get(s)! })),
      ...extra.map((p) => ({ spot: null, id: p.id })),
    ],
    outOfRange: outOfRange.sort((a, b) => a.spot - b.spot),
  };
}

/** Can these players all be on court together within the rule? (The coach's placements always count as fine.) */
export function fitsTheRule(input: PlacementInput): boolean {
  return placeFive(input).outOfRange.length === 0;
}

/**
 * How many of these players are out of range at best, and by how much in all:
 * for choosing between fives (fewer, then less, is better).
 */
export function ruleCost(input: PlacementInput): { players: number; steps: number } {
  const out = placeFive(input).outOfRange;
  return { players: out.length, steps: out.reduce((n, x) => n + x.stepsOver, 0) };
}

/** One line for the coach about a player out of range: "Sam (a 2) plays the 4". */
export function outOfRangeNote(x: OutOfRange, nameOf: (id: string) => string = (id) => id): string {
  return x.home === null ? `${nameOf(x.id)} plays the ${x.spot}` : `${nameOf(x.id)} (a ${x.home}) plays the ${x.spot}`;
}

/**
 * First guess at home spots for players who have none, for the Bench Sheet's
 * picker: each group's players spread evenly over the group's spots in the
 * order given, so every spot has someone within a step. A tagged guard spot
 * ("1" or "2") or any saved spot is kept; with Guards / Front, Bigs share the
 * 5 and 4 and the others take the 3 first. Only a suggestion: nothing follows
 * it until the coach saves.
 */
export function suggestHomeSpots(
  players: { id: string; role: string; big?: boolean; position?: string | null }[],
  groups: PositionGroup[],
): Record<string, CourtSpot> {
  const homes: Record<string, CourtSpot> = {};
  for (const group of groups) {
    const own = players.filter((p) => p.role === group.key);
    const count = new Map<CourtSpot, number>(group.spots.map((s) => [s, 0]));
    const give = (id: string, spot: CourtSpot) => {
      homes[id] = spot;
      count.set(spot, (count.get(spot) ?? 0) + 1);
    };
    const waiting: typeof own = [];
    for (const p of own) {
      const saved = asCourtSpot(p.position);
      if (saved && group.spots.includes(saved)) give(p.id, saved);
      else waiting.push(p);
    }
    // The spot with the fewest so far; ties go to the first in `order`.
    const emptiest = (order: CourtSpot[]) => order.reduce((a, b) => ((count.get(b) ?? 0) < (count.get(a) ?? 0) ? b : a));
    const low = [...group.spots];
    const high = [...group.spots].reverse();
    const anyBig = own.some((p) => p.big);
    // Bigs fill from the top spot down, but leave the lowest to the others when there are others.
    const bigSpots = anyBig && own.some((p) => !p.big) && high.length > 1 ? high.slice(0, -1) : high;
    for (const p of waiting) give(p.id, p.big ? emptiest(bigSpots) : emptiest(low));
  }
  return homes;
}
