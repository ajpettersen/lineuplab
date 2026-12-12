// Locked shifts and "Rebalance" before the game (game page → Set Lineup).
//
// The coach can lock any planned shift: its five, spots included, then stay
// exactly as set. Rebalance reshuffles only the shifts that aren't locked, so
// minutes come out as even as they can over the whole game, inside the team's
// limits and the home-spot rule (lib/basketball-rebalance.ts does the choosing).
// The starting five are the coach's pick and are never changed.
//
// A lock is a shift number, counted from 0 in the order of shiftSlots (the
// same order as the plan's rows). A plan with a lock is saved whole, as a
// shift-by-shift plan (`customShifts`), with `lockedShifts` beside it.
//
// Locks can be added at any time after a lineup exists. The first lock on a
// generated plan "pins" it: the plan is saved exactly as it was on screen,
// spots included, marked as the app's plan (`planSource: "app"`), so it can
// be told from a plan the coach wrote ("own").
//
// The coach can also change one shift by hand (editShift): two players trade
// spots, or a player sitting that shift takes a spot. That shift is the
// coach's from then on: it locks, and the players placed are remembered in
// `handMoves` so the screen can show whose move it was after a reload.
//
// Every helper that changes something returns a PlanPatch: the four fields to
// save on the game's lineup. Nothing here saves or talks to the server.
//
// Pure functions, tested in test/basketball-locks.test.ts.
import { pairingProblems } from "./basketball-pairing.ts";
import { homeSpotOf } from "./basketball-placement.ts";
import { rebalance, type RebalanceResult, type RebalanceRules } from "./basketball-rebalance.ts";
import {
  buildRotation, groupsFor, minutesBefore, periodsOf, shiftSlots, spotsByShift, startingQueues, withLayoutRoles,
  type BasketballSettings, type CourtSpot, type RotationInput,
} from "./basketball-rotation.ts";
import { minuteTargets } from "./basketball-targets.ts";

/** The shift numbers a lock can be on: every planned shift (the flex and overtime are the coach's anyway). */
export function lockableShifts(settings: BasketballSettings): number[] {
  return shiftSlots(settings).flatMap((slot, i) => (slot.flex ? [] : [i]));
}

/** Saved locks made safe: whole numbers, planned shifts only, each once, in order. */
export function cleanLocks(settings: BasketballSettings, lockedShifts: readonly number[] | null | undefined): number[] {
  const ok = new Set(lockableShifts(settings));
  return [...new Set((lockedShifts ?? []).filter((i) => Number.isInteger(i) && ok.has(i)))].sort((a, b) => a - b);
}

/** Lock or unlock one shift. */
export function setShiftLock(settings: BasketballSettings, lockedShifts: readonly number[], shift: number, locked: boolean): number[] {
  return cleanLocks(settings, locked ? [...lockedShifts, shift] : lockedShifts.filter((i) => i !== shift));
}

/** The planned shifts of one period (a half or a quarter). */
export function shiftsOfPeriod(settings: BasketballSettings, period: number): number[] {
  return shiftSlots(settings).flatMap((slot, i) => (!slot.flex && slot.period === period ? [i] : []));
}

/** Is every planned shift of this period locked? (False for a period with none.) */
export function periodLocked(settings: BasketballSettings, lockedShifts: readonly number[], period: number): boolean {
  const own = shiftsOfPeriod(settings, period);
  return own.length > 0 && own.every((i) => lockedShifts.includes(i));
}

/** Lock or unlock a whole period in one go. */
export function setPeriodLock(settings: BasketballSettings, lockedShifts: readonly number[], period: number, locked: boolean): number[] {
  const own = shiftsOfPeriod(settings, period);
  return cleanLocks(settings, locked ? [...lockedShifts, ...own] : lockedShifts.filter((i) => !own.includes(i)));
}

/**
 * The plan as it stands: the five for each planned shift in spot order (1
 * first), whether it's generated from the starting order or the coach's own.
 */
export function plannedShifts(input: RotationInput): string[][] {
  // Building the rotation is the slow part, and one tap asks for the same plan several times
  // (rows, minutes, notes): the last few are remembered. Callers get their own copy.
  const key = JSON.stringify(input);
  let plan = builtPlans.get(key);
  if (!plan) {
    const result = buildRotation(input);
    const spots = spotsByShift(result, withLayoutRoles(input.players, input.settings));
    plan = lockableShifts(input.settings).map((shift) => {
      const at = spots.get(shift);
      return at ? ([1, 2, 3, 4, 5] as CourtSpot[]).flatMap((spot) => (at.has(spot) ? [at.get(spot)!] : [])) : [];
    });
    if (builtPlans.size >= 24) builtPlans.delete(builtPlans.keys().next().value!);
    builtPlans.set(key, plan);
  }
  return plan.map((five) => [...five]);
}
const builtPlans = new Map<string, string[][]>();

/** A player's name for a message: anyone on the roster, here or not. A message never shows an id. */
function namer(input: RotationInput, nameOf?: (id: string) => string): (id: string) => string {
  const names = new Map(input.players.map((p) => [p.id, p.name]));
  return (id) => (nameOf?.(id) ?? names.get(id))?.trim() || "A player";
}

export interface PlanRebalance extends RebalanceResult {
  /** The locks that were kept (cleaned). Save them with the plan. */
  lockedShifts: number[];
}

/**
 * Rebalance before the game: the first shift (the starting five) and every
 * locked shift stay as they are; the rest are chosen again. `shifts` is the
 * whole plan, one five per planned shift, ready to save as `customShifts`.
 * `targets` default to an even share of the planned time.
 */
export function rebalancePlan(args: {
  input: RotationInput;
  lockedShifts: readonly number[];
  rules: RebalanceRules;
  targets?: Map<string, { targetSec: number }>;
  nameOf?: (id: string) => string;
}): PlanRebalance {
  const { input } = args;
  const lockedShifts = cleanLocks(input.settings, args.lockedShifts);
  const plan = plannedShifts(input);
  const { present } = startingQueues(input);
  const empty: PlanRebalance = { shifts: plan, projectedSec: new Map(), warnings: [], lockedShifts };
  if (plan.length === 0 || plan[0].length === 0 || present.length === 0) return empty;
  const slots = shiftSlots(input.settings);
  const lengths = lockableShifts(input.settings).map((i) => slots[i].minutes * 60);
  const ids = present.map((p) => p.id);
  const targets = args.targets ?? minuteTargets(ids, lengths.reduce((a, b) => a + b, 0));
  const gameHomes = input.homes ?? input.starterSpots ?? null;
  const result = rebalance(
    {
      players: present.map((p) => ({
        id: p.id,
        group: p.role,
        playedSec: 0,
        targetSec: targets.get(p.id)?.targetSec ?? 0,
        on: plan[0].includes(p.id),
        stintSec: 0,
        home: homeSpotOf(p, gameHomes),
      })),
      spotOrder: plan[0],
      currentLeftSec: lengths[0],
      shifts: lengths.slice(1),
      groups: groupsFor(input.settings),
      rules: args.rules,
      // A locked shift as it was saved, so a player who can't play now leaves a place to fill (the plan as built drops them).
      locked: lengths.slice(1).map((_, j) => (lockedShifts.includes(j + 1) ? (input.customShifts?.[j + 1]?.length ? input.customShifts[j + 1] : plan[j + 1]) : null)),
    },
    namer(input, args.nameOf),
  );
  // Warnings count from the first shift chosen here; say them by the plan's own numbering.
  const warnings = result.warnings.map((w) => w.replace(/^Shift (\d+)/, (_, n) => `Shift ${Number(n) + 1}`));
  return { shifts: [plan[0], ...result.shifts], projectedSec: result.projectedSec, warnings, lockedShifts };
}

// ── Pinning, locking and hand moves ───────────────────────────────────────

export interface HandMove {
  shift: number;
  playerId: string;
}

/** What to save on the game's lineup (ids as strings here: see lineupPatch in basketball-setup for the saved form). */
export interface PlanPatch {
  /** The whole plan, one five per planned shift in spot order; null = no saved plan (the generated rotation). */
  customShifts: string[][] | null;
  lockedShifts: number[];
  handMoves: HandMove[];
  /** Null with no saved plan. */
  planSource: "own" | "app" | null;
}

/** Hand moves made safe: planned shifts only, players who are in that shift's five, each once. */
function cleanHandMoves(plan: string[][], handMoves: readonly HandMove[] | null | undefined): HandMove[] {
  const seen = new Set<string>();
  return (handMoves ?? []).filter((m) => {
    const key = `${m.shift}:${m.playerId}`;
    if (!plan[m.shift]?.includes(m.playerId) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Does this input already follow a saved plan (the coach's own, or a pinned one)? */
const hasPlan = (input: RotationInput) => !!input.customShifts?.length;

/**
 * The plan as it is on screen, in the form it would be saved: the pinned
 * plan. For a generated rotation this is the pin itself (source "app"); for
 * a saved plan it is that plan with its marks cleaned.
 */
export function planOf(input: RotationInput): PlanPatch & { customShifts: string[][] } {
  const customShifts = plannedShifts(input);
  return {
    customShifts,
    lockedShifts: cleanLocks(input.settings, input.lockedShifts),
    handMoves: cleanHandMoves(customShifts, input.handMoves),
    planSource: hasPlan(input) ? (input.planSource ?? "own") : "app",
  };
}

/** The rotation input after a patch, for chaining helpers or drawing before saving. */
export function withPlan(input: RotationInput, patch: PlanPatch): RotationInput {
  const { lockedShifts: _l, handMoves: _h, planSource: _s, ...rest } = input;
  return {
    ...rest,
    customShifts: patch.customShifts,
    ...(patch.customShifts && patch.lockedShifts.length ? { lockedShifts: patch.lockedShifts } : {}),
    ...(patch.customShifts && patch.handMoves.length ? { handMoves: patch.handMoves } : {}),
    ...(patch.customShifts && patch.planSource ? { planSource: patch.planSource } : {}),
  };
}

/**
 * Lock or unlock one shift. The first lock pins the plan as it is on screen.
 * Unlocking changes nothing but the lock: the five stays, and a hand move in
 * it is still shown as the coach's, until Rebalance changes that shift.
 */
export function lockShift(args: { input: RotationInput; shift: number; locked: boolean }): PlanPatch {
  return lockShifts(args.input, [args.shift], args.locked);
}

/** Lock or unlock a whole period (a half or a quarter) in one go. */
export function lockPeriod(args: { input: RotationInput; period: number; locked: boolean }): PlanPatch {
  return lockShifts(args.input, shiftsOfPeriod(args.input.settings, args.period), args.locked);
}

function lockShifts(input: RotationInput, shifts: number[], locked: boolean): PlanPatch {
  const plan = planOf(input);
  // Nobody here: there is no plan to pin a lock to.
  if (plan.customShifts.every((five) => five.length === 0)) return { customShifts: null, lockedShifts: [], handMoves: [], planSource: null };
  const lockedShifts = cleanLocks(input.settings, locked ? [...plan.lockedShifts, ...shifts] : plan.lockedShifts.filter((i) => !shifts.includes(i)));
  // An unlocked shift keeps its five, and so its "your move" marks, until Rebalance actually changes it.
  return unpinned(input, { ...plan, lockedShifts });
}

/**
 * The plan-kind flag stays true to the plan: an app plan with nothing locked
 * and nothing changed by hand that is simply what the app would generate
 * anyway isn't a saved plan at all, so nothing is stored for it. (One that
 * Rebalance has changed is kept as it is on screen: unlocking never moves a
 * player. It goes back to the generated rotation the next time the lineup
 * changes: see applyLockChanges.)
 */
function unpinned(input: RotationInput, patch: PlanPatch): PlanPatch {
  if (patch.planSource !== "app" || patch.lockedShifts.length || patch.handMoves.length || !patch.customShifts) return patch;
  const { customShifts: _c, lockedShifts: _l, handMoves: _h, planSource: _s, ...plain } = input;
  return JSON.stringify(plannedShifts(plain)) === JSON.stringify(patch.customShifts)
    ? { customShifts: null, lockedShifts: [], handMoves: [], planSource: null }
    : patch;
}

/**
 * "Follow my own plan" ticked on a plan the app pinned: it becomes the
 * coach's own sheet as it stands, locks and hand moves kept (they were the
 * coach's already). From then on the app doesn't rebuild it when the lineup
 * changes; the coach presses Rebalance. Unticking a coach's own plan is
 * today's behaviour: the saved plan is dropped, and its marks with it.
 */
export function takeOwnPlan(input: RotationInput): PlanPatch {
  return { ...planOf(input), planSource: "own" };
}

/**
 * Change one shift by hand: `a` and `b` both in that shift's five trade spots;
 * one in it and one sitting trade places (the newcomer takes that spot). Only
 * that shift changes. It becomes the coach's: locked, and the players placed
 * are remembered. Null when nothing would change (the same player twice, both
 * sitting, no such shift) and for the first shift, which is the starting five:
 * that is set in the lineup itself (startWithFive).
 */
export function editShift(args: { input: RotationInput; shift: number; a: string; b: string }): PlanPatch | null {
  const { input, shift, a, b } = args;
  const plan = planOf(input);
  const five = plan.customShifts[shift];
  if (shift < 1 || !five?.length || a === b) return null;
  const [i, j] = [five.indexOf(a), five.indexOf(b)];
  if (i < 0 && j < 0) return null;
  const { present } = startingQueues(input);
  if (![a, b].every((id) => present.some((p) => p.id === id))) return null;
  const next = [...five];
  if (i >= 0) next[i] = b;
  if (j >= 0) next[j] = a;
  const customShifts = plan.customShifts.map((x, k) => (k === shift ? next : x));
  return {
    customShifts,
    lockedShifts: cleanLocks(input.settings, [...plan.lockedShifts, shift]),
    handMoves: cleanHandMoves(customShifts, [...plan.handMoves, ...[a, b].map((playerId) => ({ shift, playerId }))]),
    planSource: plan.planSource,
  };
}

export interface LineupRebalance extends PlanPatch {
  customShifts: string[][];
  warnings: string[];
  projectedSec: Map<string, number>;
  /** For the one-line result: of the shifts Rebalance could change, how many now have a different five, and the lowest and highest planned time. */
  /** `movedShifts`: shifts with the same five at other spots; they aren't in `changedShifts` (nobody's minutes move). */
  summary: { unlockedShifts: number; changedShifts: number; movedShifts: number; minSec: number; maxSec: number };
}

const sameFive = (a: string[] | undefined, b: string[] | undefined) => [...(a ?? [])].sort().join() === [...(b ?? [])].sort().join();

/**
 * Rebalance the plan around the locks: the starting five and every locked
 * shift stay, the rest are chosen again. The result is the pinned plan to save.
 */
export function rebalanceLineup(args: {
  input: RotationInput;
  rules: RebalanceRules;
  targets?: Map<string, { targetSec: number }>;
  nameOf?: (id: string) => string;
}): LineupRebalance {
  const before = planOf(args.input);
  const result = rebalancePlan({ ...args, lockedShifts: before.lockedShifts });
  const held = new Set([0, ...result.lockedShifts]);
  const times = [...result.projectedSec.values()];
  return {
    customShifts: result.shifts,
    lockedShifts: result.lockedShifts,
    // A hand move stays while its shift does: held, or unlocked but left exactly as it was.
    handMoves: cleanHandMoves(result.shifts, before.handMoves.filter((m) => held.has(m.shift) || JSON.stringify(result.shifts[m.shift]) === JSON.stringify(before.customShifts[m.shift]))),
    planSource: before.planSource,
    warnings: result.warnings,
    projectedSec: result.projectedSec,
    summary: {
      unlockedShifts: result.shifts.filter((_, k) => !held.has(k)).length,
      changedShifts: result.shifts.filter((five, k) => !sameFive(five, before.customShifts[k])).length,
      movedShifts: result.shifts.filter((five, k) => sameFive(five, before.customShifts[k]) && JSON.stringify(five) !== JSON.stringify(before.customShifts[k] ?? [])).length,
      minSec: times.length ? Math.min(...times) : 0,
      maxSec: times.length ? Math.max(...times) : 0,
    },
  };
}

/**
 * Start the game with any five the coach picks, at the spots given (spot
 * order), whatever their groups: the five become the plan's first shift, which
 * is always held, and every later unlocked shift is chosen around it. Players
 * who weren't at that spot in the plan before are remembered as hand moves.
 * Null when the five isn't five different players who are here.
 */
export function startWithFive(args: {
  input: RotationInput;
  five: string[];
  rules: RebalanceRules;
  targets?: Map<string, { targetSec: number }>;
  nameOf?: (id: string) => string;
}): LineupRebalance | null {
  const { present } = startingQueues(args.input);
  const five = [...new Set(args.five)];
  if (five.length !== 5 || args.five.length !== 5 || !five.every((id) => present.some((p) => p.id === id))) return null;
  const plan = planOf(args.input);
  const was = plan.customShifts[0] ?? [];
  const customShifts = [five, ...plan.customShifts.slice(1)];
  const placed = five.filter((id, k) => was[k] !== id).map((playerId) => ({ shift: 0, playerId }));
  const handMoves = [...plan.handMoves.filter((m) => m.shift !== 0), ...placed];
  return rebalanceLineup({ ...args, input: withPlan(args.input, { ...plan, customShifts, handMoves }) });
}

/** A patch in the form the server saves (player ids as numbers): spread it into the game's lineup before saving. */
export function lineupPatch(patch: PlanPatch): {
  customShifts: number[][] | null;
  lockedShifts: number[];
  handMoves: { shift: number; playerId: number }[];
  planSource: "own" | "app" | null;
} {
  return {
    customShifts: patch.customShifts ? patch.customShifts.map((five) => five.map(Number)) : null,
    lockedShifts: patch.customShifts ? [...patch.lockedShifts] : [],
    handMoves: patch.customShifts ? patch.handMoves.map((m) => ({ shift: m.shift, playerId: Number(m.playerId) })) : [],
    planSource: patch.customShifts ? patch.planSource : null,
  };
}

// ── Drawing the plan ───────────────────────────────────────────────────────

export interface PlanRow {
  shift: number;
  period: number;
  /** What the clock reads when the shift starts (seconds left in the period). */
  startClockSec: number;
  minutes: number;
  /** Left to the coach at the end: no five planned. */
  flex: boolean;
  /** Spot order. Empty for the flex. */
  five: { spot: CourtSpot; playerId: string }[];
  /** Everyone here who isn't in the five: whoever has sat longest first. */
  sitting: string[];
  locked: boolean;
  /** The coach changed this shift by hand. */
  yours: boolean;
  /** The players the coach placed in it. */
  handMoved: string[];
}

/** Every shift of the game as a row, for the plan table. */
export function planRows(input: RotationInput): PlanRow[] {
  const plan = planOf(input);
  const { present } = startingQueues(input);
  const slots = shiftSlots(input.settings);
  const satSec = new Map(present.map((p) => [p.id, 0]));
  let row = 0;
  return slots.map((slot, shift) => {
    const ids = slot.flex ? [] : (plan.customShifts[row++] ?? []);
    const sitting = present.filter((p) => !ids.includes(p.id)).map((p) => p.id);
    // Longest sitting first, counting the shifts before this one; a tie keeps the roster's order.
    sitting.sort((a, b) => satSec.get(b)! - satSec.get(a)!);
    for (const p of present) satSec.set(p.id, ids.includes(p.id) ? 0 : satSec.get(p.id)! + slot.minutes * 60);
    const handMoved = plan.handMoves.filter((m) => m.shift === shift && !slot.flex).map((m) => m.playerId);
    const periodMin = minutesBefore(input.settings, slot.period + 1) - minutesBefore(input.settings, slot.period);
    return {
      shift,
      period: slot.period,
      startClockSec: Math.round((periodMin - slot.startMin) * 60),
      minutes: slot.minutes,
      flex: slot.flex,
      five: ids.map((playerId, k) => ({ spot: (k + 1) as CourtSpot, playerId })),
      sitting,
      locked: !slot.flex && plan.lockedShifts.includes(shift),
      yours: handMoved.length > 0,
      handMoved,
    };
  });
}

/** Each player's planned time for the plan as it stands (no Rebalance), with their even-share target. Flex time isn't counted. */
export function planMinutes(input: RotationInput, targets?: Map<string, { targetSec: number }>): { playerId: string; sec: number; targetSec: number }[] {
  const rows = planRows(input).filter((r) => !r.flex);
  const { present } = startingQueues(input);
  const goal = targets ?? minuteTargets(present.map((p) => p.id), rows.reduce((n, r) => n + r.minutes * 60, 0));
  return present.map((p) => ({
    playerId: p.id,
    sec: rows.reduce((n, r) => n + (r.five.some((x) => x.playerId === p.id) ? r.minutes * 60 : 0), 0),
    targetSec: goal.get(p.id)?.targetSec ?? 0,
  }));
}

export interface ShiftNote {
  /** The shift it shows on; null = about the whole plan (a player short of the minimum). */
  shift: number | null;
  kind: "never-together" | "at-least-one" | "sit-limit" | "on-court-limit" | "minimum-minutes" | "home-spot";
  playerIds: string[];
  text: string;
}

/**
 * What the plan as it stands breaks, shift by shift: the team's pairing
 * rules, the sit and on-court limits, the minimum minutes and the home-spot
 * rule. Notes only: nothing is blocked. A player the coach placed by hand is
 * never given a home-spot note in that shift, and nobody is in the first
 * shift, the coach's starting five.
 */
export function shiftNotes(input: RotationInput, rules: RebalanceRules, nameOf?: (id: string) => string): ShiftNote[] {
  const { present } = startingQueues(input);
  const label = namer(input, nameOf);
  const here = new Set(present.map((p) => p.id));
  const rows = planRows(input).filter((r) => !r.flex && r.five.length > 0);
  const notes: ShiftNote[] = [];
  const gameHomes = input.homes ?? input.starterSpots ?? null;
  const run = new Map(present.map((p) => [p.id, { on: null as boolean | null, sec: 0, told: false }]));
  const min = (sec: number) => `${Math.round(sec / 60)} min`;
  for (const r of rows) {
    const ids = r.five.map((x) => x.playerId);
    for (const problem of pairingProblems(ids, rules, here, label)) {
      const i = Number(problem.key.split(":")[1]);
      notes.push(
        problem.kind === "never"
          ? { shift: r.shift, kind: "never-together", playerIds: (rules.neverTogether[i] ?? []).filter((id) => ids.includes(id)), text: `${problem.text} (never-together rule).` }
          : { shift: r.shift, kind: "at-least-one", playerIds: [], text: `${problem.text.charAt(0).toUpperCase()}${problem.text.slice(1)}.` },
      );
    }
    for (const p of present) {
      const on = ids.includes(p.id);
      const state = run.get(p.id)!;
      if (state.on !== on) Object.assign(state, { on, sec: 0, told: false });
      state.sec += r.minutes * 60;
      const limit = on ? rules.maxOnSec : rules.maxBenchSec;
      if (state.sec > limit && !state.told) {
        state.told = true;
        notes.push({
          shift: r.shift,
          kind: on ? "on-court-limit" : "sit-limit",
          playerIds: [p.id],
          text: on ? `${label(p.id)} is on for more than ${min(limit)} in a row.` : `${label(p.id)} sits for more than ${min(limit)} in a row.`,
        });
      }
    }
    if (r.shift > 0) {
      for (const x of r.five) {
        const player = present.find((p) => p.id === x.playerId);
        const home = player ? homeSpotOf(player, gameHomes) : null;
        if (home === null || Math.abs(home - x.spot) <= 1 || r.handMoved.includes(x.playerId)) continue;
        notes.push({ shift: r.shift, kind: "home-spot", playerIds: [x.playerId], text: `${label(x.playerId)} (a ${home}) plays the ${x.spot}.` });
      }
    }
  }
  const minutes = planMinutes(input);
  const total = minutes.reduce((n, m) => n + m.sec, 0);
  const minSec = Math.max(0, (minutes.length ? total / minutes.length : 0) - rules.minShareGapSec);
  for (const m of minutes) {
    if (m.sec + 1 < minSec) notes.push({ shift: null, kind: "minimum-minutes", playerIds: [m.playerId], text: `${label(m.playerId)} is planned for ${min(m.sec)}, under the minimum (${min(minSec)}).` });
  }
  return notes;
}

/**
 * The notes a change brought in: those on `after` that `before` didn't have.
 * For the amber note on a row right after a hand move, so a plan that already
 * ran over a limit somewhere doesn't light up everywhere. A limit note counts
 * as the same one when it's about the same player, whichever shift it lands on.
 */
export function notesAdded(before: RotationInput, after: RotationInput, rules: RebalanceRules, nameOf?: (id: string) => string): ShiftNote[] {
  const loose = (n: ShiftNote) => n.kind === "sit-limit" || n.kind === "on-court-limit" || n.kind === "minimum-minutes";
  const key = (n: ShiftNote) => `${n.kind}|${[...n.playerIds].sort().join()}|${loose(n) ? "" : n.shift}|${loose(n) ? "" : n.text}`;
  const had = new Map<string, number>();
  for (const n of shiftNotes(before, rules, nameOf)) had.set(key(n), (had.get(key(n)) ?? 0) + 1);
  return shiftNotes(after, rules, nameOf).filter((n) => {
    const left = had.get(key(n)) ?? 0;
    if (left > 0) had.set(key(n), left - 1);
    return left === 0;
  });
}

// ── When the lineup changes under a plan with locks ───────────────────────

export interface LockChanges {
  /** Locked shifts that stay locked (a missing player's place filled: see `filled`). */
  kept: number[];
  /** Places filled because the player can't play: in a locked shift, or the starting five (shift 0). */
  filled: { shift: number; outId: string; inId: string }[];
  /** Locked shifts that can't be kept, and why. */
  dropped: { shift: number; reason: "no-such-shift" | "shift-length" | "periods" }[];
  /**
   * The coach's own plan only: players written into it who can't play now. The
   * app never rewrites the coach's own plan, so nothing is filled: the coach
   * changes those shifts or presses Rebalance. Empty for the app's plan.
   */
  needsCoach: { shift: number; outId: string }[];
  /** Shifts changed by hand that would be lost with them. */
  handMovesLost: number;
  /** The starting five are all still here. */
  startingFiveKept: boolean;
  /** The shifts no longer cover the same minutes (shift length, game length or periods changed): nothing can be kept. */
  timingChanged: boolean;
}

const timing = (settings: BasketballSettings) => shiftSlots(settings).filter((x) => !x.flex).map((x) => `${x.period}:${x.startMin}:${x.minutes}`);

/** "Shift 3", "Shifts 3 and 5", "Shifts 2, 3 and 5" (counted from 1, as the plan's rows are). */
function shiftList(shifts: number[]): string {
  const n = [...new Set(shifts)].sort((a, b) => a - b).map((i) => String(i + 1));
  if (n.length === 1) return `Shift ${n[0]}`;
  return `Shifts ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** The starting five for `after`: the plan's, with anyone who can't play replaced from the rotation the app would generate. */
function startersFor(before: string[], after: RotationInput): { five: string[]; filled: { shift: number; outId: string; inId: string }[] } {
  const here = new Set(startingQueues(after).present.map((p) => p.id));
  if (before.every((id) => here.has(id))) return { five: before, filled: [] };
  const { customShifts: _c, lockedShifts: _l, handMoves: _h, planSource: _s, ...plain } = after;
  const fresh = (plannedShifts(plain)[0] ?? []).filter((id) => !before.includes(id));
  const spare = [...fresh, ...[...here].filter((id) => !before.includes(id) && !fresh.includes(id))];
  const filled: { shift: number; outId: string; inId: string }[] = [];
  const five = before.flatMap((id) => {
    if (here.has(id)) return [id];
    const inId = spare.shift();
    if (!inId) return [];
    filled.push({ shift: 0, outId: id, inId });
    return [inId];
  });
  return { five, filled };
}

function changed(args: { before: RotationInput; after: RotationInput; rules: RebalanceRules; nameOf?: (id: string) => string }) {
  const was = planOf(args.before);
  const [t0, t1] = [timing(args.before.settings), timing(args.after.settings)];
  const shorter = t0.length <= t1.length ? t0 : t1;
  // Halves to quarters (or back) is a different game shape even where the early shift times line up.
  const periodsChanged = periodsOf(args.before.settings) !== periodsOf(args.after.settings);
  const samePrefix = !periodsChanged && shorter.every((x, k) => x === t0[k] && x === t1[k]);
  const own = hasPlan(args.before) && was.planSource === "own";
  const yours = (shifts: number[]) => new Set(was.handMoves.filter((m) => shifts.includes(m.shift)).map((m) => m.shift)).size;
  if (!samePrefix) {
    const changes: LockChanges = {
      kept: [],
      filled: [],
      dropped: was.lockedShifts.map((shift) => ({ shift, reason: periodsChanged ? ("periods" as const) : ("shift-length" as const) })),
      needsCoach: [],
      handMovesLost: yours(was.handMoves.map((m) => m.shift)),
      startingFiveKept: (was.customShifts[0] ?? []).every((id) => startingQueues(args.after).present.some((p) => p.id === id)),
      timingChanged: true,
    };
    return { was, changes, result: null };
  }
  const gone = was.lockedShifts.filter((i) => i >= t1.length);
  if (own) {
    // The coach's own plan is never rewritten by the app: say who can't play, fill nothing.
    const here = new Set(startingQueues(args.after).present.map((p) => p.id));
    const written = (args.before.customShifts ?? []).slice(0, t1.length);
    const needsCoach = written.flatMap((five, shift) => five.filter((id) => !here.has(id)).map((outId) => ({ shift, outId })));
    const changes: LockChanges = {
      kept: was.lockedShifts.filter((i) => i < t1.length),
      filled: [],
      dropped: gone.map((shift) => ({ shift, reason: "no-such-shift" as const })),
      needsCoach,
      handMovesLost: yours(gone),
      startingFiveKept: !needsCoach.some((x) => x.shift === 0),
      timingChanged: false,
    };
    return { was, changes, result: null };
  }
  const start = startersFor(was.customShifts[0] ?? [], args.after);
  const customShifts = [start.five, ...was.customShifts.slice(1, t1.length)];
  const kept = was.lockedShifts.filter((i) => i < t1.length);
  const result = rebalanceLineup({
    input: withPlan(args.after, { customShifts, lockedShifts: kept, handMoves: was.handMoves, planSource: was.planSource }),
    rules: args.rules,
    nameOf: args.nameOf,
  });
  const filled = [...start.filled];
  for (const shift of kept.filter((i) => i > 0)) {
    (was.customShifts[shift] ?? []).forEach((outId, k) => {
      const inId = result.customShifts[shift]?.[k];
      // A stand-in is someone who wasn't in that shift before (short-handed, the place may simply stay open).
      if (inId && inId !== outId && !result.customShifts[shift].includes(outId) && !(was.customShifts[shift] ?? []).includes(inId)) filled.push({ shift, outId, inId });
    });
  }
  const changes: LockChanges = {
    kept,
    filled,
    dropped: gone.map((shift) => ({ shift, reason: "no-such-shift" as const })),
    needsCoach: [],
    handMovesLost: yours(gone),
    startingFiveKept: start.filled.length === 0,
    timingChanged: false,
  };
  return { was, changes, result };
}

/**
 * Before saving a change to the lineup (who's here, subs at a time, flex,
 * shift length…): what would happen to the locks. `before` is the lineup as
 * saved; `after` is the same with the change made, still carrying the saved
 * plan and its marks. Changes nothing.
 */
export function lockChanges(args: { before: RotationInput; after: RotationInput; rules: RebalanceRules; nameOf?: (id: string) => string }): LockChanges {
  return changed(args).changes;
}

/**
 * The plan to save once the coach goes ahead with that change. `warnings`
 * say everything `changes` holds, in words, so the two always agree.
 *   - The shifts no longer cover the same minutes (shift length, game length
 *     or periods): the locks and hand moves are cleared, and it says so; the
 *     app's plan goes back to the generated rotation, the coach's own plan is
 *     left for the coach to rewrite.
 *   - Otherwise, the app's plan: locked shifts are kept (a missing player's
 *     place filled, the starting five included, each said by name) and the
 *     rest chosen again around them; with nothing locked or changed by hand
 *     left, it goes back to the generated rotation.
 *   - Otherwise, the coach's own plan: left as written, marks kept. Nothing
 *     is filled; players written in who can't play are named.
 */
export function applyLockChanges(args: { before: RotationInput; after: RotationInput; rules: RebalanceRules; nameOf?: (id: string) => string }): PlanPatch & {
  changes: LockChanges;
  warnings: string[];
} {
  const { was, changes, result } = changed(args);
  const none: PlanPatch = { customShifts: null, lockedShifts: [], handMoves: [], planSource: null };
  const own = hasPlan(args.before) && was.planSource === "own";
  if (!hasPlan(args.before)) return { ...none, changes, warnings: [] };
  const name = namer(args.before, args.nameOf);
  const said: string[] = [];
  if (changes.timingChanged) {
    const why = changes.dropped.some((d) => d.reason === "periods") ? "The number of periods changed" : "The shift times changed";
    const locks = changes.dropped.length;
    const lost = changes.handMovesLost;
    if (locks || lost) {
      const parts = [locks ? `${locks} locked ${locks === 1 ? "shift was" : "shifts were"} unlocked` : "", lost ? `${lost} ${lost === 1 ? "shift" : "shifts"} you changed by hand ${lost === 1 ? "is" : "are"} no longer marked` : ""].filter(Boolean);
      said.push(`${why}, so ${parts.join(" and ")}.`);
    }
    return { ...(own ? { ...none, customShifts: args.before.customShifts ?? null, planSource: "own" as const } : none), changes, warnings: said };
  }
  if (changes.dropped.length) said.push(`${shiftList(changes.dropped.map((d) => d.shift))} ${changes.dropped.length === 1 ? "is" : "are"} no longer in the game, so ${changes.dropped.length === 1 ? "its lock is" : "their locks are"} gone.`);
  if (own) {
    const customShifts = args.before.customShifts ?? null;
    const byPlayer = new Map<string, number[]>();
    for (const x of changes.needsCoach) byPlayer.set(x.outId, [...(byPlayer.get(x.outId) ?? []), x.shift]);
    for (const [id, shifts] of byPlayer) said.push(`${name(id)} can't play but is still in ${shiftList(shifts).toLowerCase()} of your own plan. Your plan isn't changed for you: change those shifts or press Rebalance.`);
    return {
      customShifts,
      lockedShifts: changes.kept,
      handMoves: cleanHandMoves(customShifts ?? [], was.handMoves.filter((m) => m.shift < (customShifts?.length ?? 0) && !changes.dropped.some((d) => d.shift === m.shift))),
      planSource: "own",
      changes,
      warnings: said,
    };
  }
  // result is set here: the app's plan with the same shift times.
  const rebuilt = result!;
  for (const f of changes.filled.filter((x) => x.shift === 0)) said.push(`Starting five: ${name(f.outId)} can't play, so ${name(f.inId)} starts in that place.`);
  if (rebuilt.lockedShifts.length === 0 && rebuilt.handMoves.length === 0) return { ...none, changes, warnings: said };
  const { summary: _s, projectedSec: _p, warnings, ...patch } = rebuilt;
  return { ...patch, changes, warnings: [...said, ...warnings] };
}
