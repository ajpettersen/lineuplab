// The coach's marks on a shift plan belong to ONE plan (lib/planMarks.ts).
// Auditor 3's faults G and H: stale locks read back on a different plan, and
// two bad saves accepted.
import assert from "node:assert/strict";
import { GameLineupZ, marksFor, marksToSave, needsSaved, planKey, readMarks } from "../src/lib/planMarks";

const A = [[1, 2, 3, 4, 5], [6, 2, 3, 4, 5], [6, 7, 3, 4, 5], [6, 7, 8, 4, 5]];
const B = [[1, 2, 3, 4, 5], [9, 2, 3, 4, 5], [9, 8, 3, 4, 5], [9, 8, 7, 4, 5]];
const ok = (r: ReturnType<typeof marksToSave>) => {
  assert.ok(!("error" in r), "error" in r ? r.error : "");
  return (r as { planMarks: ReturnType<typeof marksFor> }).planMarks;
};

// A save with all three fields: stored with the key of the plan they were made on.
const savedA = ok(marksToSave(A, { lockedShifts: [1, 2], handMoves: [{ shift: 2, playerId: 7 }], planSource: "app" }, undefined));
assert.deepEqual(savedA, { locked: [1, 2], hand: [{ shift: 2, playerId: 7 }], source: "app", plan: planKey(A) });
assert.deepEqual(readMarks(A, savedA), { lockedShifts: [1, 2], handMoves: [{ shift: 2, playerId: 7 }], planSource: "app" });

// ── G1. An older page saves a DIFFERENT plan with the mark fields left out ──
{
  const sent = {};
  assert.equal(needsSaved(B, sent), true);
  const after = ok(marksToSave(B, sent, { customShifts: A, planMarks: savedA }));
  assert.equal(after, null, "plan B starts with no marks: the locks were made on plan A");
  assert.deepEqual(readMarks(B, after), { lockedShifts: [], handMoves: [], planSource: "own" });
}
// A shorter plan doesn't keep "the locks that fit" either.
assert.equal(ok(marksToSave(A.slice(0, 2), {}, { customShifts: A, planMarks: savedA })), null);
// ...but the SAME plan saved again without the fields keeps them (an older page changing who's away, say).
assert.deepEqual(ok(marksToSave(A.map((x) => [...x]), {}, { customShifts: A, planMarks: savedA })), savedA);
// One field sent, the others left out, same plan: the others are kept.
assert.deepEqual(ok(marksToSave(A, { lockedShifts: [3] }, { customShifts: A, planMarks: savedA })), { ...savedA, locked: [3] });
// The page reads planSource null with no plan and may send it back: null is "left out".
assert.deepEqual(ok(marksToSave(A, { lockedShifts: [1, 2], handMoves: [{ shift: 2, playerId: 7 }], planSource: null }, { customShifts: A, planMarks: savedA })), savedA);

// ── G2. An older SERVER (main) saves plan B and never touches the column: the row holds B with A's marks ──
assert.equal(marksFor(B, savedA), null);
assert.deepEqual(readMarks(B, savedA), { lockedShifts: [], handMoves: [], planSource: "own" }, "stale marks are never read against another plan");
// And the next save from a current page on that row doesn't pick them up as "what's saved".
assert.equal(ok(marksToSave(B, {}, { customShifts: B, planMarks: savedA })), null);
assert.deepEqual(ok(marksToSave(B, { lockedShifts: [1] }, { customShifts: B, planMarks: savedA })), { locked: [1], hand: [], source: "own", plan: planKey(B) });
// Marks stored before the key existed, or junk in the column: none.
assert.deepEqual(readMarks(A, { locked: [1], hand: [], source: "app" } as never), { lockedShifts: [], handMoves: [], planSource: "own" });
assert.deepEqual(readMarks(A, "junk" as never), { lockedShifts: [], handMoves: [], planSource: "own" });
assert.deepEqual(readMarks(null, savedA), { lockedShifts: [], handMoves: [], planSource: null });
// The key is of the plan exactly: the same players at other spots is another plan.
assert.notEqual(planKey(A), planKey([[2, 1, 3, 4, 5], ...A.slice(1)]));
assert.equal(planKey(null), null);
assert.equal(planKey([]), null);

// ── H1. Extra keys at the top level are refused ──
const body = { absentIds: [], order: [1, 2, 3, 4, 5, 6, 7, 8], subSize: 2 };
assert.equal(GameLineupZ.safeParse(body).success, true);
assert.equal(GameLineupZ.safeParse({ ...body, surprise: 1 }).success, false, "an unknown key is refused");
assert.equal(GameLineupZ.safeParse({ ...body, lockedShift: [1] }).success, false, "a misspelt field is refused, not ignored");
assert.equal(GameLineupZ.safeParse({ ...body, customShifts: A, handMoves: [{ shift: 1, playerId: 6, note: "x" }] }).success, false);
// What a page reads back and saves again is all accepted (the read includes updatedAt, and planSource null with no plan).
assert.equal(GameLineupZ.safeParse({ ...body, shiftMinutes: null, flexShifts: null, customShifts: null, flex: null, lockedShifts: [], handMoves: [], planSource: null, updatedAt: "2026-12-12T10:00:00.000Z" }).success, true);

// ── H2. Locks or hand moves sent with no plan are refused, not dropped without a word ──
assert.deepEqual(marksToSave(null, { lockedShifts: [1] }, undefined), { error: "Locks and hand moves need a saved plan" });
assert.deepEqual(marksToSave(null, { handMoves: [{ shift: 1, playerId: 6 }] }, undefined), { error: "Locks and hand moves need a saved plan" });
assert.deepEqual(marksToSave(null, { planSource: "app" }, undefined), { error: "Locks and hand moves need a saved plan" });
// H1 (Auditor 3): the save the game page really makes. A game with the coach's two fives; the coach taps
// Subs at a time. The page sends the lineup as it read it (planSource "own", empty marks) with the plan null.
{
  const fives = [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]];
  const read = readMarks(fives, null);
  assert.deepEqual(read, { lockedShifts: [], handMoves: [], planSource: "own" });
  const sent = { lockedShifts: read.lockedShifts, handMoves: read.handMoves, planSource: read.planSource };
  assert.equal(needsSaved(null, sent), false);
  assert.deepEqual(marksToSave(null, sent, undefined), { planMarks: null }, "200, as on main");
  // Main's page, which doesn't know the lists, echoes only what it spread: the same.
  assert.deepEqual(marksToSave(null, { planSource: "own" }, undefined), { planMarks: null });
  // The same from an offline save sent later: the body is the same shape, whatever is saved by then.
  assert.deepEqual(marksToSave(null, sent, { customShifts: null, planMarks: null }), { planMarks: null });
  assert.deepEqual(marksToSave(null, sent, { customShifts: A, planMarks: savedA }), { planMarks: null });
  // A pinned plan with locks, and the page takes the plan away the same way: the echoed marks go with the plan.
  const echoed = readMarks(A, savedA);
  assert.equal(needsSaved(null, echoed), true);
  assert.deepEqual(marksToSave(null, echoed, { customShifts: A, planMarks: savedA }), { planMarks: null });
  // Marks that are not an echo of what is saved, with no plan: still refused.
  assert.deepEqual(marksToSave(null, { ...echoed, lockedShifts: [3] }, { customShifts: A, planMarks: savedA }), { error: "Locks and hand moves need a saved plan" });
  assert.deepEqual(marksToSave(null, echoed, { customShifts: B, planMarks: savedA }), { error: "Locks and hand moves need a saved plan" });
}
// Nothing sent, or empty lists, with no plan: fine, and nothing stored.
assert.deepEqual(marksToSave(null, {}, undefined), { planMarks: null });
assert.deepEqual(marksToSave(null, { lockedShifts: [], handMoves: [], planSource: null }, undefined), { planMarks: null });
assert.equal(needsSaved(null, {}), false);

// A shift that lists a player twice (or someone not on the team) is trimmed on save, as before; with marks on it, refused.
assert.deepEqual(marksToSave([[1, 2, 3, 4], A[1]], { lockedShifts: [0], handMoves: [], planSource: "app" }, undefined, [[1, 2, 3, 4, 4], A[1]]), {
  error: "A shift in the plan lists a player twice, or someone who isn't on the team",
});
assert.deepEqual(marksToSave([[1, 2, 3, 4], A[1]], {}, undefined, [[1, 2, 3, 4, 4], A[1]]), { planMarks: null }, "without marks it saves as it always has");
assert.deepEqual(ok(marksToSave(A, { lockedShifts: [1] }, undefined, A)), { locked: [1], hand: [], source: "own", plan: planKey(A) });

// The refusals that already held still do.
assert.deepEqual(marksToSave(A, { lockedShifts: [1, 1] }, undefined), { error: "A shift is locked twice" });
assert.deepEqual(marksToSave(A, { lockedShifts: [4] }, undefined), { error: "A locked shift isn't in the plan" });
assert.deepEqual(marksToSave(A, { handMoves: [{ shift: 1, playerId: 6 }, { shift: 1, playerId: 6 }] }, undefined), { error: "A hand move is listed twice" });
assert.deepEqual(marksToSave(A, { handMoves: [{ shift: 1, playerId: 1 }] }, undefined), { error: "A hand move names a player who isn't in that shift" });
// A plan with nothing marked on it, the coach's own: nothing stored.
assert.equal(ok(marksToSave(A, { lockedShifts: [], handMoves: [], planSource: "own" }, undefined)), null);

console.log("plan-marks: ok");
