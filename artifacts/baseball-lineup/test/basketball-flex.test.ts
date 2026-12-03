import assert from "node:assert/strict";
import { buildRotation, DEFAULT_BASKETBALL_SETTINGS, formatClock, shiftSlots, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  applyFlex, canSetFlexMinutes, currentShift, flexDone, flexFive, flexIsNext, makeSub, nextSub, nextSubPairs, onCourtIds, planRebalance, applyRebalance,
  secondsToFlex, secondsToNextSub, setClock, setFlexIds, setFlexMinutes, settle, skipSub, startClock, startState, stopClock, subDue, swapPlayers, takeOut, undoLast, type LiveState,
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
const PICK = ["g1", "g4", "f1", "f5", "f6"];
const same = (a: string[], b: string[]) => assert.deepEqual([...a].sort(), [...b].sort());
const settings = { ...DEFAULT_BASKETBALL_SETTINGS, subSize: 5, shiftMinutes: 5, flexShifts: 1, flexMinutes: 1.5 };
const input = { players, settings, order: players.map((p) => p.id), flexIds: PICK };

// The schedule: 1st half untouched, 2nd half evened out before the last 1:30.
{
  const slots = shiftSlots(settings);
  const clocks = (period: number) => slots.filter((x) => x.period === period).map((x) => formatClock(20 - x.startMin));
  assert.deepEqual(clocks(1), ["20:00", "15:00", "10:00", "5:00"]);
  assert.deepEqual(clocks(2), ["20:00", "15:20", "10:45", "6:05", "1:30"]);
  assert.deepEqual(slots.map((x) => x.flex), [false, false, false, false, false, false, false, false, true]);
  for (const flexMinutes of [0.25, 0.75, 1, 2, 3.2, 7, 19]) for (const shiftMinutes of [2.5, 4, 5, 7]) for (const periods of [2, 4]) {
    const s = shiftSlots({ ...settings, flexMinutes, shiftMinutes, periods });
    assert.ok(Math.abs(s.reduce((n, x) => n + x.minutes, 0) - 20 * periods) < 1e-6, "adds up to the game");
    assert.ok(s.every((x) => x.minutes > 0));
    assert.equal(s.filter((x) => x.flex).length, 1);
    assert.equal(s.at(-1)!.minutes, flexMinutes);
  }
  // Without a length, flex is whole shifts, as before.
  assert.equal(shiftSlots({ ...settings, flexMinutes: null, flexShifts: 2 }).filter((x) => x.flex).length, 2);
}

// The sheet: 5-for-5 all game, nearly even minutes, and the picks on the flex row.
{
  const r = buildRotation(input);
  const rows = r.halves.flatMap((h) => h.rows);
  assert.equal(rows.length, 9);
  assert.deepEqual(r.warnings.filter((w) => !/Big/.test(w)), []);
  rows.slice(1, 8).forEach((row) => assert.equal(row.in.length, 5));
  const mins = r.minutes.map((m) => m.minutes);
  assert.ok(Math.max(...mins) - Math.min(...mins) < 0.5, `even: ${mins}`);
  same(rows[8].pick!.ids, PICK);
  same(rows[8].pick!.in, ["g1", "f1"]);
  same(rows[8].pick!.out, ["g3", "f4"]);
  assert.equal(buildRotation({ ...input, flexIds: null }).halves[1].rows[4].pick, null);
  assert.ok(buildRotation({ ...input, settings: { ...settings, flexMinutes: 25 } }).warnings[0].includes("shorter than a period"));
}

/** Play the game on the clock, making each sub when it comes due. */
function playTo(s: LiveState, half: number, clock: number, t = { now: 0 }): LiveState {
  for (let guard = 0; guard < 1000; guard++) {
    if (s.runningSince === null) s = startClock(s, t.now);
    if (subDue(s)) s = makeSub(s, t.now);
    if (s.half === half && s.clockSec <= clock + 1e-6) return stopClock(s, t.now);
    t.now += 5000;
    s = settle(s, t.now);
  }
  throw new Error("never got there");
}

// Live: the flex sub comes up like any other, with who goes in for whom, and Undo works.
{
  let s = playTo(startState(input), 2, 100);
  same(onCourtIds(s), B);
  assert.equal(secondsToFlex(s), 10);
  assert.equal(secondsToNextSub(s), 10);
  assert.ok(flexIsNext(s) && !subDue(s));
  same(nextSub(s).in, ["g1", "f1"]);
  s = setClock(s, 0, 90);
  assert.ok(subDue(s), "due at 1:30");
  assert.equal(nextSubPairs(s).length, 2);
  const before = s;
  s = makeSub(s, 0);
  same(onCourtIds(s), PICK);
  assert.ok(flexDone(s) && !subDue(s));
  assert.deepEqual(nextSub(s), { in: [], out: [] });
  // A swap after that stays put: nothing tries to undo it.
  const swapped = swapPlayers(s, 0, "g1", "g2");
  assert.ok(onCourtIds(swapped).includes("g2") && !subDue(swapped));
  same(onCourtIds(undoLast(s, 0)), B);
  assert.equal(flexDone(undoLast(s, 0)), false);
  assert.match(describeChange(before, s, (id) => id), /in/);
  assert.doesNotMatch(describeChange(before, s, (id) => id), /rebalanced/);
  assert.equal(subDue(skipSub(before, 0)), false, "skipping the flex leaves the five on");
}

// No picks: nothing is forced; picking late (even during the flex) still works.
{
  let s = playTo(startState({ ...input, flexIds: null }), 2, 100);
  assert.equal(secondsToNextSub(s), null);
  assert.equal(secondsToFlex(s), 10);
  assert.equal(makeSub(s, 0), s, "no accidental rotation sub into the flex");
  s = setClock(s, 0, 60);
  assert.equal(subDue(s), false);
  s = setFlexIds(s, PICK);
  assert.equal(subDue(s), true);
  same(onCourtIds(makeSub(s, 0)), PICK);
  assert.match(describeChange(setFlexIds(s, []), s, (id) => id), /picked the closing group/);
}

// Put them in early, and a pick who left the game is covered.
{
  let s = playTo(startState(input), 2, 400);
  same(onCourtIds(applyFlex(s, 0)), PICK);
  assert.equal(subDue(setClock(applyFlex(s, 0), 0, 90)), false);
  s = takeOut(s, 0, "f6");
  assert.equal(flexFive(s).length, 5);
  assert.ok(!flexFive(s).includes("f6"));
  same(flexFive(setFlexIds(s, [])), []);
}

// After a Rebalance, the plan runs up to the flex and the picks still go in.
{
  let s = swapPlayers(playTo(startState(input), 2, 1000), 0, "g1", "g3");
  const plan = planRebalance(s, minuteTargets(players.map((p) => p.id), 2400), DEFAULT_REBALANCE_RULES);
  assert.equal(plan.shifts.length, 3, "the planned shifts left before the flex");
  s = playTo(applyRebalance(s, 0, plan), 2, 90);
  if (subDue(s)) s = makeSub(s, 0);
  same(onCourtIds(s), PICK);
}

// The length can change until the last period starts, not after.
{
  const first = playTo(startState(input), 1, 300);
  const longer = setFlexMinutes(first, 3);
  assert.equal(longer.settings.flexMinutes, 3);
  assert.equal(currentShift(longer), currentShift(first));
  const second = playTo(startState(input), 2, 600);
  assert.equal(canSetFlexMinutes(second), false);
  assert.equal(setFlexMinutes(second, 3), second);
}

console.log("basketball-flex: all checks passed");

// Our bench flips sides when teams switch baskets.
{
  const { benchSideNow } = await import("../src/lib/basketball-live.ts");
  const at = (half: number, phase: "live" | "halftime", periods = 2) => benchSideNow({ half, phase, settings: { ...settings, periods } }, "left");
  assert.deepEqual([at(1, "live"), at(1, "halftime"), at(2, "live")], ["left", "right", "right"]);
  assert.deepEqual([at(1, "halftime", 4), at(2, "live", 4), at(2, "halftime", 4), at(4, "live", 4)], ["left", "left", "right", "right"]);
  assert.equal(benchSideNow({ half: 1, phase: "live", settings }, null), null);
  console.log("bench side: all checks passed");
}
