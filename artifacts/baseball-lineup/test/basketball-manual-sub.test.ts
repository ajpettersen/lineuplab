import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  applyRebalance, flexDone, makeSub, manualSub, nextFiveIds, nextSub, nextSubPairs, onCourtIds, pairsForFive, planRebalance, setClock, setFlexIds, setNextFive,
  settle, skipSub, startClock, startState, stopClock, subDue, takeOut, undoLast, type LiveState,
} from "../src/lib/basketball-live.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";
import { describeChange } from "../src/lib/basketball-live-sync.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const A = ["g1", "g2", "f1", "f2", "f3"];
const B = ["g3", "g4", "f4", "f5", "f6"];
const same = (a: string[], b: string[]) => assert.deepEqual([...a].sort(), [...b].sort());
const base = { players, order: players.map((p) => p.id), settings: { ...DEFAULT_BASKETBALL_SETTINGS, subSize: 5, shiftMinutes: 5, flexShifts: 1, flexMinutes: 1.5 } };
const begin = (over = {}) => stopClock(settle(startClock(startState({ ...base, ...over }), 0), 120_000), 120_000); // 18:00, first half
const everyone = players.map((p) => p.id);

for (const [label, over] of [
  ["rotation", {}],
  ["coach's own plan", { customShifts: [A, B, A, B, A, B, A, B] }],
  ["2 at a time", { settings: { ...base.settings, subSize: 2, shiftMinutes: 2.5 } }],
] as const) {
  const s = begin(over);
  const MINE = ["g1", "g3", "f1", "f4", "f5"];

  // Now: several at once, like for like, as one Undo; nobody is lost or doubled.
  assert.deepEqual(pairsForFive(s, MINE).length, 3, label);
  for (const p of pairsForFive(s, MINE)) assert.equal(p.in[0], p.out[0], "a guard for a guard, front for front");
  const now = manualSub(s, 120_000, MINE);
  same(onCourtIds(now), MINE);
  same(now.queues.flat(), everyone);
  assert.equal(now.subsMade, s.subsMade, "the planned sub still comes at its time");
  assert.equal(now.offPlan, true, "offers Rebalance");
  same(onCourtIds(undoLast(now, 120_000)), onCourtIds(s));
  assert.equal(manualSub(s, 120_000, onCourtIds(s)), s, "no change, no sub");
  const due = setClock(now, 120_000, 900);
  assert.ok(subDue(due), label);
  same(makeSub(due, 120_000).queues.flat(), everyone);

  // At the next sub: waits for its time, replaces the plan's, then the plan resumes.
  let w = setNextFive(s, MINE);
  same(onCourtIds(w), onCourtIds(s));
  same(nextSub(w).in, MINE.filter((id) => !onCourtIds(s).includes(id)));
  assert.equal(nextSubPairs(w).length, 3);
  assert.match(describeChange(s, w, (id) => id), /set the next sub/);
  same(nextSub(setNextFive(w, [])).in, nextSub(s).in);
  w = makeSub(setClock(w, 0, label === "2 at a time" ? 1050 : 900), 0);
  same(onCourtIds(w), MINE);
  assert.equal(subDue(w), false);
  assert.equal(nextFiveIds(w), null);
  same(nextFiveIds(undoLast(w, 0)) ?? [], MINE); // undoing the sub keeps the coach's pick for it
  assert.ok(nextSub(w).in.length > 0, "the plan carries on");
  assert.equal(nextFiveIds(skipSub(setNextFive(s, MINE), 0)), null, "skipped with its sub");
}

// The coach's own pairing is kept, even a guard for a front player; the rest pair like for like.
for (const over of [{}, { customShifts: [A, B, A, B, A, B, A, B] }]) {
  const s = begin(over);
  const five = ["g3", "g2", "f4", "f2", "f3"];
  const chosen = [{ in: "g3", out: "f1" }, { in: "f4", out: "g1" }];
  const sort = (p: { in: string; out: string }[]) => [...p].sort((a, b) => a.in.localeCompare(b.in));
  assert.deepEqual(sort(nextSubPairs(setNextFive(s, five, chosen))), sort(chosen));
  const place = (x: LiveState, id: string) => x.queues.flat().indexOf(id);
  for (const after of [manualSub(s, 0, five, chosen), makeSub(setNextFive(s, five, chosen), 0)]) {
    same(onCourtIds(after), five);
    same(after.queues.flat(), everyone);
    for (const p of chosen) assert.equal(place(after, p.in), place(s, p.out));
  }
  assert.equal(pairsForFive(s, five, [{ in: "g4", out: "g1" }]).length, 2, "a pairing that no longer fits is ignored");
}

// When a sub is already waiting, a manual sub is that sub.
{
  const waiting = setClock(begin(), 0, 890);
  assert.ok(subDue(waiting));
  const s = manualSub(waiting, 0, ["g1", "g3", "f1", "f4", "f5"]);
  assert.equal(subDue(s), false);
  assert.equal(s.subsMade, 1);
}

// After a 5-for-5 manual sub of the five planned next: they stay on at that sub, then the plan carries on.
{
  const s = manualSub(begin(), 120_000, B);
  same(onCourtIds(s), B);
  // The 15:00 sub changes nobody now, so the next sub shown is 10:00's.
  same(nextSub(s).in, A);
  assert.equal(subDue(setClock(s, 0, 890)), false, "nothing at 15:00");
  const later = setClock(s, 0, 590);
  assert.ok(subDue(later));
  same(nextSub(later).in, A);
}

// Keeping the same five through a sub, and then back to the plan.
{
  const s = setNextFive(begin(), A);
  assert.equal(subDue(setClock(s, 0, 890)), false);
  assert.equal(subDue(setClock(s, 0, 590)), true);
}

// A pick who leaves the game is covered; Rebalance clears it; the closing five still go in.
{
  let s = takeOut(setNextFive(begin(), ["g1", "g3", "f1", "f4", "f5"]), 0, "f5");
  assert.equal(new Set([...onCourtIds(s).filter((id) => !nextSub(s).out.includes(id)), ...nextSub(s).in]).size, 5);
  assert.ok(!nextSub(s).in.includes("f5"));
  const r = applyRebalance(s, 0, planRebalance(s, minuteTargets(everyone, 2400), DEFAULT_REBALANCE_RULES));
  assert.equal(nextFiveIds(r), null);
  s = setFlexIds(manualSub(begin(), 0, B), A) as LiveState;
  s = { ...s, half: 2, subsMade: 7, clockSec: 80 };
  assert.ok(subDue(s));
  s = makeSub(s, 0);
  same(onCourtIds(s), A);
  assert.ok(flexDone(s));
  same(onCourtIds(manualSub(s, 0, ["g1", "g3", "f1", "f2", "f3"])), ["g1", "g3", "f1", "f2", "f3"]);
}

// Undo takes back the "changed from the plan" note and returns the coach's pick for that sub.
{
  const pick = ["g1", "g3", "f1", "f4", "f5"];
  const set = setNextFive(begin(), pick);
  const back = undoLast(makeSub(set, 0), 0);
  assert.equal(back.offPlan, false);
  same(nextFiveIds(back) ?? [], pick);
  assert.equal(undoLast(manualSub(begin(), 0, B), 0).offPlan, false);
  assert.equal(manualSub(begin(), 0, B).offPlan, true);
}

console.log("basketball-manual-sub: all checks passed");
