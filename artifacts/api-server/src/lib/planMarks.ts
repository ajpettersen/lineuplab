/**
 * The coach's marks on a basketball game's shift plan (locks, hand moves,
 * whose plan it is), as the lineup route saves and reads them. Pure: the
 * route does the database part. Tested in test/plan-marks.test.ts.
 *
 * The rule that matters: marks belong to ONE plan. They are stored with a key
 * of the plan they were made on, and read back only against that same plan.
 * Shift numbers alone can't tell "the same plan" from "another plan with a
 * shift 2", so anything that saves a different plan without the marks (an
 * older page, an older server that doesn't know the column) leaves them
 * stale, and stale marks count as none.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { BasketballPlanMarks } from "@workspace/db";

/** The body of PUT /basketball-games/:id/lineup. Unknown keys are refused. */
export const GameLineupZ = z
  .object({
    absentIds: z.array(z.number().int().positive()).max(100),
    /** Starting order across all position groups. */
    order: z.array(z.number().int().positive()).max(100).optional(),
    guardOrder: z.array(z.number().int().positive()).max(100).optional(),
    frontOrder: z.array(z.number().int().positive()).max(100).optional(),
    subSize: z.number().int().min(1).max(5),
    /** This game only; null/absent = the team's Bench Sheet setting. */
    shiftMinutes: z.number().min(0.5).max(60).nullable().optional(),
    flexShifts: z.number().int().min(0).max(20).nullable().optional(),
    /** A custom plan: per planned shift, the player ids at spots 1–5. */
    customShifts: z.array(z.array(z.number().int().positive()).min(1).max(5)).max(120).nullable().optional(),
    /** The flex at the end: length in minutes (null = whole shifts) and who's picked. Left out = unchanged. */
    flex: z
      .object({ minutes: z.number().min(0.25).max(59).nullable(), ids: z.array(z.number().int().positive()).max(5) })
      .nullable()
      .optional(),
    /** Locked shifts, counted from 0 in plan order. Left out = unchanged (cleared when the plan goes back to generated). */
    lockedShifts: z.array(z.number().int().min(0).max(119)).max(120).optional(),
    /** Players the coach placed by hand in a shift of the plan. Left out = unchanged. */
    handMoves: z.array(z.object({ shift: z.number().int().min(0).max(119), playerId: z.number().int().positive() }).strict()).max(600).optional(),
    /** Whose plan customShifts is: the coach's own, or the app's saved because of a lock or hand move. Left out or null = unchanged. */
    planSource: z.enum(["own", "app"]).nullable().optional(),
    /** Pages save the lineup as they read it, and the read includes this; ignored. */
    updatedAt: z.unknown().optional(),
    /**
     * The saved lineup this change was made on: the updatedAt the page read (null = it read "no lineup yet").
     * When it's sent and the saved lineup has changed since, nothing is stored and the answer is 409 with the
     * lineup as it stands. Left out = no check (pages from before this existed).
     */
    baseUpdatedAt: z
      .string()
      .max(40)
      .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid baseUpdatedAt")
      .nullable()
      .optional(),
  })
  .strict();

/** Which plan a set of marks was made on; null with no plan. */
export function planKey(customShifts: number[][] | null | undefined): string | null {
  return customShifts?.length ? createHash("sha256").update(JSON.stringify(customShifts)).digest("hex").slice(0, 32) : null;
}

/** The saved marks, if they were made on the plan saved beside them; else null (stale, or none). */
export function marksFor(customShifts: number[][] | null | undefined, marks: BasketballPlanMarks | null | undefined): BasketballPlanMarks | null {
  const key = planKey(customShifts);
  return key && marks && typeof marks === "object" && marks.plan === key ? marks : null;
}

/** A plan's marks as far as they fit that plan: locked shifts that exist, hand moves for players in that shift, each once. No plan: none. */
export function fitMarks(
  customShifts: number[][] | null | undefined,
  marks: Partial<Pick<BasketballPlanMarks, "locked" | "hand">> | null | undefined,
): Pick<BasketballPlanMarks, "locked" | "hand"> {
  if (!customShifts?.length) return { locked: [], hand: [] };
  const numbers = Array.isArray(marks?.locked) ? marks.locked : [];
  const moves = Array.isArray(marks?.hand) ? marks.hand : [];
  const seen = new Set<string>();
  return {
    locked: [...new Set(numbers.filter((i) => Number.isInteger(i) && i >= 0 && i < customShifts.length))].sort((a, b) => a - b),
    hand: moves
      .filter((m) => !!m && customShifts[m.shift]?.includes(m.playerId) && !seen.has(`${m.shift}:${m.playerId}`) && !!seen.add(`${m.shift}:${m.playerId}`))
      .map((m) => ({ shift: m.shift, playerId: m.playerId })),
  };
}

/** What a read returns for the marks: only those made on the plan that is saved now. */
export function readMarks(customShifts: number[][] | null | undefined, marks: BasketballPlanMarks | null | undefined): {
  lockedShifts: number[];
  handMoves: { shift: number; playerId: number }[];
  planSource: "own" | "app" | null;
} {
  const own = marksFor(customShifts, marks);
  const fit = fitMarks(customShifts, own);
  return { lockedShifts: fit.locked, handMoves: fit.hand, planSource: customShifts?.length ? (own?.source === "app" ? "app" : "own") : null };
}

export interface SentMarks {
  lockedShifts?: number[];
  handMoves?: { shift: number; playerId: number }[];
  planSource?: "own" | "app" | null;
}

/** Does this save need the row as saved (a field left out keeps what's there)? */
export function needsSaved(customShifts: number[][] | null, sent: SentMarks): boolean {
  if (!customShifts) return carriesMarks(sent);
  return sent.lockedShifts === undefined || sent.handMoves === undefined || sent.planSource == null;
}

/** Does the save carry a lock, a hand move or the app's plan? ("own" alone is no mark: it is what any saved plan reads as.) */
function carriesMarks(sent: SentMarks): boolean {
  return !!sent.lockedShifts?.length || !!sent.handMoves?.length || sent.planSource === "app";
}

/**
 * The marks to store with a save, or why it is refused (400).
 * `customShifts` is the plan being saved (already cleaned), `sent` what the
 * request carried, `saved` the row before this save (when needsSaved).
 */
export function marksToSave(
  customShifts: number[][] | null,
  sent: SentMarks,
  saved: { customShifts: number[][] | null; planMarks: BasketballPlanMarks | null } | null | undefined,
  /** The plan as the request sent it, before cleaning (a player listed twice or not on the team is taken out). */
  asSent?: number[][] | null,
): { error: string } | { planMarks: BasketballPlanMarks | null } {
  const { lockedShifts, handMoves, planSource } = sent;
  // A plan the server had to trim isn't the plan the coach marked: with marks on it, refuse rather than lock a four.
  if (customShifts && asSent && JSON.stringify(asSent) !== JSON.stringify(customShifts) && (lockedShifts?.length || handMoves?.length || planSource === "app")) {
    return { error: "A shift in the plan lists a player twice, or someone who isn't on the team" };
  }
  if (!customShifts) {
    if (!carriesMarks(sent)) return { planMarks: null };
    // A page that takes the plan away (Subs at a time, back to generated) sends the lineup as it read it, marks
    // and all, with the plan set to null: the marks go with the plan. That is the save pages really make.
    const was = readMarks(saved?.customShifts, saved?.planMarks);
    const echo =
      JSON.stringify(lockedShifts ?? []) === JSON.stringify(was.lockedShifts) &&
      JSON.stringify((handMoves ?? []).map((m) => [m.shift, m.playerId])) === JSON.stringify(was.handMoves.map((m) => [m.shift, m.playerId])) &&
      (planSource ?? was.planSource) === was.planSource;
    if (echo) return { planMarks: null };
    // Anything else is marks with no plan to sit on: refused, not dropped without a word.
    return { error: "Locks and hand moves need a saved plan" };
  }
  const keyOf = (m: { shift: number; playerId: number }) => `${m.shift}:${m.playerId}`;
  // What this save sends must fit the plan it sends, or the save is refused: nothing bad is stored.
  if (lockedShifts && new Set(lockedShifts).size !== lockedShifts.length) return { error: "A shift is locked twice" };
  if (lockedShifts?.some((i) => i >= customShifts.length)) return { error: "A locked shift isn't in the plan" };
  if (handMoves && new Set(handMoves.map(keyOf)).size !== handMoves.length) return { error: "A hand move is listed twice" };
  if (handMoves?.some((m) => !customShifts[m.shift]?.includes(m.playerId))) return { error: "A hand move names a player who isn't in that shift" };
  // A field left out keeps what's saved, but only marks made on this very plan: a different plan starts with none.
  const before = planKey(saved?.customShifts) === planKey(customShifts) ? marksFor(saved?.customShifts, saved?.planMarks) : null;
  const { locked, hand } = fitMarks(customShifts, { locked: lockedShifts ?? before?.locked ?? [], hand: handMoves ?? before?.hand ?? [] });
  const source = planSource ?? before?.source ?? "own";
  return { planMarks: locked.length || hand.length || source === "app" ? { locked, hand, source, plan: planKey(customShifts)! } : null };
}
