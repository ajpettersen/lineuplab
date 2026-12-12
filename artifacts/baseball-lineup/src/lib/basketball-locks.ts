// Locked shifts and "Rebalance" before the game (game page → Set Lineup).
//
// The coach can lock any planned shift: its five, spots included, then stay
// exactly as set. Rebalance reshuffles only the shifts that aren't locked, so
// minutes come out as even as they can over the whole game, inside the team's
// limits and the home-spot rule (lib/basketball-rebalance.ts does the choosing).
// The starting five are the coach's pick and are never changed.
//
// A lock is a shift number, counted from 0 in the order of shiftSlots (the
// same order as the plan's rows). A plan with a lock is saved whole, as the
// coach's own shift-by-shift plan (`customShifts`), with `lockedShifts` beside it.
//
// Pure functions, tested in test/basketball-locks.test.ts.
import { homeSpotOf } from "./basketball-placement.ts";
import { rebalance, type RebalanceResult, type RebalanceRules } from "./basketball-rebalance.ts";
import {
  buildRotation, groupsFor, shiftSlots, spotsByShift, startingQueues, withLayoutRoles,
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
  const result = buildRotation(input);
  const spots = spotsByShift(result, withLayoutRoles(input.players, input.settings));
  return lockableShifts(input.settings).map((shift) => {
    const at = spots.get(shift);
    return at ? ([1, 2, 3, 4, 5] as CourtSpot[]).flatMap((spot) => (at.has(spot) ? [at.get(spot)!] : [])) : [];
  });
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
  const name = new Map(present.map((p) => [p.id, p.name]));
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
      locked: lengths.slice(1).map((_, j) => (lockedShifts.includes(j + 1) ? plan[j + 1] : null)),
    },
    args.nameOf ?? ((id) => name.get(id) ?? id),
  );
  // Warnings count from the first shift chosen here; say them by the plan's own numbering.
  const warnings = result.warnings.map((w) => w.replace(/^Shift (\d+)/, (_, n) => `Shift ${Number(n) + 1}`));
  return { shifts: [plan[0], ...result.shifts], projectedSec: result.projectedSec, warnings, lockedShifts };
}
