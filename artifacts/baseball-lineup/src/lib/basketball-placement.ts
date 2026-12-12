// Who stands at which of the five spots, by one rule: a player plays their
// home spot or the one next to it (a 2 can play the 1 or the 3, never the 4).
//
// A home spot is the 1–5 the coach gave the player (Bench Sheet), or where the
// coach put them in this game. A player without one is free within their
// position group's spots, as before there were home spots. Where the coach
// placed someone by hand (`pinned`), they stay there whatever the rule says:
// the rule is for the app's own choices, never the coach's.
//
// When five players can't all be in range, nobody is put further out than
// they must be (the worst case first), then as few players as possible, then
// the least distance in all; `outOfRange` says who, so the app can tell the
// coach instead of breaking the rule silently.
//
// Pure functions, tested in test/basketball-placement.test.ts.
import type { CourtSpot, PositionGroup } from "./basketball-rotation.ts";

export const COURT_SPOTS: CourtSpot[] = [1, 2, 3, 4, 5];

/** How far from home the app may put a player by itself. */
export const MAX_STEPS_FROM_HOME = 1;

/**
 * When not everyone can be in range, what to keep small first:
 *   "worst" = the furthest any one player is past their range,
 *   "count" = how many players are out of range,
 *   "total" = the steps out of range added up.
 * To weigh the count before the worst case again, swap the first two.
 */
export const OUT_OF_RANGE_ORDER: readonly ("worst" | "count" | "total")[] = ["worst", "count", "total"];

export interface PlacementPlayer {
  id: string;
  /** Home spot, or null when the player has none. Anything that isn't 1–5 counts as none. */
  home: CourtSpot | null;
  /** Without a home spot: the spots of the player's position group. Empty or left out = any spot. */
  groupSpots?: CourtSpot[];
}

export interface PlacementInput {
  /** The players on court (up to five), in the order ties are settled: earlier stays nearer home, then takes the lower spot. */
  players: PlacementPlayer[];
  /** Where the coach put players by hand. They stay there, and with more players than spots they are placed first. */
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

/**
 * Does anyone here have a home spot of their own (saved with the player)?
 * Without one the home-spot rule is off everywhere: where the coach puts
 * players in a game (starter spots, the fives, a move on court) works exactly
 * as it did before there were home spots.
 */
export function anyOwnHome(players: readonly { position?: string | null }[]): boolean {
  return players.some((p) => asCourtSpot(p.position) !== null);
}

/**
 * The coach's placements that are exact in this drawing. A spot the coach
 * gave a player (`coach`: starter spots, the fives, a move on court) is not a
 * home with a step of slack: while the player stays on court at it, they keep
 * it, whoever else comes on. With nothing drawn before (`previous` null: the
 * first drawing, or a device that has just opened the game), every coach spot
 * holds, the first player listed winning a spot two were given.
 */
export function coachPins(
  ids: readonly string[],
  coach: Readonly<Record<string, CourtSpot>> | null | undefined,
  previous: Readonly<Record<string, CourtSpot>> | null | undefined,
): Record<string, CourtSpot> {
  const pins: Record<string, CourtSpot> = {};
  if (!coach) return pins;
  const taken = new Set<CourtSpot>();
  for (const id of ids) {
    const spot = asCourtSpot(coach[id]);
    if (spot === null || taken.has(spot)) continue;
    if (previous ? previous[id] !== spot : false) continue;
    pins[id] = spot;
    taken.add(spot);
  }
  return pins;
}

/** Steps past the allowed range for this player at this spot; 0 = in range. */
export function stepsOver(player: PlacementPlayer, spot: CourtSpot): number {
  const home = asCourtSpot(player.home);
  if (home !== null) return Math.max(0, Math.abs(spot - home) - MAX_STEPS_FROM_HOME);
  const own = (player.groupSpots ?? []).filter((s) => asCourtSpot(s) !== null);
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
 *   2. out of range as little as possible, in OUT_OF_RANGE_ORDER: nobody
 *      further out than they must be, then the fewest players, then the least in all;
 *   3. players already on court keep their spot;
 *   4. everyone as close to home as possible;
 *   5. ties: earlier in `players` stays nearer home (two 2s: the first keeps
 *      the 2), then takes the lower spot.
 * More players than spots: the coach-placed ones are placed first, then the
 * others in order; whoever is left over comes back with `spot: null`.
 */
export function placeFive(input: PlacementInput): Placement {
  const spots = [...new Set(input.spots ?? COURT_SPOTS)].sort((a, b) => a - b);
  const seen = new Set<string>();
  // A home that isn't 1–5 (undefined, 0, 6, NaN from older data) is no home, here and nowhere else.
  const players = input.players
    .filter((p) => !seen.has(p.id) && !!seen.add(p.id))
    .map((p) => ({ ...p, home: asCourtSpot(p.home) }));

  // The coach's placements first; two players pinned to one spot: the first keeps it.
  const pinned = new Map<string, CourtSpot>();
  for (const p of players) {
    const spot = asCourtSpot(input.pinned?.[p.id]);
    if (spot && spots.includes(spot) && ![...pinned.values()].includes(spot)) pinned.set(p.id, spot);
  }
  const placing = [...players.filter((p) => pinned.has(p.id)), ...players.filter((p) => !pinned.has(p.id))].slice(0, spots.length);
  const extra = players.filter((p) => !placing.includes(p));
  const free = spots.filter((s) => ![...pinned.values()].includes(s));
  const rest = placing.filter((p) => !pinned.has(p.id));

  const scoreOf = (chosen: CourtSpot[]): Score => {
    const out = { worst: 0, count: 0, total: 0 };
    let moved = 0;
    let fromHome = 0;
    const away: number[] = [];
    const order: number[] = [];
    rest.forEach((p, i) => {
      const spot = chosen[i];
      const steps = stepsOver(p, spot);
      if (steps > 0) out.count += 1;
      out.total += steps;
      out.worst = Math.max(out.worst, steps);
      const was = asCourtSpot(input.previous?.[p.id]);
      if (was && was !== spot) moved += 1;
      const far = p.home === null ? 0 : Math.abs(spot - p.home);
      fromHome += far;
      away.push(far);
      order.push(spot);
    });
    return [...OUT_OF_RANGE_ORDER.map((k) => out[k]), moved, fromHome, ...away, ...order];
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
 * How far these players are from all being in range, at best: the furthest
 * any one of them is out, how many are out, and the steps in all. For
 * choosing between fives: compare with ruleCostNumber.
 */
export function ruleCost(input: PlacementInput): { worst: number; players: number; steps: number } {
  const out = placeFive(input).outOfRange;
  return { worst: Math.max(0, ...out.map((x) => x.stepsOver)), players: out.length, steps: out.reduce((n, x) => n + x.stepsOver, 0) };
}

/** A rule cost as one number, lower is better, in OUT_OF_RANGE_ORDER (0 = everyone in range). */
export function ruleCostNumber(cost: { worst: number; players: number; steps: number }): number {
  const part = { worst: cost.worst, count: cost.players, total: cost.steps };
  return OUT_OF_RANGE_ORDER.reduce((n, k) => n * 100 + part[k], 0);
}

/** One line for the coach about a player out of range: "Sam (a 2) plays the 4". */
export function outOfRangeNote(x: OutOfRange, nameOf: (id: string) => string = (id) => id): string {
  return x.home === null ? `${nameOf(x.id)} plays the ${x.spot}` : `${nameOf(x.id)} (a ${x.home}) plays the ${x.spot}`;
}

/**
 * The out-of-range players worth telling the coach about, by their OWN home
 * spot: a player is only ever called "a 3" when 3 is saved with them, never
 * because the coach stood them at the 3 in this game. Someone out of range of
 * a game spot but within a step of their own home (or with none) isn't listed.
 */
export function ownOutOfRange(list: readonly OutOfRange[], ownHomeOf: (id: string) => CourtSpot | null): OutOfRange[] {
  return list.flatMap((x) => {
    const home = ownHomeOf(x.id);
    const stepsOver = home === null ? 0 : Math.max(0, Math.abs(x.spot - home) - MAX_STEPS_FROM_HOME);
    return home !== null && stepsOver > 0 ? [{ ...x, home, stepsOver }] : [];
  });
}

/** Can every way of filling this group's spots from these home spots be arranged within the rule? */
export function everyGroupFits(homes: CourtSpot[], spots: CourtSpot[]): boolean {
  const sorted = [...homes].sort((a, b) => a - b);
  const size = Math.min(spots.length, sorted.length);
  const pick = (from: number, chosen: CourtSpot[]): boolean => {
    if (chosen.length === size) {
      return placeFive({ players: chosen.map((home, k) => ({ id: String(k), home })), spots }).outOfRange.length === 0;
    }
    for (let i = from; i < sorted.length; i++) {
      // The same home again right after skipping it gives the same set.
      if (i > from && sorted[i] === sorted[i - 1]) continue;
      if (!pick(i + 1, [...chosen, sorted[i]])) return false;
    }
    return true;
  };
  return pick(0, []);
}

/**
 * How many players of a group to home at each of its spots: as even as it can
 * be while any set of them that fills the group's spots can still be arranged
 * within a step of home. Three spots (the 3–5, say): never more than two at
 * either end, the rest in the middle, because three 3s together leave nobody
 * for the 5. It can't always be promised: a group of four spots with seven or
 * more players, or one group of all five spots, has no such spread, and then
 * it's simply an even one (the app says so when a five doesn't fit).
 */
export function homeSpotCounts(players: number, spots: CourtSpot[]): number[] {
  const m = spots.length;
  const even = Array.from({ length: m }, (_, i) => Math.floor(players / m) + (i < players % m ? 1 : 0));
  if (m <= 2 || m >= 5 || players <= m) return even;
  const center = (m - 1) / 2;
  let best: { counts: number[]; score: number[] } | null = null;
  const tryAll = (counts: number[], left: number) => {
    if (counts.length === m - 1) {
      const all = [...counts, left];
      const homes = all.flatMap((n, i) => Array<CourtSpot>(n).fill(spots[i]));
      if (!everyGroupFits(homes, spots)) return;
      // Most even first; then extras toward the middle, which can play either way; then the lower spot.
      const score = [Math.max(...all) - Math.min(...all), all.reduce((n, c, i) => n + c * Math.abs(i - center), 0), ...all.map((c) => -c)];
      const k = best ? score.findIndex((x, i) => x !== best!.score[i]) : 0;
      if (!best || (k >= 0 && score[k] < best.score[k])) best = { counts: all, score };
      return;
    }
    for (let n = 0; n <= left; n++) tryAll([...counts, n], left - n);
  };
  tryAll([], players);
  return (best as { counts: number[] } | null)?.counts ?? even;
}

/**
 * First guess at home spots for players who have none, for the Bench Sheet's
 * picker. Each group's players are spread over the group's spots in the order
 * given (so the first players of a group, its likely starters, get one spot
 * each), by homeSpotCounts: any set of them that fills the group's spots can
 * be arranged within a step of home. A saved spot inside the group is kept.
 * Bigs take the higher spots and leave the lowest to the others when there
 * are others. Only a suggestion: nothing follows it until the coach saves.
 */
export function suggestHomeSpots(
  players: { id: string; role: string; big?: boolean; position?: string | null }[],
  groups: PositionGroup[],
): Record<string, CourtSpot> {
  const homes: Record<string, CourtSpot> = {};
  for (const group of groups) {
    const own = players.filter((p) => p.role === group.key);
    const room = new Map<CourtSpot, number>(homeSpotCounts(own.length, group.spots).map((n, i) => [group.spots[i], n]));
    const give = (id: string, spot: CourtSpot) => {
      homes[id] = spot;
      room.set(spot, (room.get(spot) ?? 0) - 1);
    };
    const waiting: typeof own = [];
    for (const p of own) {
      const saved = asCourtSpot(p.position);
      if (saved && group.spots.includes(saved)) give(p.id, saved);
      else waiting.push(p);
    }
    // Round the spots in turn, taking the next one that still has room.
    const turn = (order: CourtSpot[]) => {
      let at = 0;
      return (id: string) => {
        for (let n = 0; n < order.length; n++) {
          const spot = order[(at + n) % order.length];
          if ((room.get(spot) ?? 0) > 0) {
            at = (at + n + 1) % order.length;
            return give(id, spot);
          }
        }
        return false;
      };
    };
    const low = [...group.spots];
    const high = [...group.spots].reverse();
    const mixed = own.some((p) => p.big) && own.some((p) => !p.big) && high.length > 1;
    const forBigs = turn(mixed ? high.slice(0, -1) : high);
    const forOthers = turn(low);
    const anywhere = turn(low);
    // Bigs first, so the higher spots are theirs before the others spread out.
    for (const p of [...waiting.filter((x) => x.big), ...waiting.filter((x) => !x.big)]) {
      const placed = p.big ? forBigs(p.id) : forOthers(p.id);
      // The saved spots took the room this player's turn would have used: wherever room is left, else the first spot.
      if (placed === false && anywhere(p.id) === false) give(p.id, p.big ? high[0] : low[0]);
    }
  }
  return homes;
}
