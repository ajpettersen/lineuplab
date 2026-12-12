// Upper half / lower half (Settings, coaches only): the coach marks the upper
// half of the roster, everyone else is the lower half. From that: the best
// five available right now, and stretches with nobody from the upper half on.
//
// Pure functions, tested in test/basketball-fairness.test.ts.

import { pairingProblems, type PairingRules } from "./basketball-pairing.ts";
import { groupsFor, withLayoutRoles, type BasketballPlayer, type BasketballSettings, type CourtSpot } from "./basketball-rotation.ts";
import { anyOwnHome, homeSpotOf, ruleCost, ruleCostNumber } from "./basketball-placement.ts";

export interface BestFive {
  ids: string[];
  /** How many of them are from the upper half. */
  upper: number;
  /** Every position group has its usual number (2 guards and 3 front, say). */
  balanced: boolean;
}

/**
 * The strongest five from `ids`: as many of the upper half as possible, then
 * the one that fits the position groups best, then the one with the fewest
 * players more than a step from their home spot, then whoever is owed the
 * most time (`owedSec`). A five that breaks a pairing rule is only used when every
 * five does. Null when the coach hasn't marked an upper half.
 */
export function bestFive(input: {
  ids: string[];
  players: BasketballPlayer[];
  settings: BasketballSettings;
  upperHalf: string[] | null | undefined;
  pairing?: PairingRules | null;
  owedSec?: Map<string, number>;
  /** Where the coach put players in this game (their home spot for it). */
  homes?: Record<string, CourtSpot> | null;
}): BestFive | null {
  const upper = new Set(input.upperHalf ?? []);
  if (upper.size === 0) return null;
  const role = new Map(withLayoutRoles(input.players, input.settings).map((p) => [p.id, p.role]));
  const groups = groupsFor(input.settings);
  const here = [...new Set(input.ids)].filter((id) => role.has(id));
  const available = new Set(here);
  const rules = input.pairing ?? { neverTogether: [], atLeastOne: [] };
  const misses = (five: string[]) => groups.reduce((n, g) => n + Math.max(0, g.spots.length - five.filter((id) => role.get(id) === g.key).length), 0);
  const home = new Map(input.players.map((p) => [p.id, homeSpotOf(p, input.homes)]));
  // Only on a team with home spots of its own; the coach's spots for a game alone change nothing.
  const homeSpots = anyOwnHome(input.players) && here.some((id) => (home.get(id) ?? null) !== null);
  const outOfRange = (five: string[]) =>
    homeSpots
      ? ruleCostNumber(ruleCost({ players: five.map((id) => ({ id, home: home.get(id) ?? null, groupSpots: groups.find((g) => g.key === role.get(id))?.spots })) }))
      : 0;
  const first = (five: string[]) => [
    -pairingProblems(five, rules, available).length,
    five.filter((id) => upper.has(id)).length,
    -misses(five),
  ];
  const score = (five: string[], top = first(five)) => [
    ...top,
    -outOfRange(five),
    five.reduce((n, id) => n + (input.owedSec?.get(id) ?? 0), 0),
  ];
  const better = (a: number[], b: number[]) => {
    const k = a.findIndex((x, i) => Math.abs(x - b[i]) > 1e-6);
    return k >= 0 && a[k] > b[k];
  };
  let best: { ids: string[]; score: number[] } | null = null;
  const pick = (from: number, five: string[]) => {
    if (five.length === Math.min(5, here.length)) {
      // The home-spot count is the slow part: only for a five that isn't already behind.
      const top = first(five);
      if (best && better(best.score.slice(0, top.length), top)) return;
      const s = score(five, top);
      if (!best || better(s, best.score)) best = { ids: five, score: s };
      return;
    }
    for (let i = from; i < here.length; i++) pick(i + 1, [...five, here[i]]);
  };
  pick(0, []);
  const found = best as { ids: string[]; score: number[] } | null;
  if (!found || found.ids.length === 0) return null;
  return { ids: found.ids, upper: found.score[1], balanced: misses(found.ids) === 0 };
}

/**
 * Average time for a player in each half as a split, e.g. [57, 43] = the upper
 * half plays 57 for every 43. Null without both halves here.
 */
export function halvesSplit(playedSec: Record<string, number>, ids: string[], upperHalf: string[] | null | undefined): [number, number] | null {
  const upper = ids.filter((id) => upperHalf?.includes(id));
  const lower = ids.filter((id) => !upperHalf?.includes(id));
  const avg = (list: string[]) => list.reduce((n, id) => n + (playedSec[id] ?? 0), 0) / list.length;
  if (!upper.length || !lower.length || avg(upper) + avg(lower) <= 0) return null;
  const share = Math.round((100 * avg(upper)) / (avg(upper) + avg(lower)));
  return [share, 100 - share];
}

/** Is nobody from the upper half on, though one of them could be? */
export function noUpperOn(five: string[], ids: string[], upperHalf: string[] | null | undefined): boolean {
  return five.length > 0 && !!upperHalf?.some((id) => ids.includes(id)) && !five.some((id) => upperHalf.includes(id));
}
