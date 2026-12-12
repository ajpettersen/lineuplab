// The faults Auditor 3 found in the locks (early audit of shift-locks-2), one
// block per letter. Each block fails on 525c4a6 and passes with the fix.
// (G and H are the server's: artifacts/api-server/test/plan-marks.test.ts.)
import assert from "node:assert/strict";
import {
  DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer, type BasketballSettings, type RotationInput,
} from "../src/lib/basketball-rotation.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import {
  applyLockChanges, editShift, lineupPatch, lockChanges, lockShift, plannedShifts, rebalanceLineup, shiftNotes, takeOwnPlan, withPlan,
} from "../src/lib/basketball-locks.ts";
import {
  courtSpots, currentShift, editAhead, livePlanRows, lockAhead, lockPeriodAhead, makeSub, planRebalance, rebalanceSummary, setNextFive, settle, shiftsAhead, startClock,
  startState, subDue, takeOut, undoLast, upcomingPlan, type LiveState,
} from "../src/lib/basketball-live.ts";
import { readSavedPlan, savedFives, savedPlanKind, savedStarterSpots } from "../src/lib/basketball-fives.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const rules = DEFAULT_REBALANCE_RULES;
// Ids that can't be mistaken for a shift number or a name: a message must never show one.
const ID = /\bid-\d+\b/;
const roster = (n: number): BasketballPlayer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `id-${i + 1}`, name: `Kid${i + 1}`, role: i < Math.ceil(n * 0.4) ? "guard" : "front" }) as BasketballPlayer);
const players = roster(10);
const settings: BasketballSettings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, subSize: 2, flexShifts: 1 };
const base: RotationInput = { players, settings, order: players.map((p) => p.id) };
const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? "?";
const marks = (s: LiveState) => [s.lockedShifts ?? [], s.handMoves ?? [], s.script ? "pinned" : "generated"];
const floor = (s: LiveState) => courtSpots(s).map((c) => c.id);

/** Play on with the app's own subs until shift `k` is on the floor. */
function playTo(start: LiveState, from: number, k: number): { s: LiveState; now: number } {
  let s = start;
  let now = from;
  for (let guard = 0; guard < 6000; guard++) {
    s = settle(s, now);
    if (s.phase === "final") break;
    if (s.phase === "halftime" || s.runningSince === null) s = startClock(s, now);
    for (let i = 0; i < 6 && subDue(s); i++) {
      const next = makeSub(s, now);
      if (next === s) break;
      s = next;
    }
    if (currentShift(s) >= k && !subDue(s) && s.phase === "live") break;
    now += 1000;
  }
  return { s, now };
}

// ── A. Live: Undo takes back the lock, the hand-move mark and the plan together; one step per action ──
{
  const t = 30_000;
  const s = settle(startClock(startState(base), 0), t);
  assert.deepEqual(marks(s), [[], [], "generated"]);
  const steps = s.undo.length;

  // 1. Lock, Undo.
  const locked = lockAhead(s, t, 3, true);
  assert.deepEqual(marks(locked), [[3], [], "pinned"]);
  assert.equal(locked.undo.length, steps + 1);
  const unlocked = undoLast(locked, t);
  assert.deepEqual(marks(unlocked), [[], [], "generated"], "no lock left with nothing pinned under it");
  assert.equal(livePlanRows(unlocked)[3].locked, false);
  assert.equal(unlocked.undo.length, steps);
  assert.deepEqual(floor(unlocked), floor(s));

  // 2. A hand move, Undo.
  const five = upcomingPlan(s).shifts[shiftsAhead(s).indexOf(3)];
  const sitting = players.map((p) => p.id).find((id) => !five.includes(id))!;
  const moved = editAhead(s, t, 3, sitting, five[0]);
  assert.deepEqual(marks(moved), [[3], [{ shift: 3, playerId: sitting }], "pinned"]);
  assert.equal(moved.undo.length, steps + 1, "one action, one Undo step");
  const back = undoLast(moved, t);
  assert.deepEqual(marks(back), [[], [], "generated"]);
  assert.deepEqual(livePlanRows(back)[3].five.map((f) => f.playerId), livePlanRows(s)[3].five.map((f) => f.playerId));
  assert.equal(livePlanRows(back)[3].locked, false);
  assert.equal(livePlanRows(back)[3].yours, false);

  // 3. Lock the rest of the period: one step, one Undo.
  const period = lockPeriodAhead(s, t, 1, true);
  assert.ok((period.lockedShifts ?? []).length >= 5);
  assert.equal(period.undo.length, steps + 1, "however many shifts, it was one tap");
  assert.deepEqual(marks(undoLast(period, t)), [[], [], "generated"]);

  // Undo steps back one action at a time: lock 3, lock 5, hand move in 6.
  const a = lockAhead(s, t, 3, true);
  const b = lockAhead(a, t, 5, true);
  const six = upcomingPlan(b).shifts[shiftsAhead(b).indexOf(6)];
  const in6 = players.map((p) => p.id).find((id) => !six.includes(id))!;
  const c = editAhead(b, t, 6, in6, six[1]);
  assert.deepEqual(marks(c), [[3, 5, 6], [{ shift: 6, playerId: in6 }], "pinned"]);
  const c1 = undoLast(c, t);
  assert.deepEqual(marks(c1), marks(b));
  assert.deepEqual(upcomingPlan(c1), upcomingPlan(b), "the plan under the marks goes back with them");
  const c2 = undoLast(c1, t);
  assert.deepEqual(marks(c2), [[3], [], "pinned"]);
  assert.deepEqual(marks(undoLast(c2, t)), [[], [], "generated"]);
  // Unlocking is an action too.
  const open = lockAhead(b, t, 5, false);
  assert.deepEqual(marks(open), [[3], [], "pinned"]);
  assert.deepEqual(marks(undoLast(open, t)), marks(b));
  // Undo of something else (a player taken out) leaves the locks alone.
  const out = takeOut(b, t, players[9].id);
  assert.deepEqual(marks(undoLast(out, t)), marks(b));
  // Nothing to do: no step added.
  assert.equal(lockAhead(b, t, 5, true), b);
  assert.equal(lockAhead(s, t, 0, true), s, "the shift on the floor can't be locked");
}

// ── B. A locked or hand-set shift with the same five as the shift before, at other spots, reaches the floor at those spots ──
{
  // The Auditor's game (seed 20091): 6-minute quarters, 2-minute shifts, three at a time, six here.
  const kids: BasketballPlayer[] = [
    { id: "100", name: "A", role: "guard", position: "1" }, { id: "101", name: "B", role: "front" }, { id: "102", name: "C", role: "guard", position: "1" },
    { id: "103", name: "D", role: "front" }, { id: "104", name: "E", role: "guard" }, { id: "105", name: "F", role: "front", position: "5" }, { id: "106", name: "G", role: "guard" },
  ] as BasketballPlayer[];
  const input: RotationInput = {
    players: kids,
    settings: { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 6, shiftMinutes: 2, guardSpots: 2, frontSpots: 3, flexShifts: 2, subSize: 3, groupLayout: "guards-front", periods: 4 } as BasketballSettings,
    order: ["104", "101", "100", "106", "102", "105", "103"],
    absentIds: ["103"],
  };
  const t = 30_000;
  const s = settle(startClock(startState(input), 0), t);
  const plan = upcomingPlan(s);
  const ahead = shiftsAhead(s);
  // The spots are the game's own floor (players who stay keep their spot; whoever comes in takes the spot left),
  // the same as main plays this game: 104 102 106 at shift 2, then 100 in for 106 at spot 3.
  assert.deepEqual(plan.shifts[ahead.indexOf(2)], ["104", "102", "106", "101", "105"]);
  assert.deepEqual(plan.shifts[ahead.indexOf(3)], ["104", "102", "100", "101", "105"]);
  // 106 takes 100's place (spot 3) in shift 3: the same five as shift 2. The loop below puts 106 at every other spot.
  const edited = editAhead(s, t, 3, "106", "100");
  const at3 = playTo(edited, t, 3).s;
  assert.equal(currentShift(at3), 3);
  assert.deepEqual(floor(at3), ["104", "102", "106", "101", "105"], "104 at 1, 102 at 2, 106 at 3");
  // And at every other spot.
  const five = plan.shifts[ahead.indexOf(3)];
  for (let spot = 0; spot < 5; spot++) {
    const want = five.map((id, k) => (k === spot ? "106" : id));
    if (want.filter((id) => id === "106").length !== 1) continue;
    assert.deepEqual(floor(playTo(editAhead(s, t, 3, "106", five[spot]), t, 3).s), want, `106 at spot ${spot + 1}`);
  }
  // A plain lock (no hand move) on a shift whose five equals the one before, at other spots.
  const two = plan.shifts[ahead.indexOf(2)];
  const traded = [two[3], two[1], two[2], two[0], two[4]];
  const pinned = lockAhead(s, t, 3, true);
  const scripted: LiveState = { ...pinned, script: pinned.script!.map((f, i) => (i === 3 ? traded : f)) };
  assert.deepEqual(floor(playTo(scripted, t, 3).s), traded);
  // The quiet sub has also happened by the time anything else is done: the next sub goes on from the locked spots.
  const later = playTo(scripted, t, 4).s;
  assert.deepEqual(floor(later), upcomingPlan(scripted).shifts[ahead.indexOf(4)]);

  // From a plan made before the game (the Auditor's t6): shift 3 hand-set to shift 2's five, spots 1 and 4 traded.
  const before = plannedShifts(base);
  const same = [before[2][3], before[2][1], before[2][2], before[2][0], before[2][4]];
  const pre = withPlan(base, { customShifts: before.map((f, i) => (i === 3 ? same : f)), lockedShifts: [3], handMoves: [{ shift: 3, playerId: same[0] }, { shift: 3, playerId: same[3] }], planSource: "app" });
  const game = playTo(startClock(startState(pre), 0), 0, 3).s;
  assert.equal(currentShift(game), 3);
  assert.deepEqual(floor(game), same, "the hand-set spots are on the floor");
}

// B, continued: reading the floor never loops. (It did, with a lock in the game and the coach's own pick waiting
// for the next sub: the quiet sub asked for the floor, which asked for the quiet sub.)
{
  const t = 30_000;
  let s = settle(startClock(startState(base), 0), t);
  s = lockAhead(s, t, 3, true);
  const on = floor(s);
  const bench = players.map((p) => p.id).filter((id) => !on.includes(id));
  // The coach picks the next five by hand, then the sub time comes and goes.
  s = setNextFive(s, [bench[0], ...on.slice(1)]);
  for (let now = t; now < 12 * 60_000; now += 20_000) {
    s = settle(s, now);
    assert.equal(floor(s).length, 5);
    if (subDue(s) && now % 60_000 === 0) s = makeSub(s, now);
  }
  // And with a pick against a plan that keeps the same five on.
  const five = players.slice(0, 5);
  const same: RotationInput = { players: five, settings, order: five.map((p) => p.id) };
  let x = settle(startClock(startState(same), 0), t);
  x = lockAhead(x, t, 2, true);
  x = setNextFive(x, floor(x).slice().reverse());
  for (let now = t; now < 8 * 60_000; now += 15_000) assert.equal(floor(settle(x, now)).length, 5);
}

// ── C. The coach's own plan and a lineup change: the preview is what apply does (nothing is filled, and it says so) ──
{
  const pinned = withPlan(base, lockShift({ input: base, shift: 3, locked: true }));
  const mine = withPlan(base, takeOwnPlan(pinned));
  assert.equal(mine.planSource ?? "own", "own");
  const away = mine.customShifts![3].find((id) => !mine.customShifts![0].includes(id)) ?? mine.customShifts![3][0];
  const after: RotationInput = { ...mine, absentIds: [away] };
  const preview = lockChanges({ before: mine, after, rules });
  const done = applyLockChanges({ before: mine, after, rules });
  assert.deepEqual(done.changes, preview, "preview and apply agree, field for field");
  assert.deepEqual(preview.filled, [], "the coach's own plan is never filled in for them");
  const where = mine.customShifts!.flatMap((f, shift) => (f.includes(away) ? [shift] : []));
  assert.deepEqual(preview.needsCoach, where.map((shift) => ({ shift, outId: away })));
  assert.deepEqual(preview.kept, [3]);
  assert.deepEqual(done.customShifts, mine.customShifts, "the plan is saved as the coach wrote it");
  assert.deepEqual([done.lockedShifts, done.planSource], [[3], "own"]);
  assert.equal(done.warnings.length, 1, "and it says so");
  assert.ok(done.warnings[0].startsWith(`${nameOf(away)} can't play but is still in shift`), done.warnings[0]);
  assert.ok(done.warnings[0].includes("press Rebalance"));
  assert.ok(!ID.test(done.warnings.join(" ")));
  // Nobody away: nothing to say.
  const calm = applyLockChanges({ before: mine, after: { ...mine, absentIds: [] }, rules });
  assert.deepEqual([calm.warnings, calm.changes.needsCoach, calm.changes.kept], [[], [], [3]]);
  // The app's plan still fills, and preview still equals apply.
  const appAfter: RotationInput = { ...pinned, absentIds: [away] };
  const appDone = applyLockChanges({ before: pinned, after: appAfter, rules });
  assert.deepEqual(appDone.changes, lockChanges({ before: pinned, after: appAfter, rules }));
  assert.deepEqual(appDone.changes.needsCoach, []);
  assert.ok(appDone.changes.filled.some((f) => f.shift === 3 && f.outId === away));
}

// ── D. A starter away: the message names the missing starter and who starts instead ──
// ── E. No message ever shows a player's id (no names passed in anywhere here) ──
{
  const pinned = withPlan(base, lockShift({ input: base, shift: 3, locked: true }));
  const starters = pinned.customShifts![0];
  for (const starter of starters) {
    const after: RotationInput = { ...pinned, absentIds: [starter] };
    const done = applyLockChanges({ before: pinned, after, rules });
    const first = done.changes.filled.find((f) => f.shift === 0);
    assert.ok(first && first.outId === starter, "the preview has the starting five's change");
    assert.equal(done.changes.startingFiveKept, false);
    assert.ok(done.warnings.includes(`Starting five: ${nameOf(starter)} can't play, so ${nameOf(first.inId)} starts in that place.`), done.warnings.join(" | "));
    // Every filled place is said, by name, for the starting five and for each locked shift.
    for (const f of done.changes.filled) assert.ok(done.warnings.some((w) => w.includes(nameOf(f.outId)) && w.includes(nameOf(f.inId))), `${JSON.stringify(f)} isn't said`);
    assert.ok(!ID.test(done.warnings.join(" ")), done.warnings.join(" | "));
    // The other four starters keep their spots.
    if (done.customShifts) assert.deepEqual(done.customShifts[0].filter((id) => id !== first.inId), starters.filter((id) => id !== starter));
  }
  // E, the locked-shift line: the away player by name with no names passed.
  const inThree = pinned.customShifts![3].find((id) => !starters.includes(id))!;
  const after: RotationInput = { ...pinned, absentIds: [inThree] };
  const done = applyLockChanges({ before: pinned, after, rules });
  const line = done.warnings.find((w) => w.startsWith("Shift 4 is locked"));
  assert.ok(line && line.includes(`${nameOf(inThree)} can't play`), done.warnings.join(" | "));
  assert.ok(!ID.test(done.warnings.join(" ")));
  assert.ok(!ID.test(rebalanceLineup({ input: withPlan(after, { customShifts: pinned.customShifts!, lockedShifts: [3], handMoves: [], planSource: "app" }), rules }).warnings.join(" ")));
  assert.ok(!ID.test(shiftNotes(withPlan(after, { customShifts: pinned.customShifts!, lockedShifts: [3], handMoves: [], planSource: "app" }), rules).map((n) => n.text).join(" ")));
  // A player with a blank name still isn't shown as an id.
  const blank: RotationInput = { ...pinned, players: players.map((p) => (p.id === inThree ? { ...p, name: " " } : p)) };
  assert.ok(!ID.test(applyLockChanges({ before: blank, after: { ...blank, absentIds: [inThree] }, rules }).warnings.join(" ")));
}

// ── F. The number of periods changed: the locks go, on apply, and it says so ──
for (const [from, to] of [[2, 4], [4, 2]] as const) {
  const start: RotationInput = { ...base, settings: { ...settings, periods: from } as BasketballSettings };
  const pinned = withPlan(start, lockShift({ input: start, shift: 2, locked: true }));
  const edit = editShift({ input: pinned, shift: 4, a: pinned.customShifts![4][0], b: players.map((p) => p.id).find((id) => !pinned.customShifts![4].includes(id))! })!;
  const before = withPlan(start, edit);
  assert.deepEqual(before.lockedShifts, [2, 4]);
  const after: RotationInput = { ...before, settings: { ...before.settings, periods: to } as BasketballSettings };
  const preview = lockChanges({ before, after, rules });
  assert.equal(preview.timingChanged, true, `${from} to ${to} periods is a timing change, even with the same period length`);
  assert.deepEqual(preview.kept, []);
  assert.deepEqual(preview.dropped, [{ shift: 2, reason: "periods" }, { shift: 4, reason: "periods" }]);
  assert.equal(preview.handMovesLost, 1);
  const done = applyLockChanges({ before, after, rules });
  assert.deepEqual(done.changes, preview);
  assert.deepEqual([done.customShifts, done.lockedShifts, done.handMoves, done.planSource], [null, [], [], null], "back to the generated rotation");
  assert.deepEqual(done.warnings, ["The number of periods changed, so 2 locked shifts were unlocked and 1 shift you changed by hand is no longer marked."]);
  // The coach's own plan: the marks go, the plan stays for the coach to rewrite, and it says so.
  const mine = withPlan(start, takeOwnPlan(before));
  const own = applyLockChanges({ before: mine, after: { ...mine, settings: after.settings }, rules });
  assert.deepEqual([own.customShifts, own.lockedShifts, own.handMoves, own.planSource], [mine.customShifts, [], [], "own"]);
  assert.equal(own.warnings.length, 1);
}
// Shift length and game length still drop them, with their own words.
{
  const pinned = withPlan(base, lockShift({ input: base, shift: 2, locked: true }));
  const done = applyLockChanges({ before: pinned, after: { ...pinned, settings: { ...settings, shiftMinutes: 4 } }, rules });
  assert.deepEqual(done.changes.dropped, [{ shift: 2, reason: "shift-length" }]);
  assert.deepEqual(done.warnings, ["The shift times changed, so 1 locked shift was unlocked."]);
  // Nothing about the timing changed: nothing said.
  assert.deepEqual(applyLockChanges({ before: pinned, after: pinned, rules }).warnings, []);
}

// ── I. A pinned plan of one or two shifts is read back as a plan, and keeps its lock ──
{
  const ids = (n: number) => players.slice(0, n).map((p) => p.id);
  const order = players.map((p) => p.id);
  // One planned shift, two at a time, locked: a plan, not starter spots.
  const one = { customShifts: [ids(5)], subSize: 2, lockedShifts: [0], handMoves: [], planSource: "app" as const };
  assert.deepEqual(readSavedPlan(one, order, order), { kind: "plan", fives: null, starterSpots: null, plan: [ids(5)] });
  // Two planned shifts, five at a time, shift 2 locked: a plan, not two fives.
  const two = { customShifts: [ids(5), players.slice(5, 10).map((p) => p.id)], subSize: 5, lockedShifts: [1], handMoves: [], planSource: "app" as const };
  assert.deepEqual(readSavedPlan(two, order, order), { kind: "plan", fives: null, starterSpots: null, plan: two.customShifts });
  // One planned shift at five at a time.
  assert.equal(savedPlanKind({ ...one, subSize: 5 }), "plan");
  // The coach's own short plan with a lock or a hand move on it, too.
  assert.equal(savedPlanKind({ ...two, planSource: "own" }), "plan");
  assert.equal(savedPlanKind({ ...one, lockedShifts: [], handMoves: [{ shift: 0, playerId: 1 }], planSource: "own" }), "plan");
  // With no marks, the same shapes read exactly as they always have.
  const plainOne = { customShifts: [ids(5)], subSize: 2, lockedShifts: [], handMoves: [], planSource: "own" as const };
  assert.deepEqual(readSavedPlan(plainOne, order, order), { kind: "starter-spots", fives: null, starterSpots: savedStarterSpots([ids(5)], 2), plan: null });
  const plainTwo = { customShifts: two.customShifts, subSize: 5 };
  assert.deepEqual(readSavedPlan(plainTwo, order, order), { kind: "fives", fives: savedFives(two.customShifts, 5, order, order), starterSpots: null, plan: null });
  assert.equal(savedPlanKind({ customShifts: [ids(5)], subSize: 5, planSource: null }), "fives");
  assert.equal(savedPlanKind({ customShifts: null, subSize: 2, lockedShifts: [1] }), "none");
  assert.equal(savedPlanKind({ customShifts: [ids(5), ids(5), ids(5)], subSize: 5 }), "plan");
  assert.equal(savedPlanKind({ customShifts: [ids(4)], subSize: 2 }), "plan", "as before: four players isn't starter spots");

  // The Auditor's game: four 8-minute quarters, whole-quarter shifts, two flex. Lock shift 2, save, read back.
  const quarters: RotationInput = { ...base, settings: { ...settings, periods: 4, halfMinutes: 8, shiftMinutes: 8, flexShifts: 2, subSize: 5 } as BasketballSettings };
  const shown = plannedShifts(quarters);
  assert.equal(shown.length, 2);
  const patch = lockShift({ input: quarters, shift: 1, locked: true });
  const saved = lineupPatch(patch);
  assert.deepEqual([saved.lockedShifts, saved.planSource], [[1], "app"]);
  const read = readSavedPlan({ ...saved, customShifts: saved.customShifts!.map((f) => f.map(String)), subSize: 5 }, order, order);
  assert.equal(read.kind, "plan");
  assert.deepEqual(read.plan, saved.customShifts!.map((f) => f.map(String)));
  assert.deepEqual(plannedShifts(withPlan(quarters, patch)), shown, "and the plan read back is the plan that was locked");
}

// ── The small ones ──
{
  // Fewer than five, one away: nobody already in the shift is called a stand-in.
  const three = roster(3);
  const small: RotationInput = { players: three, settings, order: three.map((p) => p.id) };
  const pinned = withPlan(small, lockShift({ input: small, shift: 2, locked: true }));
  const after: RotationInput = { ...pinned, absentIds: [three[0].id] };
  const preview = lockChanges({ before: pinned, after, rules });
  for (const f of preview.filled) assert.ok(!pinned.customShifts![f.shift].includes(f.inId), `${f.inId} was already in shift ${f.shift}`);
  assert.deepEqual(applyLockChanges({ before: pinned, after, rules }).changes, preview);

  // Nobody here: there's no plan to lock (the server would refuse a plan of empty fives).
  const nobody: RotationInput = { players: [], settings, order: [] };
  assert.deepEqual(lockShift({ input: nobody, shift: 2, locked: true }), { customShifts: null, lockedShifts: [], handMoves: [], planSource: null });

  // "Shifts changed" counts shifts whose players changed; the same five at other spots is counted on its own.
  const locked = withPlan(base, lockShift({ input: base, shift: 3, locked: true }));
  const re = rebalanceLineup({ input: locked, rules });
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
  assert.equal(re.summary.changedShifts, re.customShifts.filter((f, k) => !same(f, locked.customShifts![k])).length);
  assert.equal(re.summary.movedShifts, re.customShifts.filter((f, k) => same(f, locked.customShifts![k]) && f.join() !== locked.customShifts![k].join()).length);

  // Live Rebalance's "Shift N is locked" names the plan's own row, as the plan table does.
  const t = 30_000;
  let s = settle(startClock(startState(base), 0), t);
  s = lockAhead(s, t, 5, true);
  const gone = upcomingPlan(s).shifts[shiftsAhead(s).indexOf(5)].find((id) => !floor(s).includes(id))!;
  s = takeOut(s, t, gone);
  const targets = minuteTargets(s.players.filter((p) => !s.outIds.includes(p.id)).map((p) => p.id), 40 * 60);
  const plan = planRebalance(s, targets, rules, nameOf);
  assert.ok(plan.warnings.some((w) => w.startsWith("Shift 6 is locked") && w.includes(`${nameOf(gone)} can't play`)), plan.warnings.join(" | "));
  const line = rebalanceSummary(s, plan);
  assert.equal(typeof line.movedShifts, "number");
}

// Speed: one tap asks for the same plan several times (rows, minutes, notes); it's built once.
{
  const fresh: RotationInput = { ...base, order: [...base.order!].reverse() };
  const t0 = performance.now();
  plannedShifts(fresh);
  const first = performance.now() - t0;
  const t1 = performance.now();
  for (let i = 0; i < 20; i++) plannedShifts(fresh);
  const again = (performance.now() - t1) / 20;
  assert.ok(again <= Math.max(2, first), `a repeat call took ${again.toFixed(2)} ms (first ${first.toFixed(2)} ms)`);
  // Callers get their own copy: changing it doesn't change the next answer.
  const mine = plannedShifts(fresh);
  mine[0][0] = "changed";
  assert.notEqual(plannedShifts(fresh)[0][0], "changed");
}

console.log("basketball-lock-faults: ok");

// A lock that keeps a player sitting past the limit is said (Auditor 3, note 1).
{
  const { rebalance } = await import("../src/lib/basketball-rebalance.ts");
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const name = (id: string) => `Kid-${id}`;
  const input = {
    players: ids.map((id, i) => ({ id, group: (i < 3 ? "guard" : "front") as "guard" | "front", playedSec: 0, targetSec: 600, on: i < 5, stintSec: 0 })),
    spotOrder: ids.slice(0, 5),
    currentLeftSec: 0,
    shifts: [180, 180, 180, 180, 180],
    groups: [{ key: "guard" as const, label: "Guards", one: "guard", spots: [1, 2] }, { key: "front" as const, label: "Front", one: "front", spots: [3, 4, 5] }],
    rules: { ...rules, maxBenchSec: 360 },
  };
  // Four locked shifts in a row that leave "g" out: g sits 12 minutes with a 6-minute limit.
  const five = ["a", "b", "c", "d", "e"];
  const locked = rebalance({ ...input, locked: [five, five, five, five, null] } as never, name);
  assert.ok(locked.warnings.some((w) => w.includes("Kid-g sits 12 min in a row, past the 6 min limit")), locked.warnings.join(" | "));
  // Without locks the same game gives no such line.
  assert.ok(!rebalance(input as never, name).warnings.some((w) => w.includes("in a row, past the")));
}
console.log("basketball-lock-faults: sit-limit note ok");
