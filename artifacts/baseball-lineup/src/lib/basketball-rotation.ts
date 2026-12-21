// Youth basketball rotations for the Bench Sheet and game pages.
//
// The five spots are split into position groups the team picks (Settings →
// Rotation): Guards (1–2) + Front (3–5) by default, or Guards / Forwards /
// Center, Guards & wings / Bigs, or one group where everyone flexes. Each
// group is its own circular queue, and the players on court are a window over
// each queue that moves forward each sub: whoever has been on longest comes
// out and whoever has sat longest goes in, so a guard only ever swaps with a
// guard, a center with a center, and so on. The queues run straight through
// halftime. The last few shifts of the game are left to the coach.
//
// Pure functions only (no React, no fetch), so it can be tested with plain Node:
// `pnpm --filter @workspace/baseball-lineup run test:basketball-rotation`.

export type CourtSpot = 1 | 2 | 3 | 4 | 5;
export type GuardPosition = "1" | "2";
/** A player's home spot as saved in their tags: the 1–5 they play (or the spot next to it). */
export type HomePosition = "1" | "2" | "3" | "4" | "5";
/** A position group key: "guard", "front", "forward", "center", "perimeter", "big" or "all". */
export type BasketballRole = string;

import { hasPairingRules, pairingProblems, type PairingRules } from "./basketball-pairing.ts";
import { anyOwnHome, asCourtSpot, coachPins, outOfRangeNote, ownOutOfRange, placeFive, type Placement, type PlacementPlayer } from "./basketball-placement.ts";

export interface PositionGroup {
  key: BasketballRole;
  /** Plural, for headings: "Guards". */
  label: string;
  /** One player: "Guard". */
  one: string;
  /** Initial for tight spaces: "G". */
  short: string;
  /** The court spots this group plays, in order. */
  spots: CourtSpot[];
}

export type GroupLayoutId = "guards-front" | "guards-forwards-center" | "perimeter-bigs" | "five-out";

export interface GroupLayout {
  id: GroupLayoutId;
  label: string;
  description: string;
  groups: PositionGroup[];
}

const GUARDS: PositionGroup = { key: "guard", label: "Guards", one: "Guard", short: "G", spots: [1, 2] };

export const GROUP_LAYOUTS: Record<GroupLayoutId, GroupLayout> = {
  "guards-front": {
    id: "guards-front",
    label: "Guards / Front",
    description: "Guards play the 1–2; front-court players flex across the 3–5 (tag your 4s and 5s as Big).",
    groups: [GUARDS, { key: "front", label: "Front", one: "Front", short: "F", spots: [3, 4, 5] }],
  },
  "guards-forwards-center": {
    id: "guards-forwards-center",
    label: "Guards / Forwards / Center",
    description: "2 guards (1–2), 2 forwards (3–4) and a center (5).",
    groups: [
      GUARDS,
      { key: "forward", label: "Forwards", one: "Forward", short: "F", spots: [3, 4] },
      { key: "center", label: "Center", one: "Center", short: "C", spots: [5] },
    ],
  },
  "perimeter-bigs": {
    id: "perimeter-bigs",
    label: "Guards & wings / Bigs",
    description: "Guards and wings play the 1–3; bigs play the 4–5.",
    groups: [
      { key: "perimeter", label: "Guards & wings", one: "Guard/wing", short: "G", spots: [1, 2, 3] },
      { key: "big", label: "Bigs", one: "Big", short: "B", spots: [4, 5] },
    ],
  },
  "five-out": {
    id: "five-out",
    label: "Everyone flexes",
    description: "One group: anyone plays 1–5, and subs rotate the whole roster.",
    groups: [{ key: "all", label: "Players", one: "Player", short: "P", spots: [1, 2, 3, 4, 5] }],
  },
};

export const GROUP_LAYOUT_IDS = Object.keys(GROUP_LAYOUTS) as GroupLayoutId[];
export const ALL_ROLE_KEYS = [...new Set(GROUP_LAYOUT_IDS.flatMap((id) => GROUP_LAYOUTS[id].groups.map((g) => g.key)))];

export function isGroupLayoutId(value: unknown): value is GroupLayoutId {
  return typeof value === "string" && value in GROUP_LAYOUTS;
}

export interface BasketballPlayer {
  id: string;
  name: string;
  role: BasketballRole;
  /** A 4/5 who can anchor the paint (used by the front court and spot placement). */
  big?: boolean;
  /** Optional: their home spot, 1–5 (lib/basketball-placement.ts). Guards used to be the only ones with one (1 or 2). */
  position?: HomePosition | null;
}

export interface BasketballSettings {
  /** Length of one period (a half, or a quarter when periods = 4), in minutes. */
  halfMinutes: number;
  /** 2 = halves (default), 4 = quarters. */
  periods?: number;
  shiftMinutes: number;
  /** Guards / Front layout only: how many of each are on court (default 2 + 3). */
  guardSpots: number;
  frontSpots: number;
  /** Shifts at the end of the game left to the coach. */
  flexShifts: number;
  /**
   * Minutes at the very end of the game left to the coach (e.g. 1.5). When
   * set, it replaces `flexShifts`: the last period's planned shifts are
   * evened out over the time before it, and the other periods don't change.
   */
  flexMinutes?: number | null;
  /** Players subbed in (and out) each shift, 1–5. Default 2. */
  subSize?: number;
  /** How the five spots are grouped. Default Guards / Front. */
  groupLayout?: GroupLayoutId;
  /** Overtimes added during the game, in minutes each (court display only). */
  overtimes?: number[];
  /**
   * Team fouls that put the other team in the bonus (Settings → Rotation).
   * Only there when the team saved its own; missing = 7 and 10 a half, 5 a quarter.
   */
  bonus?: BonusRule;
}

/** Team fouls a period before the other team shoots free throws on every foul. */
export interface BonusRule {
  /** Halves: one-and-one from this many team fouls. */
  oneAndOne: number;
  /** Halves: two shots from this many (more than oneAndOne). */
  double: number;
  /** Quarters: two shots from this many. */
  quarter: number;
}

export const DEFAULT_BASKETBALL_SETTINGS: BasketballSettings = {
  halfMinutes: 20,
  shiftMinutes: 2.5,
  guardSpots: 2,
  frontSpots: 3,
  flexShifts: 1,
  subSize: 2,
  groupLayout: "guards-front",
};

export const MIN_SUB_SIZE = 1;
export const MAX_SUB_SIZE = 5;

/** The position groups in use, with Guards / Front sized by the spot settings. */
export function groupsFor(settings: Pick<BasketballSettings, "groupLayout" | "guardSpots" | "frontSpots">): PositionGroup[] {
  const layout = GROUP_LAYOUTS[settings.groupLayout ?? "guards-front"] ?? GROUP_LAYOUTS["guards-front"];
  if (layout.id !== "guards-front") return layout.groups;
  // Never more than five on court, even if an older Bench Sheet was saved that way.
  const g = Math.min(5, Math.max(0, Math.floor(settings.guardSpots)));
  const f = Math.min(5 - g, Math.max(0, Math.floor(settings.frontSpots)));
  const spots = Array.from({ length: g + f }, (_, i) => (i + 1) as CourtSpot);
  return [
    { ...layout.groups[0], spots: spots.slice(0, g) },
    { ...layout.groups[1], spots: spots.slice(g) },
  ];
}

/**
 * A player's group in a layout. Roles saved under another layout are carried
 * over sensibly (a Big front-court player becomes a Center or a Big, a guard
 * stays a guard, and so on).
 */
export function roleIn(layoutId: GroupLayoutId | undefined, player: Pick<BasketballPlayer, "role" | "big" | "position">): BasketballRole {
  const layout = GROUP_LAYOUTS[layoutId ?? "guards-front"] ?? GROUP_LAYOUTS["guards-front"];
  const keys = layout.groups.map((g) => g.key);
  if (keys.includes(player.role)) return player.role;
  // Only a guard spot says "guard": a home spot of 3–5 doesn't.
  const guardSpot = player.position === "1" || player.position === "2";
  const guardish = player.role === "guard" || (player.role === "perimeter" && guardSpot) || (player.role === "all" && guardSpot);
  const big = !!player.big || player.role === "center" || player.role === "big";
  switch (layout.id) {
    case "guards-front":
      return guardish || player.role === "perimeter" ? "guard" : "front";
    case "guards-forwards-center":
      return guardish ? "guard" : big ? "center" : "forward";
    case "perimeter-bigs":
      return big ? "big" : "perimeter";
    case "five-out":
      return "all";
  }
}

/**
 * How many players of each group change on the `subNumber`-th sub (1-based)
 * when subbing `subSize` at a time. The sub is split evenly across the groups
 * that have someone on the bench (2 at a time with Guards / Front = one of
 * each); any extra rotates between groups from sub to sub, starting after the
 * first group (1 at a time = front, guard, front, …). A group can't change
 * more players than it has on court or on the bench; what it can't take goes
 * to the others.
 */
export function subSplit(subNumber: number, subSize: number, groups: { queue: number; spots: number }[], slide = false): number[] {
  const caps = groups.map((g) => Math.min(g.spots, Math.max(0, g.queue - g.spots)));
  const n = groups.length;
  const k = Math.max(0, Math.min(Math.floor(subSize), caps.reduce((a, b) => a + b, 0)));
  const counts = groups.map(() => Math.floor(k / Math.max(1, n)));
  const extra = n > 0 ? k % n : 0;
  const start = n > 0 ? (subNumber * Math.max(1, extra)) % n : 0;
  for (let i = 0; i < extra; i++) counts[(start + i) % n] += 1;
  // Move what a group can't take to the next groups with room.
  let spill = 0;
  for (let i = 0; i < n; i++) {
    if (counts[i] > caps[i]) {
      spill += counts[i] - caps[i];
      counts[i] = caps[i];
    }
  }
  for (let step = 0; spill > 0 && step < n; step++) {
    const i = (start + step) % n;
    const room = caps[i] - counts[i];
    const add = Math.min(room, spill);
    counts[i] += add;
    spill -= add;
  }
  if (slide && n === 1) counts[0] -= lapSlide(subNumber, counts[0], groups[0]);
  return counts;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The coach's fives 1–4 at a time (one queue): when the queue and the number
 * subbing share a factor the five on court doesn't (8 here, 2 at a time), the
 * same players would miss the same turns every lap and play 20 minutes against
 * others' 30. So once a lap, that sub changes one player fewer: the queue slides
 * along by one and the missed turns go round. Never more than subs at a time.
 */
function lapSlide(subNumber: number, step: number, g: { queue: number; spots: number }): number {
  const common = gcd(g.queue, step);
  if (step < 2 || common < 2 || g.spots % common === 0) return 0;
  return subNumber % (g.queue / common) === 0 ? 1 : 0;
}

export interface RotationInput {
  players: BasketballPlayer[];
  settings: BasketballSettings;
  /** Starting order, player ids across all groups (each group keeps this order). */
  order?: string[];
  /** Older saves: per-queue orders for Guards / Front. Used when `order` is missing. */
  guardOrder?: string[];
  frontOrder?: string[];
  absentIds?: string[];
  /**
   * A coach's own plan instead of the generated rotation: per planned
   * (non-flex) shift, the player ids at spots 1–5 in order.
   */
  customShifts?: string[][] | null;
  /** Pairing rules (never together / at least one on court); broken ones come back as warnings. */
  pairing?: PairingRules | null;
  /** The five picked for the flex at the end (player ids), if chosen ahead of time. */
  flexIds?: string[] | null;
  /**
   * The coach's own fives (lib/basketball-fives.ts): where each player plays.
   * Then there are no position groups: `order` is one queue. Five at a time
   * the fives trade places; 1–4 at a time the second five comes in a few spots
   * at a time (see turnOrder and tradeSpots).
   */
  homes?: Record<string, CourtSpot> | null;
  /**
   * Older saves, 1–4 subs at a time: spots the coach gave the starters (any of 1–5,
   * whatever their group). The groups still sub the same way; they go back to these.
   */
  starterSpots?: Record<string, CourtSpot> | null;
}

export interface RowGroup {
  key: BasketballRole;
  label: string;
  /** Player ids on court in this group. */
  ids: string[];
  /** Their names, sorted. */
  names: string[];
}

export interface RotationRow {
  /** 0-based across the whole game. */
  shift: number;
  /** Period number (1–2 for halves, 1–4 for quarters). */
  half: number;
  /** Game clock at the start of the shift, counting down: "20:00". */
  clock: string;
  minutes: number;
  flex: boolean;
  /** On court by group (empty on flex rows). */
  groups: RowGroup[];
  bench: string[];
  in: string[];
  out: string[];
  /** Flex rows: the coach's picks, when chosen ahead of time. */
  pick?: { ids: string[]; names: string[]; in: string[]; out: string[] } | null;
}

export interface MinutesLine {
  id: string;
  name: string;
  role: BasketballRole;
  /** The role's name in this layout: "Guard", "Center", … */
  roleLabel: string;
  big: boolean;
  /** Set when this player is filling a spot outside their group today: that group's name. */
  playingAs: string | null;
  minutes: number;
  longestSit: number;
  /** Clock and half where the longest sit starts, e.g. "1st half 17:30". */
  longestSitFrom: string | null;
}

export interface RotationResult {
  groups: PositionGroup[];
  /** One entry per period (halves or quarters). */
  halves: { half: number; rows: RotationRow[] }[];
  minutes: MinutesLine[];
  flexSuggestion: string[];
  /** The same suggestion as player ids. */
  flexSuggestionIds: string[];
  warnings: string[];
  /** The queues actually used, by group key, ids in starting order (after any borrowing). */
  queues: Record<string, string[]>;
  /** True when this is the coach's own plan (rows' ids are in spot order 1–5). */
  custom: boolean;
  /** Where each player plays, when the coach set the fives. */
  homes: Record<string, CourtSpot> | null;
  /** The coach's fives, 1–4 at a time: who is at each spot, by planned shift. */
  spotPlan?: Map<number, Map<CourtSpot, string>> | null;
}

/** One group covering all five spots, used for a coach's own plan. */
export const CUSTOM_GROUP: PositionGroup = { key: "all", label: "On court", one: "Player", short: "", spots: [1, 2, 3, 4, 5] };

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
const sortNames = (names: string[]) => [...names].sort(byName);

/** 17.5 -> "17:30" */
export function formatClock(minutes: number): string {
  const totalSeconds = Math.max(0, Math.round(minutes * 60));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** 17.5 -> "17.5", 20 -> "20" */
export function formatMinutes(minutes: number): string {
  return String(Math.round(minutes * 100) / 100);
}

/** Every `size` players in a row around the circle (the windows that will share the court). */
function circularWindows<T>(queue: T[], size: number): T[][] {
  if (queue.length <= size) return [queue];
  return queue.map((_, start) => Array.from({ length: size }, (_, j) => queue[(start + j) % queue.length]));
}

/** No two guards tagged the same position may be on together (a 1 always plays next to a 2). */
export function guardWindowOk(window: BasketballPlayer[]): boolean {
  const tagged = window.filter(p => p.position === "1" || p.position === "2");
  if (tagged.length < 2) return true;
  return tagged.some(p => p.position === "1") && tagged.some(p => p.position === "2");
}

/** Every front-court group needs at least one Big. */
export function frontWindowOk(window: BasketballPlayer[]): boolean {
  return window.some(p => p.big);
}

/** The order rule for a group's queue, if it has one. */
function windowRule(group: PositionGroup): ((w: BasketballPlayer[]) => boolean) | null {
  if (group.key === "guard") return guardWindowOk;
  if (group.key === "front") return frontWindowOk;
  return null;
}

export function queueIsValid(queue: BasketballPlayer[], size: number, ok: (w: BasketballPlayer[]) => boolean): boolean {
  return circularWindows(queue, size).every(ok);
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Finds a random circular order where every window passes `ok`, by
 * backtracking (rosters are small). Returns null if there is none.
 */
export function arrangeQueue(
  players: BasketballPlayer[],
  size: number,
  ok: (w: BasketballPlayer[]) => boolean,
  random: () => number = Math.random,
): BasketballPlayer[] | null {
  const pool = shuffled(players, random);
  if (pool.length <= size) return ok(pool) ? pool : null;
  const order: BasketballPlayer[] = [];
  const used = new Array(pool.length).fill(false);
  let steps = 0;

  const place = (): boolean => {
    if (++steps > 200_000) return false;
    if (order.length === pool.length) {
      // Check the windows that wrap around the end of the circle.
      for (let start = pool.length - size + 1; start < pool.length; start++) {
        if (!ok(Array.from({ length: size }, (_, j) => order[(start + j) % order.length]))) return false;
      }
      return true;
    }
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      order.push(pool[i]);
      used[i] = true;
      const fullWindow = order.length >= size ? order.slice(order.length - size) : null;
      if ((!fullWindow || ok(fullWindow)) && place()) return true;
      order.pop();
      used[i] = false;
    }
    return false;
  };

  return place() ? order : null;
}

/** Players with their role resolved for the settings' layout. */
export function withLayoutRoles(players: BasketballPlayer[], settings: Pick<BasketballSettings, "groupLayout">): BasketballPlayer[] {
  return players.map((p) => ({ ...p, role: roleIn(settings.groupLayout, p) }));
}

/** A fresh random starting order (all groups) that follows the 1/2 and Big rules where possible. */
export function reshuffleStartingOrder(
  players: BasketballPlayer[],
  settings: BasketballSettings,
  absentIds: string[] = [],
  random: () => number = Math.random,
): string[] {
  const absent = new Set(absentIds);
  const all = withLayoutRoles(players, settings);
  const present = all.filter(p => !absent.has(p.id));
  const order: BasketballPlayer[] = [];
  for (const group of groupsFor(settings)) {
    const members = present.filter(p => p.role === group.key);
    const rule = windowRule(group);
    order.push(...((rule && arrangeQueue(members, group.spots.length, rule, random)) || shuffled(members, random)));
  }
  // Absent players keep a place at the end so they slot back in when they return.
  return [...order, ...all.filter(p => absent.has(p.id))].map(p => p.id);
}

function ordered(players: BasketballPlayer[], order: string[] | undefined): BasketballPlayer[] {
  const rank = new Map((order ?? []).map((id, i) => [id, i]));
  return players
    .map((p, rosterIndex) => ({ p, key: rank.get(p.id) ?? order?.length ?? 0, rosterIndex }))
    .sort((a, b) => a.key - b.key || a.rosterIndex - b.rosterIndex)
    .map(x => x.p);
}

function validSettings(s: BasketballSettings): string | null {
  const nums = [s.halfMinutes, s.shiftMinutes, s.guardSpots, s.frontSpots, s.flexShifts];
  if (nums.some(n => !Number.isFinite(n))) return "Game settings must all be numbers.";
  if (s.halfMinutes <= 0 || s.shiftMinutes <= 0) return "Period length and shift length must be more than 0.";
  if (s.shiftMinutes > s.halfMinutes) return "Shift length can't be longer than a period.";
  if (s.halfMinutes / s.shiftMinutes > 60) return "That's more than 60 shifts a period. Use a longer shift.";
  if (s.guardSpots < 0 || s.frontSpots < 0 || s.guardSpots + s.frontSpots < 1) return "There must be at least one spot on court.";
  if (s.flexShifts < 0) return "Flex shifts can't be negative.";
  if (s.flexMinutes && !(s.flexMinutes > 0 && s.flexMinutes < s.halfMinutes)) return "The flex time has to be shorter than a period.";
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const article = (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);
const nameList = (ps: { name: string }[]) =>
  ps.length <= 2 ? ps.map(p => p.name).join(" and ") : `${ps.slice(0, -1).map(p => p.name).join(", ")} and ${ps[ps.length - 1].name}`;

/**
 * The order the spots sub in, 1–4 at a time with the coach's fives. Neither the
 * two guards (1, 2) nor the two bigs (4, 5) are next to each other, around the
 * circle too, so with 10 players two at a time never changes both.
 */
export const SPOT_TURNS: CourtSpot[] = [1, 4, 2, 5, 3];

const SPOT_ORDERS: CourtSpot[][] = (() => {
  const all = (left: CourtSpot[]): CourtSpot[][] => (left.length < 2 ? [left] : left.flatMap((x) => all(left.filter((y) => y !== x)).map((rest) => [x, ...rest])));
  return [SPOT_TURNS, ...all(SPOT_TURNS).slice(1)];
})();
const turnsFound = new Map<string, CourtSpot[]>();

type SpotSettings = Pick<BasketballSettings, "groupLayout" | "guardSpots" | "frontSpots" | "subSize">;

/**
 * With other than 10 here the queue doesn't come out even with the spots, so
 * players drift to other spots. This finds the order of spots that keeps them
 * in their own group most, by playing it out. `order` is the five on court
 * (`at`: where), then the bench.
 */
export function spotTurns(order: string[], at: Record<string, CourtSpot>, homes: Record<string, CourtSpot>, players: BasketballPlayer[], settings: SpotSettings): CourtSpot[] {
  const n = order.length;
  const size = Math.min(Math.floor(settings.subSize ?? 2), 5, n - 5);
  if (size < 1 || order.slice(0, 5).some((id) => !at[id])) return SPOT_TURNS;
  const groups = groupsFor(settings);
  const groupAt = (spot: CourtSpot) => groups.find((g) => g.spots.includes(spot))?.key;
  const role = new Map(players.map((p) => [p.id, roleIn(settings.groupLayout, p)]));
  const own = new Map(order.map((id) => [id, homes[id] ? groupAt(homes[id]) : role.get(id)]));
  // Only who plays where matters, so the same shape of lineup is worked out once.
  const key = JSON.stringify([size, groups.map((g) => g.spots), order.map((id) => [at[id] ?? 0, homes[id] ?? own.get(id)])]);
  const known = turnsFound.get(key);
  if (known) return known;
  let best = SPOT_TURNS;
  let least = Infinity;
  for (const turns of SPOT_ORDERS) {
    const queue = queueByTurn(order, at, homes, turns);
    let spots = new Map(queue.slice(0, 5).map((id) => [id, at[id]]));
    let cost = 0;
    let start = 0;
    for (let sub = 1; sub <= 24 && cost < least; sub++) {
      // As the game moves (subSplit): `size` a sub, one fewer once a lap when that keeps minutes even.
      start += size - lapSlide(sub, size, { queue: n, spots: 5 });
      const on = Array.from({ length: 5 }, (_, j) => queue[(start + j) % n]);
      const pairs = tradeSpots([...spots.keys()].filter((id) => !on.includes(id)), on.filter((id) => !spots.has(id)), (id) => spots.get(id), homes, players, settings);
      const changed = pairs.map((p) => spots.get(p.out)!);
      if (changed.includes(1) && changed.includes(2)) cost += 10;
      if (changed.includes(4) && changed.includes(5)) cost += 10;
      const next = new Map([...spots].filter(([id]) => on.includes(id)));
      for (const p of pairs) next.set(p.in, spots.get(p.out)!);
      spots = next;
      for (const [id, spot] of spots) cost += own.get(id) !== groupAt(spot) ? 10 : homes[id] && homes[id] !== spot ? 1 : 0;
    }
    if (cost < least) [best, least] = [turns, cost];
  }
  turnsFound.set(key, best);
  return best;
}

function queueByTurn(order: string[], at: Record<string, CourtSpot>, homes: Record<string, CourtSpot>, turns: CourtSpot[]): string[] {
  const turn = (spot: CourtSpot | undefined) => (spot ? turns.indexOf(spot) : turns.length);
  return [
    ...order.slice(0, 5).sort((a, b) => turn(at[a]) - turn(at[b])),
    ...order.slice(5).sort((a, b) => turn(homes[a]) - turn(homes[b])),
  ];
}

/** The coach's fives as one queue for 1–4 at a time: the starters by turn, then the second five by turn, then the extras. */
export function turnOrder(order: string[], homes: Record<string, CourtSpot>, players: BasketballPlayer[], settings: SpotSettings): string[] {
  return queueByTurn(order, homes, homes, spotTurns(order, homes, homes, players, settings));
}

/**
 * Who goes in for whom, spot by spot: the player whose own spot it is, else
 * one from the same group (a guard for a guard), else whoever is next.
 * `at` is where the players coming out are standing.
 */
export function tradeSpots(
  comingOut: string[],
  ins: string[],
  at: (id: string) => CourtSpot | undefined,
  homes: Record<string, CourtSpot>,
  players: BasketballPlayer[],
  settings: Pick<BasketballSettings, "groupLayout" | "guardSpots" | "frontSpots">,
): { in: string; out: string }[] {
  const groups = groupsFor(settings);
  const groupAt = (spot: CourtSpot | undefined) => groups.find((g) => spot && g.spots.includes(spot))?.key;
  const byId = new Map(players.map((p) => [p.id, p]));
  const groupOf = (id: string) => {
    const p = byId.get(id);
    return homes[id] ? groupAt(homes[id]) : p && roleIn(settings.groupLayout, p);
  };
  // By spot, so the plan and the court display always agree.
  const outs = [...comingOut].sort((a, b) => (at(a) ?? 9) - (at(b) ?? 9));
  const left = [...ins];
  const inFor = new Map<string, string>();
  const match = (ok: (id: string, spot: CourtSpot | undefined) => boolean) => {
    for (const out of outs) {
      if (inFor.has(out)) continue;
      const i = left.findIndex((id) => ok(id, at(out)));
      if (i >= 0) inFor.set(out, left.splice(i, 1)[0]);
    }
  };
  match((id, spot) => !!spot && homes[id] === spot);
  match((id, spot) => !!spot && groupOf(id) === groupAt(spot));
  match(() => true);
  return outs.flatMap((out) => (inFor.has(out) ? [{ in: inFor.get(out)!, out }] : []));
}

/**
 * The starting queues by group, after moving players from a group with extras
 * into a group that's short (with a warning). Shared by the sheet and the live game.
 */
export function startingQueues(input: RotationInput): {
  groups: PositionGroup[];
  queues: BasketballPlayer[][];
  spots: number[];
  present: BasketballPlayer[];
  playingAs: Map<string, string>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const groups = groupsFor(input.settings);
  const absent = new Set(input.absentIds ?? []);
  const present = withLayoutRoles(input.players, input.settings).filter(p => !absent.has(p.id) && p.name.trim());
  const order = input.order ?? [...(input.guardOrder ?? []), ...(input.frontOrder ?? [])];
  if (input.homes) {
    if (present.length < 5) warnings.push(`Only ${present.length} players here for 5 spots, so the team plays short-handed.`);
    let queue = ordered(present, order);
    if (Math.floor(input.settings.subSize ?? 2) < MAX_SUB_SIZE) {
      const byId = new Map(queue.map(p => [p.id, p]));
      queue = turnOrder(queue.map(p => p.id), input.homes, queue, input.settings).map(id => byId.get(id)!);
    }
    return { groups: [CUSTOM_GROUP], queues: [queue], spots: [Math.min(5, present.length)], present, playingAs: new Map(), warnings };
  }
  const queues = groups.map(g => ordered(present.filter(p => p.role === g.key), order));
  const here = queues.map(q => q.length);
  const playingAs = new Map<string, string>();

  groups.forEach((group, gi) => {
    const needed = group.spots.length;
    const moved: { player: BasketballPlayer; from: PositionGroup }[] = [];
    while (queues[gi].length < needed) {
      // Take from whichever group has the most to spare.
      let donor = -1;
      for (let j = 0; j < groups.length; j++) {
        if (j === gi) continue;
        const spare = queues[j].length - groups[j].spots.length;
        if (spare > 0 && (donor < 0 || spare > queues[donor].length - groups[donor].spots.length)) donor = j;
      }
      if (donor < 0) break;
      const wantsBig = group.spots.includes(5) && !group.spots.includes(1);
      const pool = [...queues[donor]].reverse();
      const pick = pool.find(p => (wantsBig ? !!p.big : !p.big)) ?? pool[0];
      queues[donor] = queues[donor].filter(p => p !== pick);
      queues[gi] = [...queues[gi], pick];
      playingAs.set(pick.id, group.one);
      moved.push({ player: pick, from: groups[donor] });
    }
    if (moved.length > 0) {
      const verb = moved.length === 1 ? "fills" : "fill";
      const fromLabel = moved[0].from.one;
      warnings.push(here[gi] === 0
        ? `Nobody here is set as ${article(group.one)}, so ${nameList(moved.map(m => m.player))} (${fromLabel}) ${verb} in at ${group.one.toLowerCase()}. Set each player's role to fix this.`
        : `Only ${plural(here[gi], group.one.toLowerCase())} here, so ${nameList(moved.map(m => m.player))} (${fromLabel}) ${verb} in at ${group.one.toLowerCase()}.`);
    }
  });

  const spots = groups.map((g, i) => Math.min(g.spots.length, queues[i].length));
  const totalSpots = groups.reduce((n, g) => n + g.spots.length, 0);
  const filled = spots.reduce((a, b) => a + b, 0);
  if (filled < totalSpots) {
    warnings.push(`Only ${present.length} players here for ${totalSpots} spots, so the team plays short-handed.`);
  }
  return { groups, queues, spots, present, playingAs, warnings };
}

export function buildRotation(input: RotationInput): RotationResult {
  const warnings: string[] = [];
  const settings = {
    ...input.settings,
    guardSpots: Math.floor(input.settings.guardSpots),
    frontSpots: Math.floor(input.settings.frontSpots),
    flexShifts: Math.floor(input.settings.flexShifts),
  };
  const custom = !!input.customShifts && input.customShifts.length > 0;
  const empty: RotationResult = { groups: groupsFor(settings), halves: [], minutes: [], flexSuggestion: [], flexSuggestionIds: [], warnings, queues: {}, custom, homes: input.homes ?? input.starterSpots ?? null };

  const settingsError = validSettings(settings);
  if (settingsError) {
    warnings.push(settingsError);
    return empty;
  }
  const start = startingQueues({ ...input, settings });
  if (start.present.length === 0) {
    warnings.push("No players are marked present.");
    return empty;
  }
  const { present } = start;
  const groups = custom ? [CUSTOM_GROUP] : start.groups;
  const queues = custom ? [] : start.queues;
  const spots = custom ? [] : start.spots;
  const playingAs = custom ? new Map<string, string>() : start.playingAs;
  if (!custom) warnings.push(...start.warnings);

  if (!custom) groups.forEach((group, gi) => {
    const rule = windowRule(group);
    if (!rule || spots[gi] < 1) return;
    if (group.key === "guard") {
      if (spots[gi] >= 2 && !queueIsValid(queues[gi], spots[gi], rule)) {
        const fixable = arrangeQueue(queues[gi], spots[gi], rule) !== null;
        warnings.push(fixable
          ? "In this guard order, two guards tagged the same position end up on court together. Reshuffle or drag to fix it."
          : "The guards' 1/2 tags can't alternate with this group, so some shifts pair two of the same position.");
      }
    } else if (queues[gi].some(p => p.big) && !queueIsValid(queues[gi], spots[gi], rule)) {
      const fixable = arrangeQueue(queues[gi], spots[gi], rule) !== null;
      warnings.push(fixable
        ? "In this front-court order, some shifts have no Big on court. Reshuffle or drag to fix it."
        : `Not enough Bigs to put one in every group of ${spots[gi]}, so some shifts have no Big on court.`);
    }
  });

  // Shifts and the clock. A half that doesn't divide evenly ends with a shorter shift.
  const periods = periodsOf(settings);
  const slots = shiftSlots(settings);
  const totalShifts = slots.length;
  const remainder = settings.halfMinutes - Math.floor(settings.halfMinutes / settings.shiftMinutes + 1e-9) * settings.shiftMinutes;
  if (remainder > 1e-6) {
    const unit = periods === 4 ? "quarter" : "half";
    const which = !settings.flexMinutes ? `each ${unit}` : periods === 4 ? "each quarter before the last" : "the 1st half";
    warnings.push(`${formatMinutes(settings.halfMinutes)}-minute ${unit === "half" ? "halves" : "quarters"} don't split evenly into ${formatMinutes(settings.shiftMinutes)}-minute shifts, so ${which} ends with a ${formatMinutes(remainder)}-minute shift.`);
  }
  if (!settings.flexMinutes && settings.flexShifts > totalShifts) warnings.push("There are more flex shifts than shifts in the game.");
  const flexShifts = slots.filter(x => x.flex).length;
  const firstFlex = totalShifts - flexShifts;

  const name = new Map(present.map(p => [p.id, p.name]));
  const names = (ids: string[]) => sortNames(ids.map(id => name.get(id) ?? id));
  const windowAt = (queue: BasketballPlayer[], n: number, at: number) =>
    queue.length <= n ? queue.map(p => p.id) : Array.from({ length: n }, (_, j) => queue[(at + j) % queue.length].id);

  // How far each queue's on-court window has moved by each shift.
  const subSize = Math.floor(settings.subSize ?? 2);
  const sizes = queues.map((q, i) => ({ queue: q.length, spots: spots[i] }));
  const most = subSplit(1, MAX_SUB_SIZE, sizes).reduce((a, b) => a + b, 0);
  if (custom) {
    // The coach's plan: check it covers the game and only uses players who are here.
    const planned = totalShifts - flexShifts;
    const shifts = input.customShifts!;
    if (shifts.length !== planned) {
      warnings.push(`This plan has ${plural(shifts.length, "shift")} but the game has ${planned} before the flex; ${shifts.length < planned ? "the last planned group stays on for the rest" : "the extra shifts are left off"}.`);
    }
    const here = new Set(present.map(p => p.id));
    const missing = [...new Set(shifts.flat().filter(id => !here.has(id)))];
    if (missing.length) warnings.push(`The plan uses ${plural(missing.length, "player")} who ${missing.length === 1 ? "isn't" : "aren't"} here today.`);
  } else if (subSize < MIN_SUB_SIZE || subSize > MAX_SUB_SIZE) {
    warnings.push(`Subs at a time must be ${MIN_SUB_SIZE} to ${MAX_SUB_SIZE}.`);
  } else if (subSize > most && most > 0) {
    warnings.push(`Only ${plural(most, "player")} can sub at once with this group, so subs are ${most} at a time.`);
  }
  const starts: number[][] = [queues.map(() => 0)];
  for (let shift = 1; shift < totalShifts; shift++) {
    const split = subSplit(shift, subSize, sizes, !!input.homes && !custom && subSize < MAX_SUB_SIZE);
    starts.push(starts[shift - 1].map((s, i) => s + split[i]));
  }

  // The coach's closing group, if picked ahead of time.
  const flexPick = (before: Set<string> | undefined): RotationRow["pick"] => {
    const here = new Set(present.map(p => p.id));
    const ids = [...new Set(input.flexIds ?? [])].filter(id => here.has(id)).slice(0, 5);
    if (ids.length === 0) return null;
    return {
      ids,
      names: names(ids),
      in: names(ids.filter(id => !before?.has(id))),
      out: names([...(before ?? [])].filter(id => !ids.includes(id))),
    };
  };
  const halves: RotationResult["halves"] = Array.from({ length: periods }, (_, i) => ({ half: i + 1, rows: [] }));
  const onCourtByShift: Set<string>[] = [];
  let previous: Set<string> | null = null;
  for (let shift = 0; shift < totalShifts; shift++) {
    const { period: half, flex, startMin: elapsed, minutes: length } = slots[shift];
    const presentIds = new Set(present.map(p => p.id));
    const byGroup = custom
      ? [(input.customShifts![Math.min(shift, input.customShifts!.length - 1)] ?? []).filter(id => presentIds.has(id))]
      : queues.map((q, i) => windowAt(q, spots[i], starts[shift][i]));
    const on = new Set(byGroup.flat());
    onCourtByShift.push(on);
    const bench = present.filter(p => !on.has(p.id)).map(p => p.id);
    halves[half - 1].rows.push({
      shift,
      half,
      clock: formatClock(settings.halfMinutes - elapsed),
      minutes: length,
      flex,
      groups: groups.map((g, i) => ({ key: g.key, label: g.label, ids: flex ? [] : byGroup[i], names: flex ? [] : names(byGroup[i]) })),
      bench: flex ? [] : names(bench),
      in: flex || !previous ? [] : names([...on].filter(id => !previous!.has(id))),
      out: flex || !previous ? [] : names([...previous].filter(id => !on.has(id))),
      ...(flex ? { pick: shift === firstFlex ? flexPick(onCourtByShift[shift - 1]) : null } : {}),
    });
    previous = on;
  }

  // The coach's fives, 1–4 at a time: whoever comes in takes the spot of whoever they're in for.
  let spotPlan: RotationResult["spotPlan"] = null;
  if (!custom && input.homes && subSize < MAX_SUB_SIZE) {
    spotPlan = new Map();
    let at = new Map<string, CourtSpot>();
    for (const row of halves.flatMap(h => h.rows)) {
      if (row.flex) continue;
      const on = row.groups.flatMap(g => g.ids);
      if (at.size === 0) at = new Map(stickySpots([{ ids: on, spots: CUSTOM_GROUP.spots }], present, null, input.homes).flatMap(x => (x.spot ? [[x.id, x.spot]] : [])));
      const pairs = tradeSpots([...at.keys()].filter(id => !on.includes(id)), on.filter(id => !at.has(id)), id => at.get(id), input.homes, present, settings);
      const next = new Map([...at].filter(([id]) => on.includes(id)));
      for (const p of pairs) next.set(p.in, at.get(p.out)!);
      at = next;
      spotPlan.set(row.shift, new Map([...at].map(([id, spot]) => [spot, id])));
    }
  }

  const lengthOf = (shift: number) => slots[shift].minutes;
  const describe = (shift: number) =>
    `${periodName(slots[shift].period, periods)} ${formatClock(settings.halfMinutes - slots[shift].startMin)}`;
  const roleLabel = new Map([...groupsFor(settings), ...groups].map(g => [g.key, g.one]));

  // Pairing rules: say where the plan breaks one (never silently).
  if (hasPairingRules(input.pairing)) {
    const here = new Set(present.map(p => p.id));
    const broken = new Map<string, { text: string; at: string[] }>();
    for (const row of halves.flatMap(h => h.rows)) {
      if (row.flex) continue;
      const five = row.groups.flatMap(g => g.ids);
      for (const problem of pairingProblems(five, input.pairing, here, id => name.get(id) ?? id)) {
        const entry = broken.get(problem.key) ?? { text: problem.text, at: [] };
        entry.at.push(describe(row.shift));
        broken.set(problem.key, entry);
      }
    }
    for (const { text, at } of broken.values()) {
      warnings.push(`Pairing rule broken: ${text} in ${plural(at.length, "shift")} (${at.slice(0, 3).join(", ")}${at.length > 3 ? ", …" : ""}). ${input.homes ? "Trade players between the fives to fix it." : "Try Fix order for rules."}`);
    }
  }

  // Home spots: say where the rotation puts someone more than a step from theirs (never silently).
  if (!custom) {
    const gameHomes = input.homes ?? input.starterSpots ?? null;
    const far: { at: string; note: string }[] = [];
    let before: Map<string, CourtSpot> | null = null;
    for (const row of halves.flatMap(h => h.rows)) {
      if (row.flex) continue;
      // The fives 1–4 at a time: where the spot-by-spot plan stands them (spotPlan), not a fresh placement.
      const planned = spotPlan?.get(row.shift);
      const placed: { spots: { spot: CourtSpot | null; id: string }[] } | null = planned
        ? { spots: [...planned].map(([spot, id]) => ({ spot, id })) }
        : courtPlacement(groups.map((g, i) => ({ ids: row.groups[i]?.ids ?? [], spots: g.spots })), present, before, gameHomes);
      if (!placed) break;
      before = new Map(placed.spots.flatMap(x => (x.spot ? [[x.id, x.spot] as [string, CourtSpot]] : [])));
      // By the home spot saved with the player, wherever the standing came from (the two fives place
      // everyone exactly, so the rule itself reports nobody). Not a starter standing where the coach put them.
      const ownHome = (id: string) => asCourtSpot(present.find(p => p.id === id)?.position);
      const standing = placed.spots.flatMap(x => (x.spot && input.starterSpots?.[x.id] !== x.spot ? [{ id: x.id, home: null, spot: x.spot, stepsOver: 0 }] : []));
      for (const x of ownOutOfRange(standing, ownHome)) far.push({ at: describe(row.shift), note: outOfRangeNote(x, id => name.get(id) ?? id) });
    }
    if (far.length) {
      const shiftCount = new Set(far.map(x => x.at)).size;
      warnings.push(`Home spots: in ${plural(shiftCount, "shift")} someone plays more than one spot from home (first: ${far[0].at}, ${far[0].note}). ${input.homes ? "Trade players between the fives" : "Change the starting order"} or a home spot to fix it.`);
    }
  }

  const minutes: MinutesLine[] = present.map(p => {
    let played = 0;
    let longestSit = 0;
    let longestSitFrom: string | null = null;
    let sit = 0;
    let sitStart = 0;
    for (let shift = 0; shift < firstFlex; shift++) {
      if (onCourtByShift[shift].has(p.id)) {
        played += lengthOf(shift);
        sit = 0;
      } else {
        if (sit === 0) sitStart = shift;
        sit += lengthOf(shift);
        if (sit > longestSit + 1e-9) {
          longestSit = sit;
          longestSitFrom = describe(sitStart);
        }
      }
    }
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      roleLabel: roleLabel.get(p.role) ?? p.role,
      big: !!p.big,
      playingAs: playingAs.get(p.id) ?? null,
      minutes: played,
      longestSit,
      longestSitFrom,
    };
  }).sort((a, b) => b.minutes - a.minutes || byName(a.name, b.name));

  const longestSit = Math.max(0, ...minutes.map(m => m.longestSit));
  if (longestSit > 3 * settings.shiftMinutes + 1e-9) {
    warnings.push(`Some players sit ${formatClock(longestSit)} in a row. Shorter shifts or more subs at a time spread the minutes more evenly.`);
  }

  let flexSuggestion: string[] = [];
  let flexSuggestionIds: string[] = [];
  if (flexShifts > 0 && firstFlex > 0 && minutes.length > 0) {
    const fewest = Math.min(...minutes.map(m => m.minutes));
    const picks = new Set(minutes.filter(m => Math.abs(m.minutes - fewest) < 1e-9).map(m => m.id));
    if (firstFlex >= 2) {
      for (const p of present) {
        if (!onCourtByShift[firstFlex - 1].has(p.id) && !onCourtByShift[firstFlex - 2].has(p.id)) picks.add(p.id);
      }
    }
    flexSuggestion = names([...picks]);
    flexSuggestionIds = [...picks];
  }

  return {
    groups,
    halves,
    minutes,
    flexSuggestion,
    flexSuggestionIds,
    warnings,
    queues: custom ? {} : Object.fromEntries(groups.map((g, i) => [g.key, queues[i].map(p => p.id)])),
    custom,
    homes: input.homes ?? input.starterSpots ?? null,
    spotPlan,
  };
}

/** Player ids in starting order: saved order first, then anyone new in roster order. */
export function startingOrder(players: BasketballPlayer[], order: string[] | undefined): string[] {
  return ordered(players, order).map(p => p.id);
}

/**
 * Put one group's on-court players on its spots. A guard tagged 1 or 2 takes
 * that spot when the group has it; Bigs take the group's highest spots (the 5,
 * then the 4) and everyone else the lowest (a non-Big at the 3 in the front
 * court). Ties go by name.
 */
function placeGroup(
  ids: string[],
  groupSpots: CourtSpot[],
  byId: Map<string, BasketballPlayer>,
  taken: Map<CourtSpot, string>,
): string[] {
  const name = (id: string) => byId.get(id)?.name ?? id;
  const free = () => groupSpots.filter(s => !taken.has(s));
  const left: string[] = [];
  // Tagged guards first, to their spot.
  const tagged = ids.filter(id => {
    const tag = byId.get(id)?.position;
    return tag && groupSpots.includes(Number(tag) as CourtSpot);
  }).sort((a, b) => name(a).localeCompare(name(b)));
  for (const id of tagged) {
    const spot = Number(byId.get(id)!.position) as CourtSpot;
    if (!taken.has(spot)) taken.set(spot, id);
    else left.push(id);
  }
  const rest = [...left, ...ids.filter(id => !tagged.includes(id))];
  const bigs = rest.filter(id => byId.get(id)?.big).sort((a, b) => name(a).localeCompare(name(b)));
  const others = rest.filter(id => !byId.get(id)?.big).sort((a, b) => name(a).localeCompare(name(b)));
  // Reserve the lowest spot for a non-Big when there is one; Bigs fill from the top.
  const unplaced: string[] = [];
  const lowFirst = (id: string) => {
    const spot = free()[0];
    if (spot) taken.set(spot, id);
    else unplaced.push(id);
  };
  const highFirst = (id: string) => {
    const f = free();
    const spot = f[f.length - 1];
    if (spot) taken.set(spot, id);
    else unplaced.push(id);
  };
  if (others.length) lowFirst(others.shift()!);
  for (const id of bigs) highFirst(id);
  for (const id of others) lowFirst(id);
  return unplaced;
}

/**
 * Put on-court players on the 1–5 spots, group by group. With the Guards /
 * Front layout: guards at the 1 and 2 (by their tag), a non-Big at the 3 and
 * Bigs at the 5 then 4. Players without a spot (odd spot counts) come last
 * with `spot: null`.
 */
export function assignSpots(
  onCourt: { ids: string[]; spots: CourtSpot[] }[],
  players: BasketballPlayer[],
): { spot: CourtSpot | null; id: string }[] {
  return stickySpots(onCourt, players, null);
}

/**
 * Like assignSpots, but players who were already on court keep the spot they
 * had (`previous`: player id → spot), then players with a spot of their own
 * (`homes`, set by the coach) take it if it's free, and the rest take the open
 * spots by the same rules. With one queue (the coach's fives), when nearly
 * everyone changes the new group's own spots come first and whoever stays on
 * fills the open one.
 */
export function stickySpots(
  onCourt: { ids: string[]; spots: CourtSpot[] }[],
  players: BasketballPlayer[],
  previous: Map<string, CourtSpot> | null,
  homes: Record<string, CourtSpot> | null = null,
): { spot: CourtSpot | null; id: string }[] {
  const byRule = courtPlacement(onCourt, players, previous, homes);
  if (byRule) return byRule.spots;
  const byId = new Map(players.map((p) => [p.id, p]));
  const taken = new Map<CourtSpot, string>();
  const all = onCourt.flatMap((g) => g.ids);
  const placed = new Set<string>();
  const claim = (ids: string[], spotOf: (id: string) => CourtSpot | undefined) => {
    for (const id of ids) {
      const spot = placed.has(id) ? undefined : spotOf(id);
      if (!spot || taken.has(spot)) continue;
      taken.set(spot, id);
      placed.add(id);
    }
  };
  const staying = all.filter((id) => previous?.has(id));
  if (homes && onCourt.length === 1 && staying.length <= 2) claim(all.filter((id) => !staying.includes(id)), (id) => homes[id]);
  claim(staying, (id) => previous?.get(id));
  if (homes) claim(all, (id) => homes[id]);
  const leftOver = onCourt.flatMap((g) => placeGroup(g.ids.filter((id) => !placed.has(id)), g.spots, byId, taken));
  // A group's own spots can be taken (the coach moved someone into one): any free spot, if there is one.
  const room = onCourt.reduce((n, g) => n + g.spots.length, 0) >= 5;
  const unplaced = leftOver.filter((id) => {
    const free = room ? ([1, 2, 3, 4, 5] as CourtSpot[]).find((s) => !taken.has(s)) : undefined;
    if (!free) return true;
    taken.set(free, id);
    return false;
  });
  const spots: { spot: CourtSpot | null; id: string }[] = ([1, 2, 3, 4, 5] as CourtSpot[])
    .filter((s) => taken.has(s))
    .map((s) => ({ spot: s, id: taken.get(s)! }));
  for (const id of unplaced) spots.push({ spot: null, id });
  return spots;
}

/**
 * The same five placed by the home-spot rule (lib/basketball-placement.ts):
 * each player at their home spot or the one next to it, with who had to go
 * further. Null when no player has a home spot of their own: then nothing
 * changes from before there were home spots, and stickySpots places them the
 * old way, the coach's spots for this game (`homes`) included.
 *
 * With home spots, a spot the coach gave a player in this game is exact, not
 * a home with a step of slack: a player standing at theirs keeps it while
 * they stay on court, whoever comes on (coachPins). A player coming back on
 * later goes by it as their home for the game.
 */
export function courtPlacement(
  onCourt: { ids: string[]; spots: CourtSpot[] }[],
  players: BasketballPlayer[],
  previous: Map<string, CourtSpot> | null = null,
  homes: Record<string, CourtSpot> | null = null,
): Placement | null {
  const byId = new Map(players.map((p) => [p.id, p]));
  const homeOf = (id: string) => asCourtSpot(homes?.[id]) ?? asCourtSpot(byId.get(id)?.position);
  const all = onCourt.flatMap((g) => g.ids);
  if (!anyOwnHome(players)) return null;
  const name = (id: string) => byId.get(id)?.name ?? id;
  // Ties as before: a group's non-Bigs take its lower spots, its Bigs the higher ones.
  const inOrder: PlacementPlayer[] = onCourt.flatMap((g) => {
    const others = g.ids.filter((id) => !byId.get(id)?.big).sort((a, b) => name(a).localeCompare(name(b)));
    const bigs = g.ids.filter((id) => byId.get(id)?.big).sort((a, b) => name(b).localeCompare(name(a)));
    return [...others, ...bigs].map((id) => ({ id, home: homeOf(id), groupSpots: g.spots }));
  });
  const room = onCourt.reduce((n, g) => n + g.spots.length, 0) >= 5;
  const spots = room ? undefined : [...new Set(onCourt.flatMap((g) => g.spots))];
  const staying = all.filter((id) => previous?.has(id));
  // The coach's fives, when nearly everyone changes: the new group's own spots are exact.
  const exact = homes && onCourt.length === 1 && staying.length <= 2
    ? Object.fromEntries(all.filter((id) => !staying.includes(id) && homes[id]).map((id) => [id, homes[id]]))
    : null;
  const was = previous ? Object.fromEntries(staying.map((id) => [id, previous.get(id)!])) : null;
  // Whoever stands where the coach put them stays there; the new group's own spots fit around them.
  const held = coachPins(all, homes, was);
  const heldSpots = new Set(Object.values(held));
  const pinned = { ...Object.fromEntries(Object.entries(exact ?? {}).filter(([id, spot]) => !(id in held) && !heldSpots.has(spot))), ...held };
  return placeFive({
    players: inOrder,
    spots,
    pinned,
    previous: was,
  });
}

/** Spot labels for a layout: "PG", "SG", … with the group initial for flexible spots. */
export const SPOT_CODES: Record<CourtSpot, string> = { 1: "PG", 2: "SG", 3: "SF", 4: "PF", 5: "C" };

/**
 * Each group's present players in starting order (no fill-ins), for the
 * starting-order lists. `reorder` gives back the combined order after one
 * group's list changes.
 */
export function groupedQueues(
  players: BasketballPlayer[],
  settings: BasketballSettings,
  order: string[],
  absentIds: string[],
): { group: PositionGroup; players: BasketballPlayer[] }[] {
  const absent = new Set(absentIds);
  const present = withLayoutRoles(players, settings).filter(p => !absent.has(p.id));
  return groupsFor(settings).map(group => ({ group, players: ordered(present.filter(p => p.role === group.key), order) }));
}

export function reorderGroup(
  queues: { players: BasketballPlayer[] }[],
  groupIndex: number,
  ids: string[],
  allOrder: string[],
): string[] {
  const next = queues.flatMap((q, i) => (i === groupIndex ? ids : q.players.map(p => p.id)));
  // Keep anyone not listed (absent players) after, in their old order.
  return [...next, ...allOrder.filter(id => !next.includes(id))];
}

/**
 * Each non-flex shift's spot → player id, carried forward so players who stay
 * on keep their spot (used by the game grid and the printed sheets).
 */
export function spotsByShift(result: RotationResult, players: BasketballPlayer[]): Map<number, Map<CourtSpot, string>> {
  if (result.spotPlan) return result.spotPlan;
  const map = new Map<number, Map<CourtSpot, string>>();
  let previous: Map<string, CourtSpot> | null = null;
  for (const row of result.halves.flatMap(h => h.rows)) {
    if (row.flex) continue;
    if (result.custom) {
      // The coach's plan says exactly who plays where.
      map.set(row.shift, new Map((row.groups[0]?.ids ?? []).slice(0, 5).map((id, i) => [(i + 1) as CourtSpot, id])));
      continue;
    }
    const spots = stickySpots(result.groups.map((g, i) => ({ ids: row.groups[i]?.ids ?? [], spots: g.spots })), players, previous, result.homes);
    const placed = spots.filter((x): x is { spot: CourtSpot; id: string } => x.spot !== null);
    previous = new Map(placed.map(x => [x.id, x.spot]));
    map.set(row.shift, new Map(placed.map(x => [x.spot, x.id])));
  }
  return map;
}

/** 2 = halves (default), 4 = quarters. */
export function periodsOf(settings: Pick<BasketballSettings, "periods">): number {
  return settings.periods === 4 ? 4 : 2;
}

/** How long a period is, overtimes (numbered after the last one) included. */
export function periodLength(settings: Pick<BasketballSettings, "periods" | "halfMinutes" | "overtimes">, period: number): number {
  return period <= periodsOf(settings) ? settings.halfMinutes : settings.overtimes?.[period - periodsOf(settings) - 1] ?? 0;
}

/** Game minutes before a period starts. One past the last period = the whole game. */
export function minutesBefore(settings: Pick<BasketballSettings, "periods" | "halfMinutes" | "overtimes">, period: number): number {
  let total = 0;
  for (let p = 1; p < period; p++) total += periodLength(settings, p);
  return total;
}

/** The whole game in minutes, overtimes included. */
export function gameLength(settings: Pick<BasketballSettings, "periods" | "halfMinutes" | "overtimes">): number {
  return minutesBefore(settings, periodsOf(settings) + (settings.overtimes?.length ?? 0) + 1);
}

/** "OT", "OT2", … */
export const overtimeName = (period: number, periods: number) => (period - periods > 1 ? `OT${period - periods}` : "OT");

/** One shift of the game: which period, when it starts, and how long it is. */
export interface ShiftSlot {
  period: number;
  /** Minutes into the period when it starts. */
  startMin: number;
  minutes: number;
  /** Left to the coach. */
  flex: boolean;
}

/**
 * Every shift of the game in order: the one schedule the rotation, the
 * printouts and the court display all use. Periods can differ: with
 * `flexMinutes` the last one is split evenly over the time before the flex
 * (never longer than the chosen shift, on whole 5 seconds), then the flex.
 */
export function shiftSlots(settings: BasketballSettings): ShiftSlot[] {
  const periods = periodsOf(settings);
  const length = settings.halfMinutes;
  const flexMin = settings.flexMinutes && settings.flexMinutes > 0 && settings.flexMinutes < length ? settings.flexMinutes : 0;
  const full = Math.floor(length / settings.shiftMinutes + 1e-9);
  const rest = length - full * settings.shiftMinutes;
  const normal = Array.from({ length: full }, () => settings.shiftMinutes);
  if (rest > 1e-6) normal.push(rest);

  const slots: ShiftSlot[] = [];
  const add = (period: number, lengths: number[]) => {
    let startMin = 0;
    for (const minutes of lengths) {
      slots.push({ period, startMin, minutes, flex: false });
      startMin += minutes;
    }
  };
  for (let period = 1; period <= periods; period++) {
    if (period < periods || !flexMin) {
      add(period, normal);
      continue;
    }
    const before = length - flexMin;
    const count = Math.max(1, Math.ceil(before / settings.shiftMinutes - 1e-6));
    const at = (i: number) => (i === count ? before : Math.round((before * 12 * i) / count) / 12);
    add(period, Array.from({ length: count }, (_, i) => at(i + 1) - at(i)));
    slots.push({ period, startMin: before, minutes: flexMin, flex: true });
  }
  if (!flexMin) {
    const flexShifts = Math.min(Math.floor(settings.flexShifts), slots.length);
    for (let i = slots.length - flexShifts; i < slots.length; i++) slots[i].flex = true;
  }
  // Overtime is the coach's call too: no planned subs.
  (settings.overtimes ?? []).forEach((minutes, i) => slots.push({ period: periods + 1 + i, startMin: 0, minutes, flex: true }));
  return slots;
}

/** "1st half" / "2nd half", or "Q1"–"Q4". */
export function periodName(period: number, periods: number): string {
  if (period > periods) return overtimeName(period, periods);
  if (periods === 4) return `Q${period}`;
  return period === 1 ? "1st half" : "2nd half";
}

/** "1H" / "2H", or "Q1"–"Q4" (tight spaces). */
export function periodShort(period: number, periods: number): string {
  if (period > periods) return overtimeName(period, periods);
  return periods === 4 ? `Q${period}` : `${period}H`;
}
