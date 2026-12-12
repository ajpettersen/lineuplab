/**
 * Changing the generated lineup by hand, one shift at a time.
 *
 * The app builds the shift-by-shift plan from the starting order. Here the
 * coach opens a shift and trades two players (two on the floor trade spots,
 * or one on the floor and one sitting trade places). The result is the WHOLE
 * plan, to save in the game's `customShifts` as the coach's own plan, exactly
 * what "Follow my own plan" saves today. Only the shift the coach touched
 * differs from the plan that was on screen.
 *
 * Nothing here saves anything, and nothing is stored about which shift was
 * changed: once saved it is simply the coach's own plan. No locks, no marks,
 * no server change.
 *
 * What an own plan does afterwards (unchanged, today's behaviour):
 *   - It is followed as written. Subs at a time and the starting order no
 *     longer change who plays when; the plan's first shift is the starting five.
 *   - A player marked away: the Bench Sheet shows that shift a player short and
 *     warns "The plan uses 1 player who isn't here today". In the game, the
 *     court display fills the place with the available bench player who has
 *     played least. The saved plan isn't rewritten.
 *   - Shift length, game length, periods or flex changed so the number of
 *     planned shifts differs: the Bench Sheet warns; a shorter plan's last
 *     five stays on, a longer plan's extra shifts are left off.
 *   - Rebalance on the court display replaces the rest of that game's plan
 *     from the next sub on (Undo steps back). The saved plan isn't changed.
 */
import { homeSpotOf } from "./basketball-placement.ts";
import { pairingProblems } from "./basketball-pairing.ts";
import type { RebalanceRules } from "./basketball-rebalance.ts";
import {
  buildRotation, minutesBefore, shiftSlots, spotsByShift, startingQueues, withLayoutRoles,
  type BasketballSettings, type CourtSpot, type RotationInput,
} from "./basketball-rotation.ts";

/** The shift numbers the plan covers: every shift but the flex at the end (counted from 0, as shiftSlots does). */
export function plannedShiftNumbers(settings: BasketballSettings): number[] {
  return shiftSlots(settings).flatMap((slot, i) => (slot.flex ? [] : [i]));
}

/**
 * The plan as it stands, one list per planned shift: the five in spot order
 * (spot 1 first), exactly as the Bench Sheet and the game page show it. For a
 * generated lineup this is the app's plan; for a game that already follows
 * the coach's own plan it is that plan (players who are away left out).
 */
export function plannedShifts(input: RotationInput): string[][] {
  const result = buildRotation(input);
  const spots = spotsByShift(result, withLayoutRoles(input.players, input.settings));
  return plannedShiftNumbers(input.settings).map((shift) => {
    const at = spots.get(shift);
    return at ? ([1, 2, 3, 4, 5] as CourtSpot[]).flatMap((spot) => (at.has(spot) ? [at.get(spot)!] : [])) : [];
  });
}

/**
 * Can this game's plan be changed by hand and saved? Null = yes; otherwise
 * why not, in words for the coach.
 *
 * A saved plan of one list (1–4 at a time), or of one or two lists at five at
 * a time, is read back as the starters' spots or the coach's two fives, not
 * as a plan (lib/basketball-setup.ts). So a game whose plan would be that
 * short isn't offered for hand editing: the save would come back as
 * something else.
 */
export function handEditProblem(input: RotationInput): string | null {
  const { present } = startingQueues(input);
  if (present.length === 0) return "Nobody is marked here for this game.";
  const count = plannedShiftNumbers(input.settings).length;
  if (count === 0) return "This game has no planned shifts.";
  // Settings the rotation can't be built from (the Bench Sheet says which): there is no plan to change.
  if (plannedShifts(input).some((x) => x.length === 0)) return "The lineup can't be built with these settings.";
  const five = Math.floor(input.settings.subSize ?? 2) === 5;
  if (five ? count <= 2 : count === 1) {
    return five
      ? "With only one or two planned shifts at five at a time, set the two fives in Edit Lineup instead."
      : "With only one planned shift, set the starters in Edit Lineup instead.";
  }
  return null;
}

/** The same game following `customShifts` as the coach's own plan (null = back to the generated lineup). */
export function withOwnPlan(input: RotationInput, customShifts: string[][] | null): RotationInput {
  if (!customShifts?.length) return { ...input, customShifts: null };
  // An own plan carries its own spots: the fives' or starters' spots no longer apply (as when it's read back).
  return { ...input, customShifts: customShifts.map((five) => [...five]), homes: null, starterSpots: null };
}

/**
 * Trade two players in one shift. Both in that shift's five: they trade
 * spots. One in it and one sitting: they trade places (the newcomer takes
 * that spot). Returns the whole plan with only that shift changed, or null
 * when there is nothing to do or it can't be done: the same player twice, both
 * sitting, a player who isn't here, no such shift (the flex has no five), or
 * a game that can't be hand edited (handEditProblem).
 *
 * For a game already following the coach's own plan, the plan is taken as
 * written and only this shift changes.
 *
 * `shift` counts from 0 over every shift of the game, as PlanRow.shift does.
 * Shift 0 is the starting five: trading there changes who starts.
 */
export function tradeInShift(args: { input: RotationInput; shift: number; a: string; b: string }): { customShifts: string[][] } | null {
  const { input, shift, a, b } = args;
  if (a === b || handEditProblem(input)) return null;
  const row = plannedShiftNumbers(input.settings).indexOf(shift);
  // A game already on the coach's own plan: that plan as written (a player who is away today stays written
  // in the other shifts; nothing but the traded shift is touched). Otherwise the app's plan as shown.
  const plan = input.customShifts?.length ? input.customShifts.map((x) => [...x]) : plannedShifts(input);
  const five = plan[row];
  if (row < 0 || !five?.length) return null;
  const [i, j] = [five.indexOf(a), five.indexOf(b)];
  if (i < 0 && j < 0) return null;
  const { present } = startingQueues(input);
  if (![a, b].every((id) => present.some((p) => p.id === id))) return null;
  const next = [...five];
  if (i >= 0) next[i] = b;
  if (j >= 0) next[j] = a;
  return { customShifts: plan.map((x, k) => (k === row ? next : x)) };
}

/** A plan in the form the server saves (player ids as numbers): `{ ...lineup, customShifts: toSave(plan) }`. */
export function toSave(customShifts: string[][]): number[][] {
  return customShifts.map((five) => five.map(Number));
}

export interface PlanRow {
  /** Counted from 0 over every shift of the game (the flex included). */
  shift: number;
  /** 1 = first half or first quarter. */
  period: number;
  /** What the clock reads when the shift starts (seconds left in the period). */
  startClockSec: number;
  minutes: number;
  /** Left to the coach at the end: no five planned, nothing to trade. */
  flex: boolean;
  /** Spot order. Empty for the flex. */
  five: { spot: CourtSpot; playerId: string }[];
  /** Everyone here who isn't in the five: whoever has sat longest first. */
  sitting: string[];
}

/** Every shift of the game as a row, for the plan table. */
export function planRows(input: RotationInput): PlanRow[] {
  const plan = plannedShifts(input);
  const { present } = startingQueues(input);
  const slots = shiftSlots(input.settings);
  const satSec = new Map(present.map((p) => [p.id, 0]));
  let row = 0;
  return slots.map((slot, shift) => {
    const ids = slot.flex ? [] : (plan[row++] ?? []);
    const sitting = present.filter((p) => !ids.includes(p.id)).map((p) => p.id);
    // Longest sitting first, counting the shifts before this one; a tie keeps the roster's order.
    sitting.sort((x, y) => satSec.get(y)! - satSec.get(x)!);
    for (const p of present) satSec.set(p.id, ids.includes(p.id) ? 0 : satSec.get(p.id)! + slot.minutes * 60);
    const periodMin = minutesBefore(input.settings, slot.period + 1) - minutesBefore(input.settings, slot.period);
    return {
      shift,
      period: slot.period,
      startClockSec: Math.round((periodMin - slot.startMin) * 60),
      minutes: slot.minutes,
      flex: slot.flex,
      five: ids.map((playerId, k) => ({ spot: (k + 1) as CourtSpot, playerId })),
      sitting,
    };
  });
}

/** Each player's planned time for the plan as it stands. Flex time isn't counted. */
export function planMinutes(input: RotationInput): { playerId: string; sec: number }[] {
  const rows = planRows(input).filter((r) => !r.flex);
  return startingQueues(input).present.map((p) => ({
    playerId: p.id,
    sec: rows.reduce((n, r) => n + (r.five.some((x) => x.playerId === p.id) ? r.minutes * 60 : 0), 0),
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
 * rule (a player more than one spot from home; never in the first shift, the
 * coach's starting five). Notes only: nothing is blocked. A message never
 * shows a player's id.
 */
export function shiftNotes(input: RotationInput, rules: RebalanceRules, nameOf?: (id: string) => string): ShiftNote[] {
  const { present } = startingQueues(input);
  const names = new Map(input.players.map((p) => [p.id, p.name]));
  const label = (id: string) => (nameOf?.(id) ?? names.get(id))?.trim() || "A player";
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
        if (home === null || Math.abs(home - x.spot) <= 1) continue;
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
 * The notes a trade brought in: those on `after` that `before` didn't have.
 * For the amber note right after a hand move, so a plan that already ran over
 * a limit somewhere doesn't light up everywhere. A limit note counts as the
 * same one when it's about the same player, whichever shift it lands on.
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
