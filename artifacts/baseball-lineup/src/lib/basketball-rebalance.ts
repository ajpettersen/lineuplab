// "Rebalance rest of game" (court display): after subs the plan didn't call
// for (foul trouble, injury, a matchup), redo the remaining shifts so
// playing time evens out by the end, within the team's limits:
//   - nobody stays on longer than maxOnSec in a row
//   - nobody sits longer than maxBenchSec in a row
//   - everyone available gets at least their equal share minus minShareGapSec
//   - the position-group balance on court is kept (2 guards + 3 front, …)
//   - pairing rules: never-together groups and at-least-one-on-court groups
//   - the home-spot rule: a player with a home spot plays it or the one next to
//     it (lib/basketball-placement.ts). It gives way to the limits and the
//     minimum above, and comes before evening out the minutes.
//   - locked shifts (`locked`): the coach's five for that shift stay exactly as
//     set, spots included. Their minutes and stretches count for everyone, and
//     only the other shifts are chosen.
// Rules that can't all be met don't fail silently: they come back as warnings.
//
// Greedy, shift by shift: each shift takes the five who most need time
// (target minus projected minutes), after the players a limit forces on or
// off. The result is a plan the live engine follows (LiveState.script).
// Pure functions, tested in test/basketball-rebalance.test.ts.

import type { BasketballRole, CourtSpot, PositionGroup } from "./basketball-rotation.ts";
import { pairingProblem, pairingProblems } from "./basketball-pairing.ts";
import { coachPins, outOfRangeNote, ownOutOfRange, placeFive, ruleCost, ruleCostNumber, stepsOver, type OutOfRange, type PlacementPlayer } from "./basketball-placement.ts";

export { pairingProblem } from "./basketball-pairing.ts";

export interface RebalanceRules {
  maxOnSec: number;
  maxBenchSec: number;
  minShareGapSec: number;
  keepGroupBalance: boolean;
  neverTogether: string[][];
  atLeastOne: { label: string; ids: string[] }[];
}

export const DEFAULT_REBALANCE_RULES: RebalanceRules = {
  maxOnSec: 8 * 60,
  maxBenchSec: 6 * 60,
  minShareGapSec: 4 * 60,
  keepGroupBalance: true,
  neverTogether: [],
  atLeastOne: [],
};

export interface RebalancePlayer {
  id: string;
  /** Group key for this game (guard, front, …), or null if none. */
  group: BasketballRole | null;
  playedSec: number;
  targetSec: number;
  /** On court right now. */
  on: boolean;
  /** Seconds into their current stretch on court / on the bench. */
  stintSec: number;
  /** Home spot for this game (the coach's placement, else the player's own); none = free within the group. */
  home?: CourtSpot | null;
  /** Where the coach put them in this game. While they stay on court at it, they keep it exactly. */
  coachSpot?: CourtSpot | null;
  /** The home spot saved with the player (what a warning calls them: "a 3"). Left out = `home`. */
  ownHome?: CourtSpot | null;
}

export interface RebalanceInput {
  players: RebalancePlayer[];
  /** Current on-court five in spot order (index 0 = spot 1). */
  spotOrder: string[];
  /** Seconds left in the current shift (the current five play it out). */
  currentLeftSec: number;
  /** Lengths of the shifts still to plan, in order. */
  shifts: number[];
  groups: PositionGroup[];
  rules: RebalanceRules;
  /**
   * Locked shifts, lined up with `shifts`: the coach's five in spot order for a
   * shift that must stay as it is, null (or left out) for one to plan.
   */
  locked?: (string[] | null)[] | null;
}

export interface RebalanceResult {
  /** Per planned shift, the five in spot order. */
  shifts: string[][];
  /** Projected minutes at the end, by player. */
  projectedSec: Map<string, number>;
  warnings: string[];
}

const ON_COURT = 5;

/**
 * Choose five from `pool` (best first), honoring forced players, group
 * balance and pairing rules where possible.
 */
export function chooseFive(
  ranked: string[],
  forced: string[],
  groupOf: (id: string) => BasketballRole | null,
  groupSlots: Map<BasketballRole, number> | null,
  rules: Pick<RebalanceRules, "neverTogether" | "atLeastOne">,
  /**
   * The home-spot rule: how far these players are from all being within a step
   * of home (0 = they fit; lower is better, see ruleCostNumber). Left out = no
   * home spots.
   */
  ruleCostOf?: (ids: string[]) => number,
  /** With home spots: players whose group can't give them the minimum inside its own count. They go on ahead of the group counts. */
  behind: ReadonlySet<string> = new Set(),
): string[] {
  const five: string[] = [];
  const conflicts = (id: string) => rules.neverTogether.some((g) => g.includes(id) && g.some((other) => other !== id && five.includes(other)));
  const used = new Map<BasketballRole, number>();
  const fits = (id: string) => {
    if (!groupSlots) return true;
    const g = groupOf(id);
    if (!g || !groupSlots.has(g)) return true;
    return (used.get(g) ?? 0) < groupSlots.get(g)!;
  };
  const inRange = (id: string) => !ruleCostOf || ruleCostOf([...five, id]) === 0;
  const add = (id: string) => {
    five.push(id);
    const g = groupOf(id);
    if (g) used.set(g, (used.get(g) ?? 0) + 1);
  };
  for (const id of forced) if (five.length < ON_COURT && !five.includes(id)) add(id);
  // At-least-one rules: make sure each has someone, taking the neediest.
  for (const rule of rules.atLeastOne) {
    if (five.some((id) => rule.ids.includes(id))) continue;
    const pick = ranked.find((id) => rule.ids.includes(id) && !five.includes(id) && !conflicts(id) && fits(id) && inRange(id))
      ?? ranked.find((id) => rule.ids.includes(id) && !five.includes(id) && !conflicts(id) && fits(id))
      ?? ranked.find((id) => rule.ids.includes(id) && !five.includes(id) && !conflicts(id));
    if (pick && five.length < ON_COURT) add(pick);
  }
  // Fill by need: group balance, home spots and never-together first, then relax
  // the group counts, then the home spots.
  for (const strict of [3, 2, 1, 0]) {
    for (const id of ranked) {
      if (five.length >= ON_COURT) break;
      if (five.includes(id) || conflicts(id)) continue;
      if (strict === 3 && !behind.has(id)) continue;
      if (strict === 2 && !fits(id)) continue;
      if (strict >= 1 && !inRange(id)) continue;
      if (strict === 0 && ruleCostOf) break;
      add(id);
    }
  }
  // Home spots can't all be kept: whoever costs the rule least (nobody further out than they must be, then the fewest out); ties by need.
  while (ruleCostOf && five.length < ON_COURT) {
    const open = ranked.filter((id) => !five.includes(id) && !conflicts(id));
    if (open.length === 0) break;
    add(open.reduce((a, b) => (ruleCostOf([...five, b]) < ruleCostOf([...five, a]) ? b : a)));
  }
  // Last resort (not enough players without a conflict): fill anyway.
  for (const id of ranked) {
    if (five.length >= ON_COURT) break;
    if (!five.includes(id)) add(id);
  }
  return five;
}

/** The five as the home-spot rule sees them. */
function placementPlayers(five: string[], groups: PositionGroup[], groupOf: (id: string) => BasketballRole | null, homeOf: (id: string) => CourtSpot | null): PlacementPlayer[] {
  return five.map((id) => ({ id, home: homeOf(id), groupSpots: groups.find((x) => x.key === groupOf(id))?.spots }));
}

/**
 * placeInSpots by the home-spot rule, with who had to go more than a step
 * from home. Null when none of the five has a home spot (then nothing changes).
 */
export function placeByRule(
  previous: string[],
  five: string[],
  groups: PositionGroup[],
  groupOf: (id: string) => BasketballRole | null,
  homeOf: (id: string) => CourtSpot | null,
  coachSpotOf?: (id: string) => CourtSpot | null,
): { ids: string[]; outOfRange: OutOfRange[] } | null {
  if (!five.some((id) => homeOf(id) !== null)) return null;
  const was = Object.fromEntries(previous.slice(0, ON_COURT).flatMap((id, i) => (five.includes(id) ? [[id, (i + 1) as CourtSpot]] : [])));
  // A player still standing where the coach put them stays there (previous is never null here: `{}` = nobody stays).
  const coach = coachSpotOf ? Object.fromEntries(five.flatMap((id) => { const spot = coachSpotOf(id); return spot ? [[id, spot]] : []; })) : null;
  const placed = placeFive({ players: placementPlayers(five, groups, groupOf, homeOf), previous: was, pinned: coachPins(five, coach, was) });
  return { ids: placed.spots.map((x) => x.id), outOfRange: placed.outOfRange };
}

/**
 * Keep players who stay on in their spot; newcomers take the open spots (their
 * group's first). With home spots (`homeOf`), by the home-spot rule instead.
 */
export function placeInSpots(
  previous: string[],
  five: string[],
  groups: PositionGroup[],
  groupOf: (id: string) => BasketballRole | null,
  homeOf?: (id: string) => CourtSpot | null,
  coachSpotOf?: (id: string) => CourtSpot | null,
): string[] {
  const byRule = homeOf ? placeByRule(previous, five, groups, groupOf, homeOf, coachSpotOf) : null;
  if (byRule) return byRule.ids;
  const out: (string | null)[] = [null, null, null, null, null];
  previous.forEach((id, i) => {
    if (i < ON_COURT && five.includes(id)) out[i] = id;
  });
  for (const id of five) {
    if (out.includes(id)) continue;
    const g = groups.find((x) => x.key === groupOf(id));
    const preferred = (g?.spots ?? []).map((spot: CourtSpot) => spot - 1).find((i) => out[i] === null);
    const index = preferred ?? out.findIndex((x) => x === null);
    if (index >= 0) out[index] = id;
  }
  return out.filter((x): x is string => x !== null);
}

export function rebalance(input: RebalanceInput, nameOf: (id: string) => string = (id) => id): RebalanceResult {
  const { rules } = input;
  const warnings: string[] = [];
  const byId = new Map(input.players.map((p) => [p.id, p]));
  const ids = input.players.map((p) => p.id);
  const available = new Set(ids);
  const groupOf = (id: string) => byId.get(id)?.group ?? null;
  const homeOf = (id: string) => byId.get(id)?.home ?? null;
  // What a warning calls a player ("a 3"): the spot saved with them. Left out = `home` is that spot.
  const ownHomeOf = (id: string) => { const p = byId.get(id); return (p?.ownHome !== undefined ? p.ownHome : p?.home) ?? null; };
  // Without a single home spot nothing below changes from before there were any.
  const homeSpots = ids.some((id) => homeOf(id) !== null);
  const fitsRule = homeSpots
    ? (five: string[]) => ruleCostNumber(ruleCost({ players: placementPlayers(five, input.groups, groupOf, homeOf) }))
    : undefined;
  const projected = new Map(input.players.map((p) => [p.id, p.playedSec + (p.on ? input.currentLeftSec : 0)]));
  // Stretch lengths at the start of the first planned shift.
  const stint = new Map(input.players.map((p) => [p.id, { on: p.on, sec: p.stintSec + input.currentLeftSec }]));
  const groupSlots = rules.keepGroupBalance && input.groups.length > 1
    ? new Map(input.groups.map((g) => [g.key, g.spots.length] as [BasketballRole, number]))
    : null;
  const totalLeft = input.shifts.reduce((a, b) => a + b, 0);
  const share = ids.length ? ((input.players.reduce((s, p) => s + p.playedSec, 0) + input.currentLeftSec * Math.min(ON_COURT, ids.length) + totalLeft * Math.min(ON_COURT, ids.length)) / ids.length) : 0;
  const minSec = Math.max(0, share - rules.minShareGapSec);

  // Locked shifts. Without any, nothing below changes.
  const lockedAt = (k: number) => input.locked?.[k] ?? null;
  const hasLocks = input.shifts.some((_, k) => lockedAt(k));
  /** Locked time still to come for a player after shift k: it counts as played already when choosing. */
  const lockedAhead = (id: string, k: number) =>
    hasLocks ? input.shifts.reduce((n, sec, j) => (j > k && lockedAt(j)?.includes(id) ? n + sec : n), 0) : 0;
  /** How long the locked shifts right after shift k keep a player on (or off) without a break. */
  const lockedRun = (id: string, k: number, on: boolean) => {
    let sec = 0;
    for (let j = k + 1; hasLocks && j < input.shifts.length && lockedAt(j) && lockedAt(j)!.includes(id) === on; j++) sec += input.shifts[j];
    return sec;
  };
  const record = (placed: string[], length: number) => {
    shifts.push(placed);
    for (const id of ids) {
      const on = placed.includes(id);
      if (on) projected.set(id, projected.get(id)! + length);
      const st = stint.get(id)!;
      stint.set(id, st.on === on ? { on, sec: st.sec + length } : { on, sec: length });
    }
    previous = placed;
  };

  let previous = input.spotOrder.filter((id) => available.has(id));
  const shifts: string[][] = [];
  input.shifts.forEach((length, k) => {
    // Time and shifts the app can still give out from this shift on (locked ones are spoken for).
    const left = input.shifts.slice(k).reduce((a, b, j) => (lockedAt(k + j) ? a : a + b), 0);
    const shiftsLeft = input.shifts.slice(k).filter((_, j) => !lockedAt(k + j)).length;
    const soFar = (id: string) => projected.get(id)! + lockedAhead(id, k);
    // Need: behind target most first; players below the minimum come first of all.
    const need = (id: string) => {
      const p = byId.get(id)!;
      const proj = soFar(id);
      const belowMin = proj < minSec ? (minSec - proj) * 3 : 0;
      return p.targetSec - proj + belowMin + (previous.includes(id) ? 1 : 0); // tiny nudge to keep continuity
    };
    const ranked = [...ids].sort((a, b) => need(b) - need(a));

    const lock = lockedAt(k);
    if (lock) {
      // The coach's five, exactly. Someone who can't play: only that place is filled.
      const want = [...new Set(lock)].slice(0, ON_COURT);
      const used = new Set(want.filter((id) => available.has(id)));
      const placed = want.flatMap((id, i) => {
        if (available.has(id)) return [id];
        // The others keep their spots, so the fill-in is whoever can play this one: in range
        // (their home spot, or their group's spots), nearest home first, then the neediest.
        const spot = (i + 1) as CourtSpot;
        const over = (x: string) =>
          stepsOver(placementPlayers([x], input.groups, groupOf, homeOf)[0], spot) * 10 + (homeOf(x) === null ? 0 : Math.abs(homeOf(x)! - spot));
        const open = ranked.filter((x) => !used.has(x));
        if (open.length === 0) return [];
        // The team's pairing rules come first: someone who breaks none with the four who stay, if there is one.
        const breaks = (x: string) => pairingProblems([...used, x], input.rules, available, nameOf).filter((p) => p.kind === "never");
        const unmet = (x: string) => pairingProblems([...used, x], input.rules, available, nameOf).length;
        const cost = (x: string) => unmet(x) * 1000 + over(x);
        const pick = open.reduce((a, b) => (cost(b) < cost(a) ? b : a));
        const broken = breaks(pick);
        used.add(pick);
        warnings.push(
          `Shift ${k + 1} is locked, but ${nameOf(id)} can't play: ${nameOf(pick)} takes that place.` +
            (broken.length ? ` Nobody else could, so a team rule is broken there: ${broken.map((p) => p.text).join("; ")}.` : ""),
        );
        return [pick];
      });
      record(placed, length);
      return;
    }

    const onNow = (id: string) => stint.get(id)!.on;
    const mustSit = new Set(ids.filter((id) =>
      (onNow(id) ? stint.get(id)!.sec : 0) + length + lockedRun(id, k, true) > rules.maxOnSec && (onNow(id) || lockedRun(id, k, true) > 0)));
    const mustPlay = ids.filter((id) =>
      (onNow(id) ? 0 : stint.get(id)!.sec) + length + lockedRun(id, k, false) > rules.maxBenchSec && (!onNow(id) || lockedRun(id, k, false) > 0) && !mustSit.has(id));
    const pool = ranked.filter((id) => !mustSit.has(id));
    // If resting everyone who hit the limit leaves fewer than five, the least-tired play on.
    const extra = [...mustSit].sort((a, b) => stint.get(a)!.sec - stint.get(b)!.sec);
    // The minimum comes before home spots: whoever can't reach it any more if they sit this shift plays it.
    const lastChance = homeSpots
      ? pool.filter((id) => !mustPlay.includes(id) && soFar(id) + 1 < minSec && soFar(id) + (left - length) + 1 < minSec)
      : [];
    const forced = [...mustPlay.sort((a, b) => need(b) - need(a)), ...lastChance].slice(0, ON_COURT);
    // A group with more minimum minutes still owed than its own spots can give in the shifts left
    // (seven guards for two guard spots): its players may take a spot next door, within a step of home.
    const behind = new Set<string>();
    if (homeSpots && groupSlots) {
      const shiftsOwed = (id: string) => Math.ceil(Math.max(0, minSec - soFar(id) - 1) / length);
      for (const [g, slots] of groupSlots) {
        const own = ids.filter((id) => groupOf(id) === g);
        if (own.reduce((n, id) => n + shiftsOwed(id), 0) > slots * shiftsLeft) own.filter((id) => shiftsOwed(id) > 0).forEach((id) => behind.add(id));
      }
    }
    let five = chooseFive(pool.length >= Math.min(ON_COURT, ids.length) ? pool : [...pool, ...extra], forced, groupOf, groupSlots, rules, fitsRule, behind);
    if (five.length < Math.min(ON_COURT, ids.length)) five = chooseFive([...pool, ...extra], forced, groupOf, groupSlots, rules, fitsRule, behind);
    if (mustPlay.length > ON_COURT) warnings.push(`Shift ${k + 1}: more players have sat the limit than there are spots.`);
    if (five.some((id) => mustSit.has(id))) warnings.push(`Shift ${k + 1}: not enough rested players, so someone stays on past ${Math.round(rules.maxOnSec / 60)} min.`);
    const problem = pairingProblem(five, rules, available, nameOf);
    if (problem) warnings.push(`Shift ${k + 1}: ${problem}.`);
    if (groupSlots) {
      for (const [g, slots] of groupSlots) {
        const count = five.filter((id) => groupOf(id) === g).length;
        if (count < slots && ids.filter((id) => groupOf(id) === g).length >= slots) {
          const label = input.groups.find((x) => x.key === g)?.label ?? g;
          const forMinimum = five.some((id) => behind.has(id) && groupOf(id) !== g);
          warnings.push(
            forMinimum
              ? `Shift ${k + 1}: ${count === 0 ? "no" : `only ${count} of ${slots}`} ${label.toLowerCase()} on court, so everyone can reach the minimum minutes.`
              : `Shift ${k + 1}: ${count === 0 ? "no" : `only ${count} of ${slots}`} ${label.toLowerCase()} on court; there aren't enough rested ${label.toLowerCase()} within your limits.`,
          );
        }
      }
    }
    const byRule = homeSpots ? placeByRule(previous, five, input.groups, groupOf, homeOf, (id) => byId.get(id)?.coachSpot ?? null) : null;
    const placed = byRule?.ids ?? placeInSpots(previous, five, input.groups, groupOf);
    for (const x of ownOutOfRange(byRule?.outOfRange ?? [], ownHomeOf)) {
      warnings.push(`Shift ${k + 1}: ${outOfRangeNote(x, nameOf)}. Nobody nearer that spot could play within your limits.`);
    }
    record(placed, length);
  });

  // Locks that keep the minutes from evening out: say who ends over and under.
  if (hasLocks && ids.length > ON_COURT) {
    const spread = (sec: Map<string, number>) => Math.max(...ids.map((id) => sec.get(id)!)) - Math.min(...ids.map((id) => sec.get(id)!));
    const free = rebalance({ ...input, locked: null }, nameOf);
    if (spread(projected) > spread(free.projectedSec) + 60) {
      const most = Math.max(...ids.map((id) => projected.get(id)!));
      const least = Math.min(...ids.map((id) => projected.get(id)!));
      const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
      const min = (sec: number) => `${Math.round(sec / 6) / 10} min`;
      const top = ids.filter((id) => projected.get(id)! > most - 30).map(nameOf);
      const bottom = ids.filter((id) => projected.get(id)! < least + 30).map(nameOf);
      warnings.push(`With the locked shifts, ${list(top)} ${top.length === 1 ? "ends" : "end"} on ${min(most)} and ${list(bottom)} on ${min(least)}. Unlock a shift to even this out.`);
    }
    // A lock can also keep a player sitting past the limit (they're in the next locked shift, so they wait for it,
    // or the locked five leaves no room): say so, where it's longer than the same plan without locks would sit them.
    const longestSit = (plan: string[][]) => {
      const run = new Map(input.players.map((p) => [p.id, p.on ? 0 : p.stintSec + input.currentLeftSec]));
      const worst = new Map(run);
      plan.forEach((five, k) => {
        for (const id of ids) {
          run.set(id, five.includes(id) ? 0 : run.get(id)! + input.shifts[k]);
          worst.set(id, Math.max(worst.get(id)!, run.get(id)!));
        }
      });
      return worst;
    };
    const [sat, satFree] = [longestSit(shifts), longestSit(free.shifts)];
    for (const id of ids) {
      if (sat.get(id)! > rules.maxBenchSec && sat.get(id)! > satFree.get(id)!) {
        warnings.push(`With the locked shifts, ${nameOf(id)} sits ${Math.round(sat.get(id)! / 60)} min in a row, past the ${Math.round(rules.maxBenchSec / 60)} min limit. Unlock a shift to fix it.`);
      }
    }
  }

  const short = ids.filter((id) => projected.get(id)! + 1 < minSec);
  if (short.length) {
    warnings.push(`${short.map(nameOf).join(", ")} can't reach the minimum (${Math.round(minSec / 60)} min) in the time left.`);
  }
  return { shifts, projectedSec: projected, warnings: [...new Set(warnings)] };
}
