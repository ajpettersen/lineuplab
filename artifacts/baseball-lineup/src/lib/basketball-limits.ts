// Does the planned rotation keep to the team's own limits (Settings →
// Rotation rules)? The longest a player may sit, the longest they may stay
// on, and how far under an even share of minutes anyone may end up.
//
// The rotation builder never looks at those limits (only Rebalance does,
// during a game), so this checks its plan afterwards and says plainly who
// breaks which limit, by how much, and which change would fix it. A fix is
// only offered after rebuilding the plan with it and seeing every limit pass.
// Advice only: nothing here changes or blocks a plan.
//
// Time is game-clock time across the whole plan, so a sit that runs through
// halftime or a quarter break is one sit (as on the Bench Sheet and in
// Rebalance). The closing flex and overtime aren't counted: the coach picks
// who plays them. Pure functions, tested in test/basketball-limits.test.ts.

import { buildRotation, formatClock, formatMinutes, MAX_SUB_SIZE, type RotationInput, type RotationResult } from "./basketball-rotation.ts";

/** The three limits, in seconds (the same numbers Rebalance uses). */
export interface PlanLimits {
  maxOnSec: number;
  maxBenchSec: number;
  minShareGapSec: number;
}

export type LimitKind = "sit" | "on" | "minutes";

export interface LimitBreak {
  kind: LimitKind;
  /** Players over the limit. */
  ids: string[];
  /** The worst case, in minutes (longest sit, longest stretch on, or fewest minutes). */
  worst: number;
  /** One or two plain sentences: who, how much, and the limit. */
  text: string;
}

export interface LimitReport {
  breaks: LimitBreak[];
  /** What would fix it, or where to change the limit. Null when nothing is broken. */
  advice: string | null;
}

export interface PlanStretch {
  /** Longest sit in a row, minutes. */
  sit: number;
  /** Longest stretch on court in a row, minutes. */
  on: number;
  /** Planned minutes (before the flex). */
  minutes: number;
}

const EPS = 1e-6;
const NONE: LimitReport = { breaks: [], advice: null };

/** Each player's longest sit, longest stretch on court and planned minutes, over the planned shifts. */
export function planStretches(result: RotationResult): Map<string, PlanStretch> {
  const rows = result.halves.flatMap((h) => h.rows).filter((row) => !row.flex);
  const out = new Map<string, PlanStretch>();
  for (const m of result.minutes) {
    let sit = 0;
    let on = 0;
    let longestSit = 0;
    let longestOn = 0;
    let minutes = 0;
    for (const row of rows) {
      if (row.groups.some((g) => g.ids.includes(m.id))) {
        on += row.minutes;
        minutes += row.minutes;
        sit = 0;
      } else {
        sit += row.minutes;
        on = 0;
      }
      longestSit = Math.max(longestSit, sit);
      longestOn = Math.max(longestOn, on);
    }
    out.set(m.id, { sit: longestSit, on: longestOn, minutes });
  }
  return out;
}

/** "Nora", "Nora and Sam", "Nora, Sam and Lee". */
const nameList = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * Who a limit is broken for, and whether that reads as one person: a whole
 * position group ("Front players"), up to three names, or a count.
 */
function whoOf(ids: string[], result: RotationResult): { who: string; single: boolean } {
  const over = new Set(ids);
  const queues = Object.entries(result.queues).filter(([, queue]) => queue.length > 0);
  const everyone = result.minutes.length;
  if (ids.length > 1 && ids.length === everyone) return { who: "All players", single: false };
  if (ids.length > 1 && queues.length > 1) {
    const whole = queues.filter(([, queue]) => queue.every((id) => over.has(id)));
    const covered = whole.reduce((n, [, queue]) => n + queue.length, 0);
    if (whole.length > 0 && covered === ids.length) {
      const labels = whole.map(([key]) => {
        const label = result.groups.find((g) => g.key === key)?.label ?? key;
        return /s$/i.test(label) ? label : `${label} players`;
      });
      const text = nameList(labels.map((label, i) => (i === 0 ? label : label.toLowerCase())));
      return { who: text, single: false };
    }
  }
  if (ids.length <= 3) {
    const name = new Map(result.minutes.map((m) => [m.id, m.name]));
    return { who: nameList(ids.map((id) => name.get(id) ?? id)), single: ids.length === 1 };
  }
  return { who: `${ids.length} players`, single: false };
}

/** The limits this plan breaks, worst first within each kind. Empty when nobody can sub (five or fewer here). */
export function limitBreaks(result: RotationResult, limits: PlanLimits): LimitBreak[] {
  const stretches = planStretches(result);
  const players = result.minutes.length;
  if (players <= 5 || result.halves.length === 0) return [];
  const planned = result.halves.flatMap((h) => h.rows).filter((row) => !row.flex).reduce((sum, row) => sum + row.minutes, 0);
  if (planned <= 0) return [];
  const share = (planned * 5) / players;
  const maxSit = limits.maxBenchSec / 60;
  const maxOn = limits.maxOnSec / 60;
  const gap = limits.minShareGapSec / 60;
  const least = share - gap;
  // Players in the plan's own order (most minutes first), so names read the same every time.
  const order = result.minutes.map((m) => m.id);
  const breaks: LimitBreak[] = [];

  const sitIds = order.filter((id) => stretches.get(id)!.sit > maxSit + EPS);
  if (sitIds.length) {
    const values = sitIds.map((id) => stretches.get(id)!.sit);
    const worst = Math.max(...values);
    const { who, single } = whoOf(sitIds, result);
    const upTo = Math.min(...values) < worst - EPS ? "up to " : "";
    breaks.push({ kind: "sit", ids: sitIds, worst, text: `${who} ${single ? "sits" : "sit"} ${upTo}${formatClock(worst)} in a row. Your limit is ${formatClock(maxSit)}.` });
  }

  const onIds = order.filter((id) => stretches.get(id)!.on > maxOn + EPS);
  if (onIds.length) {
    const values = onIds.map((id) => stretches.get(id)!.on);
    const worst = Math.max(...values);
    const { who, single } = whoOf(onIds, result);
    const upTo = Math.min(...values) < worst - EPS ? "up to " : "";
    breaks.push({ kind: "on", ids: onIds, worst, text: `${who} ${single ? "stays" : "stay"} on ${upTo}${formatClock(worst)} in a row. Your limit is ${formatClock(maxOn)}.` });
  }

  const lowIds = order.filter((id) => stretches.get(id)!.minutes < least - EPS).reverse();
  if (lowIds.length) {
    const values = lowIds.map((id) => stretches.get(id)!.minutes);
    const worst = Math.min(...values);
    const { who, single } = whoOf(lowIds, result);
    const asLittleAs = Math.max(...values) > worst + EPS ? "as little as " : "";
    breaks.push({
      kind: "minutes",
      ids: lowIds,
      worst,
      text: `${who} ${single ? "is" : "are"} planned for ${asLittleAs}${formatClock(worst)}. An even share is ${formatClock(share)} and your limit is ${formatClock(gap)} under it.`,
    });
  }
  return breaks;
}

/** True when the plan is the coach's own (a full plan or their two fives), not generated from the order. */
const isOwnPlan = (input: RotationInput) => (!!input.customShifts && input.customShifts.length > 0) || !!input.homes;

/** Rebuild with a changed setting: true when every limit passes and the builder has no new complaint. */
function clears(input: RotationInput, change: Partial<RotationInput["settings"]>, limits: PlanLimits, known: Set<string>): boolean {
  const trial = buildRotation({ ...input, settings: { ...input.settings, ...change } });
  if (trial.halves.length === 0) return false;
  if (trial.warnings.some((w) => !known.has(w))) return false;
  return limitBreaks(trial, limits).length === 0;
}

const SETTINGS_HINT = "You can change the limit in Settings → Rotation rules.";

/**
 * The limits a plan breaks, with advice. For a generated plan, the advice is
 * the nearest shift length and sub size that were each tried and clear every
 * limit; for the coach's own plan it only says where the limits are.
 */
export function limitReport(input: RotationInput, limits: PlanLimits, result: RotationResult = buildRotation(input)): LimitReport {
  const breaks = limitBreaks(result, limits);
  if (breaks.length === 0) return NONE;
  if (isOwnPlan(input) || result.custom) {
    return { breaks, advice: `This is your own plan, so it's yours to change. ${SETTINGS_HINT}` };
  }
  const known = new Set(result.warnings);
  const fixes: string[] = [];

  // The longest shorter shift (half-minute steps, a whole number of shifts a period) that clears it.
  const shift = input.settings.shiftMinutes;
  const period = input.settings.halfMinutes;
  for (let next = Math.floor(shift * 2 - EPS) / 2; next >= 1 - EPS; next -= 0.5) {
    const count = period / next;
    if (Math.abs(count - Math.round(count)) > EPS) continue;
    if (clears(input, { shiftMinutes: next }, limits, known)) {
      fixes.push(`${formatMinutes(next)}-minute shifts`);
      break;
    }
  }
  // The fewest extra subs at a time that clears it.
  const subs = Math.floor(input.settings.subSize ?? 2);
  for (let next = subs + 1; next <= MAX_SUB_SIZE; next++) {
    if (clears(input, { subSize: next }, limits, known)) {
      fixes.push(`${next} subs at a time`);
      break;
    }
  }
  if (fixes.length === 0) {
    return { breaks, advice: `No shift length or number of subs fixes this with this group. ${SETTINGS_HINT}` };
  }
  return { breaks, advice: `${fixes.join(" or ")} would fix this.` };
}
