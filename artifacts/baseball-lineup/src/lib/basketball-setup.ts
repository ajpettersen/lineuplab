import type { BasketballPlayer, BasketballRole, BasketballSettings, CourtSpot, HomePosition, RotationInput } from "@/lib/basketball-rotation";
import type { TimeoutRule } from "@/lib/basketball-live";
import { fivesOrder, homeSpots, readSavedPlan, type Fives } from "@/lib/basketball-fives";
import { DEFAULT_FAIRNESS, type FairnessRule } from "@/lib/basketball-fairness";
import { DEFAULT_REBALANCE_RULES, type RebalanceRules } from "@/lib/basketball-rebalance";

// The team's Bench Sheet setup (GET /api/basketball-rotation), shared by the
// Bench Sheet page and the basketball court display.
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export const BASKETBALL_SETUP_KEY = ["basketball-rotation"] as const;

export interface SetupTags { role: BasketballRole; big: boolean; position: HomePosition | null }
export interface SetupPlayer extends SetupTags { id: number; name: string; number: number | null; tagged: boolean }
/** The Bench Sheet's default game day: who's out and the starting order across all groups. */
export interface SetupGameDay { absentIds: number[]; order: number[] }
export interface BasketballSetup {
  settings: BasketballSettings;
  players: SetupPlayer[];
  gameDay: SetupGameDay;
  /** Subs at a time for new game lineups; null = ask each time. */
  defaultSubSize: number | null;
  /** Rebalance limits, game format, pairing rules (missing keys = defaults). */
  rules: TeamRules;
  saved: boolean;
}

/** Team rules as saved (Settings → Rotation). Player ids are strings. */
export interface TeamRules {
  maxOnSec?: number;
  maxBenchSec?: number;
  minShareGapSec?: number;
  keepGroupBalance?: boolean;
  format?: { periods: 2 | 4; periodMinutes: number };
  neverTogether?: string[][];
  atLeastOne?: { label: string; ids: string[] }[];
  /** Timeouts each team usually gets (missing = not set). */
  timeouts?: TimeoutRule;
  /** Games with their own timeout rule, by game id. */
  gameTimeouts?: Record<string, TimeoutRule>;
  /** How even playing time and starts should be (missing = DEFAULT_FAIRNESS). */
  fairness?: FairnessRule;
  /** Players in the upper half; everyone else is the lower half. Only sent to coaches (partial access and up). */
  upperHalf?: string[];
}

/** The team's fairness targets with the default filled in. */
export function fairnessRule(rules: TeamRules | undefined): FairnessRule {
  return rules?.fairness ?? DEFAULT_FAIRNESS;
}

/** The timeouts each team gets in this game: its own rule, else the team's usual one, else null. */
export function timeoutRuleFor(rules: TeamRules | undefined, gameId: number | null): TimeoutRule | null {
  return (gameId ? rules?.gameTimeouts?.[String(gameId)] : undefined) ?? rules?.timeouts ?? null;
}

/** `usual` makes it the team's usual rule; otherwise it's this game's own (null = back to the usual). */
export async function saveTimeoutRule(gameId: number, rule: TimeoutRule | null, usual: boolean): Promise<void> {
  const r = await fetch(`${BASE}/api/basketball-games/${gameId}/timeouts`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rule, usual }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Couldn't save the timeouts (${r.status})`);
  }
}

/** The rebalance limits with defaults filled in. */
export function rebalanceRules(rules: TeamRules | undefined): RebalanceRules {
  return {
    maxOnSec: rules?.maxOnSec ?? DEFAULT_REBALANCE_RULES.maxOnSec,
    maxBenchSec: rules?.maxBenchSec ?? DEFAULT_REBALANCE_RULES.maxBenchSec,
    minShareGapSec: rules?.minShareGapSec ?? DEFAULT_REBALANCE_RULES.minShareGapSec,
    keepGroupBalance: rules?.keepGroupBalance ?? DEFAULT_REBALANCE_RULES.keepGroupBalance,
    neverTogether: rules?.neverTogether ?? [],
    atLeastOne: rules?.atLeastOne ?? [],
  };
}

export async function saveTeamRules(patch: { [K in keyof TeamRules]?: TeamRules[K] | null }): Promise<void> {
  const r = await fetch(`${BASE}/api/basketball-rotation/rules`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Couldn't save (${r.status})`);
  }
}

/** A game's own lineup (game page → Set Lineup). */
export interface GameLineup {
  absentIds: number[];
  /** Starting order across all position groups. */
  order: number[];
  subSize: number;
  /** This game only; null = the team's Bench Sheet setting. */
  shiftMinutes?: number | null;
  /** Shifts at the end left to the coach (0 = none); null = the team's setting. */
  flexShifts?: number | null;
  /**
   * The coach's own plan: per planned shift, player ids at spots 1–5. Just two
   * lists with five at a time = the coach's two fives (lib/basketball-fives.ts).
   * Null = generated.
   */
  customShifts?: number[][] | null;
  /** The flex at the end of the game: its length (null = whole shifts, see flexShifts) and who's picked for it. */
  flex?: GameFlex | null;
  /** Shifts the coach locked (lib/basketball-locks.ts). Missing = none. On save: left out = unchanged. */
  lockedShifts?: number[];
  /** Players the coach placed by hand in a shift of the plan. On save: left out = unchanged. */
  handMoves?: { shift: number; playerId: number }[];
  /**
   * Whose plan customShifts is. "own": the coach wrote it ("Follow my own
   * plan"). "app": the app's plan, saved because a shift was locked or changed
   * by hand; subs at a time and the starting order still apply around the locks.
   * Null with no plan. On save: left out = unchanged.
   */
  planSource?: "own" | "app" | null;
  /** When the saved lineup last changed, as the server gave it. Sent back with a save so the server can tell if it changed in between. */
  updatedAt?: string;
}

export interface GameFlex {
  minutes: number | null;
  ids: number[];
}

export const gameLineupKey = (gameId: number) => ["basketball-game-lineup", gameId] as const;

type Legacy = { order?: number[]; guardOrder?: number[]; frontOrder?: number[] };
const orderOf = (x: Legacy | null | undefined): number[] =>
  Array.isArray(x?.order) ? x!.order! : [...(x?.guardOrder ?? []), ...(x?.frontOrder ?? [])];

/**
 * The app keeps copies of fetched data on the device (offline support), so a
 * copy saved by an older version can come back in an older shape. These fill
 * in anything missing so the pages never crash on it; fresh data replaces it
 * as soon as the device is online.
 */
export function normalizeSetup(raw: BasketballSetup): BasketballSetup {
  const day = (raw?.gameDay ?? {}) as SetupGameDay & Legacy;
  return {
    ...raw,
    settings: {
      ...raw.settings,
      groupLayout: raw.settings?.groupLayout ?? "guards-front",
      // Halves or quarters (Settings → Rotation); the length is halfMinutes either way.
      periods: raw.rules?.format?.periods === 4 ? 4 : 2,
    },
    players: Array.isArray(raw.players) ? raw.players : [],
    gameDay: { absentIds: Array.isArray(day.absentIds) ? day.absentIds : [], order: orderOf(day) },
    defaultSubSize: raw.defaultSubSize === undefined ? 2 : raw.defaultSubSize,
    rules: raw.rules && typeof raw.rules === "object" ? raw.rules : {},
  };
}

export function normalizeLineup(raw: GameLineup | null): GameLineup | null {
  if (!raw) return null;
  const legacy = raw as GameLineup & Legacy;
  return {
    ...raw,
    absentIds: Array.isArray(raw.absentIds) ? raw.absentIds : [],
    order: orderOf(legacy),
    subSize: typeof raw.subSize === "number" ? raw.subSize : 2,
    customShifts: Array.isArray(raw.customShifts) && raw.customShifts.length ? raw.customShifts : null,
    flex: raw.flex && typeof raw.flex === "object" ? { minutes: raw.flex.minutes ?? null, ids: Array.isArray(raw.flex.ids) ? raw.flex.ids : [] } : null,
    lockedShifts: Array.isArray(raw.lockedShifts) ? raw.lockedShifts.filter((i) => Number.isInteger(i) && i >= 0) : [],
    handMoves: Array.isArray(raw.handMoves) ? raw.handMoves.filter((m) => !!m && Number.isInteger(m.shift) && m.shift >= 0 && Number.isInteger(m.playerId)) : [],
    planSource: Array.isArray(raw.customShifts) && raw.customShifts.length ? (raw.planSource === "app" ? "app" : "own") : null,
  };
}

export async function fetchGameLineup(gameId: number): Promise<GameLineup | null> {
  const r = await fetch(`${BASE}/api/basketball-games/${gameId}/lineup`);
  if (!r.ok) throw new Error(`GET /api/basketball-games/${gameId}/lineup failed (${r.status})`);
  return normalizeLineup(((await r.json()) as { lineup: GameLineup | null }).lineup);
}

/** The saved lineup changed (on another device) after this page read it, so the save was refused and nothing was stored. */
export class LineupChanged extends Error {
  /** The lineup as it stands on the server now. */
  readonly lineup: GameLineup | null;
  constructor(lineup: GameLineup | null) {
    super(LINEUP_CHANGED.description);
    this.name = "LineupChanged";
    this.lineup = lineup;
  }
}
export const LINEUP_CHANGED = { title: "This plan changed on another device", description: "Your change wasn't saved; make it again." } as const;

/** What a page needs of the query client to save a lineup (so this file doesn't depend on react-query). */
interface LineupCache {
  getQueryData: (key: readonly unknown[]) => unknown;
  setQueryData: (key: readonly unknown[], data: unknown) => unknown;
  cancelQueries: (filters: { queryKey: readonly unknown[] }) => Promise<void>;
}

/** The stamp to send with a save: the saved lineup's, null when the page read "none", undefined (no check) when it hasn't read yet. */
export function baseStamp(cached: unknown): string | null | undefined {
  if (cached === undefined) return undefined;
  if (cached === null) return null;
  const at = (cached as GameLineup).updatedAt;
  return typeof at === "string" && at ? at : undefined;
}

const saving = new Map<number, Promise<unknown>>();

/**
 * Save this game's lineup, unless it changed on another device since this page read it.
 *
 * The save says which saved lineup it was made on; the server refuses it (409) when that one has been replaced.
 * Then the page's copy becomes the server's and LineupChanged is thrown, so the caller can say so. When it is
 * stored, the page's copy becomes what was sent, with the new stamp, so the coach's next change is made on it.
 * Saves for one game go out one at a time, each on the stamp the one before came back with.
 */
export function saveGameLineup(cache: LineupCache, gameId: number, lineup: GameLineup): Promise<void> {
  const run = async (): Promise<void> => {
    const key = gameLineupKey(gameId);
    // A refetch still on its way would put an older copy back over what is about to be saved.
    await cache.cancelQueries({ queryKey: key });
    const { updatedAt: _stamp, ...fields } = lineup;
    const base = baseStamp(cache.getQueryData(key));
    const r = await fetch(`${BASE}/api/basketball-games/${gameId}/lineup`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(base === undefined ? fields : { ...fields, baseUpdatedAt: base }),
    });
    const body = (await r.json().catch(() => null)) as { error?: string; updatedAt?: string; lineup?: GameLineup | null } | null;
    if (r.status === 409 && body && "lineup" in body) {
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, body.lineup ?? null);
      throw new LineupChanged(body.lineup ?? null);
    }
    if (!r.ok) throw new Error(body?.error ?? `Couldn't save the lineup (${r.status})`);
    cache.setQueryData(key, typeof body?.updatedAt === "string" ? { ...fields, updatedAt: body.updatedAt } : fields);
  };
  const next = (saving.get(gameId) ?? Promise.resolve()).then(run, run);
  const settled = next.catch(() => undefined);
  saving.set(gameId, settled);
  void settled.then(() => {
    if (saving.get(gameId) === settled) saving.delete(gameId);
  });
  return next;
}

/** The game's saved plan, read by the one rule (readSavedPlan): two fives, starter spots, or a shift-by-shift plan. */
function savedPlan(setup: BasketballSetup, lineup: GameLineup | null | undefined) {
  const here = setup.players.filter((p) => !lineup?.absentIds.includes(p.id)).map((p) => String(p.id));
  return readSavedPlan(lineup ? { ...lineup, customShifts: lineup.customShifts?.map((shift) => shift.map(String)) ?? null } : null, (lineup?.order ?? []).map(String), here);
}

/** The coach's two fives for this game, or null when it's generated or follows a full plan. */
export function gameFives(setup: BasketballSetup, lineup: GameLineup | null | undefined): Fives | null {
  return savedPlan(setup, lineup).fives;
}

/** The spots the coach gave this game's starters (1–4 subs at a time), or null. */
export function gameStarterSpots(lineup: GameLineup | null | undefined): Record<string, CourtSpot> | null {
  // A one-shift plan with a lock or hand move on it is a plan, not starter spots.
  return readSavedPlan(lineup ? { ...lineup, customShifts: lineup.customShifts?.map((shift) => shift.map(String)) ?? null } : null, [], []).starterSpots;
}

/** True when the saved plan is the app's, kept because a shift was locked or changed by hand (not "Follow my own plan"). */
export function isPinnedPlan(setup: BasketballSetup, lineup: GameLineup | null | undefined): boolean {
  return lineup?.planSource === "app" && hasOwnPlan(setup, lineup);
}

/** True when the game follows a full shift-by-shift plan (the coach's own, or the app's pinned: see isPinnedPlan). */
export function hasOwnPlan(setup: BasketballSetup, lineup: GameLineup | null | undefined): boolean {
  return !!lineup?.customShifts?.length && !gameFives(setup, lineup) && !gameStarterSpots(lineup);
}

/**
 * The rotation inputs for a game: the team's roles and game settings, plus
 * the game's own lineup if it has one, else the Bench Sheet's game day and
 * the default subs at a time (2 when the team asks each time).
 */
export function gameRotationInput(setup: BasketballSetup, lineup: GameLineup | null): RotationInput {
  const day = lineup ?? setup.gameDay;
  const fives = gameFives(setup, lineup);
  return {
    players: rotationPlayers(setup),
    settings: {
      ...setup.settings,
      subSize: lineup?.subSize ?? setup.defaultSubSize ?? 2,
      shiftMinutes: lineup?.shiftMinutes ?? setup.settings.shiftMinutes,
      flexShifts: lineup?.flexShifts ?? setup.settings.flexShifts,
      flexMinutes: lineup?.flex?.minutes ?? null,
    },
    flexIds: lineup?.flex?.ids.length ? lineup.flex.ids.map(String) : null,
    order: fives ? fivesOrder(fives) : day.order.map(String),
    homes: fives ? homeSpots(fives) : null,
    starterSpots: gameStarterSpots(lineup),
    absentIds: day.absentIds.map(String),
    pairing: { neverTogether: setup.rules?.neverTogether ?? [], atLeastOne: setup.rules?.atLeastOne ?? [] },
    customShifts: lineup?.customShifts && hasOwnPlan(setup, lineup) ? lineup.customShifts.map((shift) => shift.map(String)) : null,
    // Only when there are some, so a game without locks starts exactly as before.
    ...(lineup?.lockedShifts?.length ? { lockedShifts: [...lineup.lockedShifts] } : {}),
    ...(lineup?.handMoves?.length ? { handMoves: lineup.handMoves.map((m) => ({ shift: m.shift, playerId: String(m.playerId) })) } : {}),
    ...(lineup?.planSource === "app" && hasOwnPlan(setup, lineup) ? { planSource: "app" as const } : {}),
  };
}

export async function fetchBasketballSetup(): Promise<BasketballSetup> {
  const r = await fetch(`${BASE}/api/basketball-rotation`);
  if (!r.ok) throw new Error(`GET /api/basketball-rotation failed (${r.status})`);
  return normalizeSetup((await r.json()) as BasketballSetup);
}

/** Setup players as the rotation sees them (string ids). */
export function rotationPlayers(setup: BasketballSetup): BasketballPlayer[] {
  return setup.players.map((p) => ({ id: String(p.id), name: p.name, role: p.role, big: p.big, position: p.position }));
}
