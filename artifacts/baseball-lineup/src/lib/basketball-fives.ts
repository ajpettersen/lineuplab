// Five in, five out: the coach picks the two fives themselves (Set Lineup),
// any player at any spot. Saved as the game's `customShifts` with exactly two
// lists: the first five, then the second, each in spot order. A first-five
// player in the second list marks an open spot (fewer than 10 players here).
// The game then runs on one queue (first five, second five, extras), so with
// 10 players the fives trade places every sub, and with 9 or 11+ the groups
// slide along by a player so everyone plays about the same.
// Tested in test/basketball-fives.test.ts.

import { buildRotation, groupsFor, spotsByShift, withLayoutRoles, type BasketballPlayer, type BasketballSettings, type CourtSpot } from "./basketball-rotation.ts";

export interface Fives {
  /** Player ids at spots 1–5 (null = open). */
  first: (string | null)[];
  second: (string | null)[];
  /** Everyone after the first ten, in the order they come in. */
  extras: string[];
}

const ids = (list: (string | null)[]): string[] => list.filter((id): id is string => id !== null);
const five = (list: (string | null | undefined)[]): (string | null)[] => Array.from({ length: 5 }, (_, i) => list[i] ?? null);

/** Everyone in the order they come in. */
export function fivesOrder(f: Fives): string[] {
  return [...ids(f.first), ...ids(f.second), ...f.extras];
}

/**
 * The same fives with only the players who are here: an open spot in the
 * first five goes to the second five's player at that spot, one in the second
 * five to the next extra. Anyone new takes an open spot, else waits as an extra.
 */
export function settleFives(f: Fives, here: string[]): Fives {
  const seen = new Set<string>();
  const keep = (id: string | null) => {
    if (id === null || !here.includes(id) || seen.has(id)) return null;
    seen.add(id);
    return id;
  };
  const first = five(f.first).map(keep);
  const second = five(f.second).map(keep);
  const waiting = [...f.extras, ...here].filter((id) => keep(id) !== null);
  first.forEach((id, k) => {
    if (id !== null) return;
    const from = second[k] !== null ? k : second.findLastIndex((x) => x !== null);
    if (from >= 0) {
      first[k] = second[from];
      second[from] = null;
    } else first[k] = waiting.shift() ?? null;
  });
  second.forEach((id, k) => {
    if (id === null) second[k] = waiting.shift() ?? null;
  });
  return { first, second, extras: waiting };
}

/** An open spot in the second five, as something to tap or drop on. */
export const openSpot = (k: number) => `open-${k}`;

/** Two players (or a second-five player and an open spot) trade places. */
export function tradeFives(f: Fives, a: string, b: string): Fives {
  const next: Fives = { first: [...f.first], second: [...f.second], extras: [...f.extras] };
  const at = (id: string): [keyof Fives, number] | null => {
    if (id.startsWith("open-")) return ["second", Number(id.slice(5))];
    for (const list of ["first", "second", "extras"] as const) {
      const k = next[list].indexOf(id);
      if (k >= 0) return [list, k];
    }
    return null;
  };
  const pa = at(a);
  const pb = at(b);
  if (!pa || !pb || a === b) return f;
  // Only the second five has open spots, and only its own players can move to one.
  if ((a.startsWith("open-") || b.startsWith("open-")) && (pa[0] !== "second" || pb[0] !== "second")) return f;
  const x = next[pa[0]][pa[1]];
  next[pa[0]][pa[1]] = next[pb[0]][pb[1]] as string;
  next[pb[0]][pb[1]] = x as string;
  return next;
}

/** The second five starts instead (not with an open spot in it: those fill from the first five). */
export function flipFives(f: Fives): Fives {
  return settleFives({ first: f.second, second: f.first, extras: f.extras }, fivesOrder(f));
}

/**
 * Two fives to start from: the groups' starters, then whoever the rotation
 * brings on first, at the spots they'd play; open places go to the rest.
 */
export function fivesFromOrder(players: BasketballPlayer[], settings: BasketballSettings, order: string[], absentIds: string[], starterSpots: Record<string, CourtSpot> | null = null): Fives {
  const result = buildRotation({ players, settings: { ...settings, subSize: 5, flexShifts: 0, flexMinutes: null }, order, absentIds, starterSpots });
  const shifts = spotsByShift(result, withLayoutRoles(players, settings));
  const spots = (shift: number) => ([1, 2, 3, 4, 5] as CourtSpot[]).map((s) => shifts.get(shift)?.get(s) ?? null);
  const first = spots(0);
  const second = spots(1).map((id) => (id !== null && first.includes(id) ? null : id));
  const placed = new Set([...ids(first), ...ids(second)]);
  const absent = new Set(absentIds);
  const here = players.filter((p) => !absent.has(p.id));
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const rest = withLayoutRoles(here, settings).filter((p) => !placed.has(p.id)).sort((a, b) => rank(a.id) - rank(b.id));
  const groups = groupsFor(settings);
  const extras: string[] = [];
  // Open places at their own spots first, then anywhere.
  const waiting = rest.filter((p) => {
    const k = (groups.find((g) => g.key === p.role)?.spots ?? []).map((s) => s - 1).find((i) => second[i] === null);
    if (k === undefined) return true;
    second[k] = p.id;
    return false;
  });
  for (const p of waiting) {
    const k = second.indexOf(null);
    if (k >= 0) second[k] = p.id;
    else extras.push(p.id);
  }
  return settleFives({ first, second, extras }, here.map((p) => p.id));
}

/** How the fives are saved with the game (see the top of this file). */
export function fivesToShifts(f: Fives): string[][] {
  const first = ids(f.first);
  if (ids(f.second).length === 0) return [first];
  return [first, f.second.map((id) => id ?? first[0])];
}

/**
 * Does the saved plan carry the coach's marks (a lock, a hand move, or the
 * app's pinned plan)? Then `customShifts` is a shift-by-shift plan however
 * short it is. Without them, one or two lists are read as before: starter
 * spots, or the coach's two fives.
 */
export function planIsMarked(lineup: { planSource?: "own" | "app" | null; lockedShifts?: readonly number[] | null; handMoves?: readonly unknown[] | null } | null | undefined): boolean {
  return lineup?.planSource === "app" || !!lineup?.lockedShifts?.length || !!lineup?.handMoves?.length;
}

/** How a game's saved `customShifts` is read: the two fives, the starters' spots, a shift-by-shift plan, or nothing saved. */
export function savedPlanKind(
  lineup: { customShifts?: readonly (readonly unknown[])[] | null; subSize: number; planSource?: "own" | "app" | null; lockedShifts?: readonly number[] | null; handMoves?: readonly unknown[] | null } | null | undefined,
): "none" | "fives" | "starter-spots" | "plan" {
  const shifts = lineup?.customShifts;
  if (!lineup || !shifts?.length) return "none";
  if (planIsMarked(lineup)) return "plan";
  if (lineup.subSize === 5 && shifts.length <= 2) return "fives";
  if (lineup.subSize !== 5 && shifts.length === 1 && shifts[0].length === 5) return "starter-spots";
  return "plan";
}

/**
 * A game's saved `customShifts`, read: the coach's two fives, the starters'
 * spots, or a shift-by-shift plan (exactly one of them, or none). The one
 * place that decides it; lib/basketball-setup.ts reads games through this.
 */
export function readSavedPlan(
  lineup: { customShifts?: string[][] | null; subSize: number; planSource?: "own" | "app" | null; lockedShifts?: readonly number[] | null; handMoves?: readonly unknown[] | null } | null | undefined,
  order: string[],
  here: string[],
): { kind: "none" | "fives" | "starter-spots" | "plan"; fives: Fives | null; starterSpots: Record<string, CourtSpot> | null; plan: string[][] | null } {
  const kind = savedPlanKind(lineup);
  const shifts = lineup?.customShifts ?? null;
  return {
    kind,
    fives: kind === "fives" ? savedFives(shifts, lineup!.subSize, order, here) : null,
    starterSpots: kind === "starter-spots" ? savedStarterSpots(shifts, lineup!.subSize) : null,
    plan: kind === "plan" ? shifts : null,
  };
}

/** The fives of a saved game, or null when it has none (or a full plan of the coach's own). */
export function savedFives(customShifts: string[][] | null | undefined, subSize: number, order: string[], here: string[]): Fives | null {
  if (subSize !== 5 || !customShifts || customShifts.length < 1 || customShifts.length > 2) return null;
  const [first, second = []] = customShifts;
  return settleFives(
    { first: five(first), second: five(second.map((id) => (first.includes(id) ? null : id))), extras: order.filter((id) => !first.includes(id) && !second.includes(id)) },
    here,
  );
}

/**
 * 1–4 at a time, the coach can still say where each starter plays. Saved as
 * `customShifts` with one list: the starters at spots 1–5.
 */
export function savedStarterSpots(customShifts: string[][] | null | undefined, subSize: number): Record<string, CourtSpot> | null {
  if (subSize === 5 || customShifts?.length !== 1 || customShifts[0].length !== 5) return null;
  return Object.fromEntries(customShifts[0].map((id, k) => [id, (k + 1) as CourtSpot]));
}

/** Give a player a spot; whoever had it takes theirs. */
export function moveToSpot(spots: Record<string, CourtSpot>, id: string, to: CourtSpot): Record<string, CourtSpot> {
  const from = spots[id];
  const other = Object.keys(spots).find((x) => spots[x] === to);
  return { ...spots, ...(other && from ? { [other]: from } : {}), [id]: to };
}

/** Where each player of the two fives plays. */
export function homeSpots(f: Fives): Record<string, CourtSpot> {
  const homes: Record<string, CourtSpot> = {};
  for (const list of [f.first, f.second]) list.forEach((id, k) => { if (id) homes[id] = (k + 1) as CourtSpot; });
  return homes;
}
