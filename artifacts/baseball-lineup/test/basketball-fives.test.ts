import assert from "node:assert/strict";
import { fivesFromOrder, fivesOrder, fivesToShifts, flipFives, homeSpots, openSpot, savedFives, settleFives, tradeFives, type Fives } from "../src/lib/basketball-fives.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { courtSpots, makeSub, manualSub, nextSubPairs, nudgeClock, onCourtIds, settle, skipSub, startClock, startState, subDue, swapPlayers, takeOut, undoLast, type LiveState } from "../src/lib/basketball-live.ts";

const settings: BasketballSettings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 1, flexMinutes: 1.5, subSize: 5, groupLayout: "guards-front" };
// 5 guards and 5 front players can't make two fives by group; the coach can.
const roster = (n: number): BasketballPlayer[] => Array.from({ length: n }, (_, i) => ({ id: String.fromCharCode(97 + i), name: `P${String.fromCharCode(65 + i)}`, role: i % 2 ? "front" : "guard", big: i % 4 === 3 }));
const hereOf = (n: number) => roster(n).map((p) => p.id);
const input = (f: Fives, n: number, over: Partial<RotationInput> = {}): RotationInput => ({ players: roster(n), settings, order: fivesOrder(f), homes: homeSpots(f), ...over });
const bySpot = (s: LiveState) => courtSpots(s).sort((a, b) => a.spot! - b.spot!).map((x) => x.id);

const ten: Fives = { first: [..."abcde"], second: [..."fghij"], extras: [] };

// Trading: any player with any other, across fives or within one.
assert.deepEqual(tradeFives(ten, "a", "h").first, ["h", "b", "c", "d", "e"]);
assert.deepEqual(tradeFives(ten, "a", "h").second, ["f", "g", "a", "i", "j"]);
assert.deepEqual(tradeFives(ten, "a", "c").first, ["c", "b", "a", "d", "e"]);
assert.deepEqual(flipFives(ten), { first: ten.second, second: ten.first, extras: [] });

// Someone out: the second five's player at that spot moves up; back in = as before.
const out = settleFives(ten, [..."abdefghij"]);
assert.deepEqual(out, { first: ["a", "b", "h", "d", "e"], second: ["f", "g", null, "i", "j"], extras: [] });
assert.deepEqual(settleFives(ten, hereOf(10)), ten);
// The open spot can move within the second five, not to the first.
assert.deepEqual(tradeFives(out, "j", openSpot(2)).second, ["f", "g", "j", "i", null]);
assert.deepEqual(tradeFives(out, "a", openSpot(2)), out);
// With an extra, they take the place instead.
assert.deepEqual(settleFives({ ...ten, extras: ["k"] }, [..."abcdefgijk"]).second, ["f", "g", "k", "i", "j"]);

// Saved and read back, with 5 to 13 here; every player exactly once.
for (let n = 5; n <= 13; n++) {
  const f = fivesFromOrder(roster(n), settings, [], []);
  assert.deepEqual([...fivesOrder(f)].sort(), hereOf(n), `${n} here: everyone once`);
  assert.ok(f.first.every(Boolean));
  assert.deepEqual(savedFives(fivesToShifts(f), 5, fivesOrder(f), hereOf(n)), f, `${n} here: round trip`);
  // Nobody plays more than one shift more than anyone else.
  const r = buildRotation({ ...input(f, n), settings: { ...settings, flexShifts: 0, flexMinutes: null } });
  const mins = r.minutes.map((m) => m.minutes);
  assert.ok(Math.max(...mins) - Math.min(...mins) <= 5, `${n} here: ${mins}`);
  for (const spots of spotsByShift(r, roster(n)).values()) assert.equal(new Set(spots.values()).size, 5);
}
// A full plan of the coach's own isn't mistaken for two fives.
assert.equal(savedFives([ten.first, ten.second, ten.first, ten.second] as string[][], 5, [], hereOf(10)), null);
// Saved the same way for any subs at a time; one list at 1–4 is an older save (only the starters' spots).
for (const size of [1, 2, 3, 4, 5]) assert.deepEqual(savedFives(fivesToShifts(ten), size, fivesOrder(ten), hereOf(10)), ten);
// A coach's own two-shift sheet at 1–4 stays that: its order doesn't start with those players in that order.
assert.equal(savedFives([ten.first, ten.second] as string[][], 2, [..."acegibdfhj"], hereOf(10)), null);
assert.equal(savedFives([ten.first, ten.second] as string[][], 2, [], hereOf(10)), null);
assert.equal(savedFives([ten.first] as string[][], 2, [], hereOf(10)), null);
// Two or more open spots survive the server, which drops repeats in a list.
const two: Fives = { first: [..."abcde"], second: ["f", null, "g", null, "h"], extras: [] };
assert.deepEqual(savedFives(fivesToShifts(two).map((l) => [...new Set(l)]), 2, fivesOrder(two), hereOf(8)), two);

// The rotation is the two fives, over and over, at their spots (through the flex length).
const plan = buildRotation(input(ten, 10));
assert.deepEqual(plan.warnings, []);
const shifts = spotsByShift(plan, roster(10));
assert.equal(shifts.size, 8);
for (const [k, spots] of shifts) assert.deepEqual([1, 2, 3, 4, 5].map((x) => spots.get(x as 1)), k % 2 ? ten.second : ten.first);

// Nine here, five at a time: spot by spot (AJ, 2026-12-21). Each of the bench four goes in at their own spot, and
// the player at the spot nobody on the bench has (h, moved up for c) stays on.
const nine = spotsByShift(buildRotation(input(out, 9, { players: roster(10), absentIds: ["c"] })), roster(10));
assert.deepEqual([1, 2, 4, 5].map((x) => nine.get(1)!.get(x as 1)), ["f", "g", "i", "j"]);
assert.equal(nine.get(1)!.get(3), "h");

// On the court display: same fives, same spots.
let s = startClock(startState(input(ten, 10)), 0);
const run = (x: LiveState, sec: number) => nudgeClock(settle({ ...x, runningSince: null }, 0), 0, -sec);
assert.deepEqual(bySpot(s), ten.first);
s = run(s, 300);
assert.ok(subDue(s));
assert.deepEqual(nextSubPairs(s), ten.first.map((o, k) => ({ in: ten.second[k], out: o })));
const beforeSub = s;
s = makeSub(s, 0);
assert.deepEqual(bySpot(s), ten.second);
assert.deepEqual(bySpot(undoLast(s, 0)), ten.first);
// Skipping one doesn't lose the next: the other five still comes on.
let k = run(skipSub(beforeSub, 0), 300);
assert.ok(subDue(k));
assert.deepEqual(bySpot(makeSub(k, 0)), ten.second);
// All five early by hand: they're the plan's next five, so they just stay on at that sub, and the plan carries on after.
k = manualSub(run(startClock(startState(input(ten, 10)), 0), 100), 0, ten.second as string[]);
assert.deepEqual(bySpot(k), ten.second);
k = run(k, 200);
assert.equal(subDue(k), false, "nothing to change at 15:00");
k = run(k, 300);
assert.ok(subDue(k));
k = makeSub(k, 0);
assert.deepEqual(bySpot(k), ten.first, "10:00 is the plan's, as before the early sub");
// A tap while the sub is waiting changes that sub (as it always has): the player takes that spot and comes back around that way. Undo restores it.
const one = swapPlayers(beforeSub, 0, "h", "a");
assert.deepEqual(bySpot(one), ["h", "b", "c", "d", "e"]);
assert.deepEqual(bySpot(makeSub(one, 0)), ["f", "g", "a", "i", "j"]);
assert.deepEqual(undoLast(one, 0).homes, beforeSub.homes);
// Someone leaves: still five on, five different, every sub to the end.
let gone = takeOut(beforeSub, 0, "c");
for (let i = 0; i < 6; i++) {
  assert.equal(new Set(onCourtIds(gone)).size, 5);
  assert.ok(!onCourtIds(gone).includes("c"));
  assert.deepEqual(bySpot(gone).length, 5);
  gone = makeSub(gone, 0);
}
console.log("basketball-fives: all checks passed");
