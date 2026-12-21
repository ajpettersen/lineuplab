// The coach's first and second five with 1–4 subs at a time: the plan and the court display.
import assert from "node:assert/strict";
import { fivesOrder, homeSpots, type Fives } from "../src/lib/basketball-fives.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { addFoul, courtSpots, currentShift, isFlexShift, makeSub, manualSub, moveOnCourt, nextSubPairs, nudgeClock, onCourtIds, planRebalance, applyRebalance, projectMinutes, putBack, setNextFive, setSubSize, settle, startClock, startState, swapPlayers, takeOut, trackStints, undoLast, type LiveState } from "../src/lib/basketball-live.ts";

const base: BasketballSettings = { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 2, groupLayout: "guards-front" };
const A = ["A1", "A2", "A3", "A4", "A5"];
const B = ["B1", "B2", "B3", "B4", "B5"];
/** `n` players here; with fewer than 10 the second five has open spots. */
const fivesOf = (n: number): Fives => {
  const open = [3, 2, 4, 1, 0].slice(0, Math.max(0, 10 - n));
  return { first: A, second: B.map((id, k) => (open.includes(k) ? null : id)), extras: Array.from({ length: Math.max(0, n - 10) }, (_, i) => `E${i + 1}`) };
};
const playersOf = (f: Fives): BasketballPlayer[] =>
  fivesOrder(f).map((id) => ({ id, name: id, role: (id[0] === "E" ? Number(id[1]) % 2 : Number(id[1]) <= 2) ? "guard" : "front", big: id[1] >= "4" }));
const inputOf = (f: Fives, over: Partial<BasketballSettings> = {}): RotationInput => ({ players: playersOf(f), settings: { ...base, ...over }, order: fivesOrder(f), homes: homeSpots(f) });
const bySpot = (s: LiveState) => [1, 2, 3, 4, 5].map((k) => courtSpots(s).find((x) => x.spot === k)?.id);
const listed = (m: Map<CourtSpot, string>) => [1, 2, 3, 4, 5].map((k) => m.get(k as CourtSpot));
const run = (s: LiveState, sec: number) => nudgeClock(settle({ ...s, runningSince: null }, 0), 0, -sec);
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));

const ten = fivesOf(10);
const planOf = (f: Fives, over: Partial<BasketballSettings> = {}) => {
  const r = buildRotation(inputOf(f, over));
  return { r, shifts: [...spotsByShift(r, playersOf(f)).values()].map(listed) };
};

// Ten here, two at a time: always the same spot in the other five, never both guards or both bigs.
{
  const { r, shifts } = planOf(ten);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(shifts.slice(0, 6), [
    ["A1", "A2", "A3", "A4", "A5"],
    ["B1", "A2", "A3", "B4", "A5"],
    ["B1", "B2", "A3", "B4", "B5"],
    ["A1", "B2", "B3", "B4", "B5"],
    ["A1", "A2", "B3", "A4", "B5"],
    // Once a lap one fewer changes (lapSlide), so the same spots don't always get the extra turn.
    ["A1", "A2", "B3", "A4", "A5"],
  ]);
}
for (const size of [1, 2, 3, 4]) {
  const { shifts } = planOf(ten, { subSize: size });
  assert.deepEqual(shifts[0], A);
  shifts.forEach((five, i) => {
    five.forEach((id, k) => assert.equal(id![1], String(k + 1), `${size} at a time: everyone at their own spot`));
    if (i === 0) return;
    const changed = five.flatMap((id, k) => (id === shifts[i - 1][k] ? [] : [k + 1]));
    // `size` each sub; one fewer once a lap when 10 and `size` share a factor (2 and 4 at a time).
    assert.ok(changed.length === size || (size % 2 === 0 && changed.length === size - 1 && i % (10 / 2) === 0), `${size} at a time, shift ${i}: ${changed.length} changed`);
    if (size <= 2) assert.ok(!(changed.includes(1) && changed.includes(2)) && !(changed.includes(4) && changed.includes(5)));
  });
}
// Five at a time is the two fives trading places.
assert.deepEqual(planOf(ten, { subSize: 5 }).shifts.slice(0, 3), [A, B, A]);

// Any number here, any size, halves or quarters, flex or not: the same starters, five different
// players, everyone plays, and following every sub live is the sheet exactly, even reloading each time.
for (let n = 5; n <= 13; n++) for (const size of [1, 2, 3, 4, 5]) for (const over of [{}, { periods: 4, halfMinutes: 8, shiftMinutes: 3, flexShifts: 0 }, { flexMinutes: 1.5, shiftMinutes: 4 }]) {
  const f = fivesOf(n);
  const { r, shifts } = planOf(f, { ...over, subSize: size });
  const label = `${n} here, ${size} at a time, ${JSON.stringify(over)}`;
  assert.deepEqual(shifts[0], A, label);
  for (const five of shifts) assert.equal(new Set(five).size, 5, label);
  if (shifts.length * Math.min(size, n - 5) >= n - 5 && n > 5) assert.ok(r.minutes.every((m) => m.minutes > 0), label);
  // Players who stay on don't move (five at a time, the new five's own spots come first).
  if (size < 5) shifts.forEach((five, i) => i && five.forEach((id, k) => shifts[i - 1].includes(id) && assert.equal(shifts[i - 1][k], id, label)));
  if (size === 5) continue;
  let s = startState(inputOf(f, { ...over, subSize: size }));
  const rows = r.halves.flatMap((h) => h.rows).filter((x) => !x.flex);
  assert.deepEqual(bySpot(s), A, label);
  for (let i = 1; i < rows.length; i++) {
    const before = bySpot(s);
    const pairs = nextSubPairs(s);
    s = reload(makeSub(s, 0));
    assert.deepEqual(bySpot(s), shifts[i], `${label}, shift ${i}`);
    // "X in for Y" is exactly the spot X takes.
    // As many as the sheet changes: `size`, or one fewer once a lap (lapSlide).
    assert.equal(pairs.length, shifts[i].filter((id, k) => id !== shifts[i - 1][k]).length, label);
    assert.ok(pairs.length === Math.min(size, n - 5) || pairs.length === Math.min(size, n - 5) - 1, label);
    for (const p of pairs) assert.equal(bySpot(s).indexOf(p.in), before.indexOf(p.out), label);
  }
}

// Mostly in their own group, two at a time, with 8 to 13 here.
for (const n of [8, 9, 11, 12, 13]) {
  const f = fivesOf(n);
  const { shifts } = planOf(f, { flexShifts: 0 });
  const guard = new Map(playersOf(f).map((p) => [p.id, p.role === "guard"]));
  const off = shifts.flatMap((five) => five.map((id, k) => guard.get(id!) !== k < 2)).filter(Boolean).length;
  // 12 here (2 and 12 share a factor) slides once a lap for even minutes, which costs a little: 20 of 80.
  assert.ok(off / (shifts.length * 5) <= 0.25, `${n} here: ${off} of ${shifts.length * 5}`);
}

// Other layouts, and a Guards / Front split that isn't 2 + 3.
for (const over of [{ groupLayout: "five-out" }, { groupLayout: "perimeter-bigs" }, { groupLayout: "guards-forwards-center" }, { guardSpots: 3, frontSpots: 2 }] as Partial<BasketballSettings>[]) {
  for (const n of [7, 9, 10, 12]) for (const five of planOf(fivesOf(n), { ...over, subSize: 3 }).shifts) assert.equal(new Set(five).size, 5);
}

// ── During the game ──────────────────────────────────────────────────────
const tipped = (over: Partial<BasketballSettings> = {}) => trackStints(startClock(startState(inputOf(ten, over)), 0));
const sub = (s: LiveState) => trackStints(makeSub(run(s, 150), 0));

// Changing subs at a time keeps the five on court; the rest go on spot for spot.
{
  let s = setSubSize(sub(tipped()), 3);
  assert.deepEqual(bySpot(s), ["B1", "A2", "A3", "B4", "A5"]);
  s = sub(s);
  assert.deepEqual(bySpot(s), ["B1", "B2", "B3", "B4", "B5"]);
  // …and 5 at a time brings on everyone who's off, at their own spots.
  s = setSubSize(sub(setSubSize(s, 2)), 5);
  assert.deepEqual(bySpot(s), ["A1", "B2", "B3", "A4", "B5"]);
  assert.deepEqual(nextSubPairs(s).map((p) => p.in[1] === p.out[1]), [true, true, true, true, true]);
  assert.deepEqual(bySpot(sub(s)), ["B1", "A2", "A3", "B4", "A5"]);
}
// From five at a time to two: the same five stay on, then two spots at a time, never both guards.
for (const subs of [0, 1]) {
  let s = tipped({ subSize: 5 });
  for (let i = 0; i < subs; i++) s = sub(s);
  const five = bySpot(s);
  s = setSubSize(s, 2);
  assert.deepEqual(bySpot(s), five);
  for (let i = 0; i < 6; i++) {
    const before = bySpot(s);
    s = reload(sub(s));
    const changed = bySpot(s).flatMap((id, k) => (id === before[k] ? [] : [k + 1]));
    // Two, or one once a lap (lapSlide: 10 here and 2 at a time share a factor).
    assert.ok(changed.length === 2 || (changed.length === 1 && (s.subsMade % 5 === 0)), `${changed.length} changed at sub ${s.subsMade}`);
    assert.ok(!(changed.includes(1) && changed.includes(2)));
    bySpot(s).forEach((id, k) => assert.equal(id![1], String(k + 1)));
  }
}
// Fouled out: the same spot's player covers, they never come back on, and Undo-ing the foul brings them back in line.
{
  let s = sub(tipped()); // B1 A2 A3 B4 A5
  for (let i = 0; i < 5; i++) s = trackStints(addFoul(s, "A2", 1, 0));
  assert.deepEqual(bySpot(s), ["B1", "B2", "A3", "B4", "A5"]);
  let t = s;
  for (let i = 0; i < 10; i++) {
    t = reload(sub(t));
    assert.equal(new Set(bySpot(t)).size, 5);
    assert.ok(!bySpot(t).includes("A2") && !bySpot(t).includes(undefined));
  }
  s = addFoul(s, "A2", -1, 0);
  assert.ok(s.queues[0].includes("A2"));
  // Nobody at that spot on the bench: someone from the same group.
  const g = takeOut(takeOut(sub(tipped()), 0, "B2"), 0, "A2");
  assert.equal(bySpot(g)[1], "A1");
  assert.deepEqual(bySpot(undoLast(undoLast(g, 0), 0)), ["B1", "A2", "A3", "B4", "A5"]);
}
// A late arrival is next in, and everyone still gets five different spots.
{
  let s = putBack(sub(tipped()), 0, { id: "L", name: "L", role: "guard" });
  s = sub(s);
  assert.ok(onCourtIds(s).includes("L"));
  for (let i = 0; i < 12; i++) { s = reload(sub(s)); assert.equal(new Set(bySpot(s)).size, 5); assert.ok(!bySpot(s).includes(undefined)); }
}
// By hand: each one goes in at the spot of who they're in for, and Undo puts it back.
{
  const s = sub(tipped());
  const swapped = swapPlayers(s, 0, "B3", "B1");
  assert.deepEqual(bySpot(swapped), ["B3", "A2", "A3", "B4", "A5"]);
  assert.deepEqual(bySpot(undoLast(swapped, 0)), bySpot(s));
  const pairs = [{ in: "B5", out: "A2" }, { in: "B2", out: "A5" }];
  const mine = manualSub(s, 0, ["B1", "B5", "A3", "B4", "B2"], pairs);
  assert.deepEqual(bySpot(mine), ["B1", "B5", "A3", "B4", "B2"]);
  assert.deepEqual(bySpot(undoLast(reload(mine), 0)), bySpot(s));
  const next = setNextFive(s, ["B1", "B5", "A3", "B4", "B2"], pairs);
  assert.deepEqual(bySpot(makeSub(next, 0)), ["B1", "B5", "A3", "B4", "B2"]);
  // Two on court trade spots; the next ones in take over where they stand.
  const moved = moveOnCourt(s, 0, courtSpots(s), "A2", 5);
  assert.deepEqual(bySpot(moved), ["B1", "A5", "A3", "B4", "A2"]);
  assert.deepEqual(bySpot(undoLast(moved, 0)), bySpot(s));
  assert.equal(new Set(bySpot(makeSub(moved, 0))).size, 5);
}
// Minutes to the end add up, and Rebalance takes over with the five on court kept.
{
  const s = sub(tipped());
  const p = projectMinutes(s);
  assert.equal(Math.round(Object.values(p.sec).reduce((a, b) => a + b, 0) + p.openSec * 5), 40 * 60 * 5);
  const plan = planRebalance(s, new Map(s.players.map((x) => [x.id, { targetSec: 1200 }])), DEFAULT_REBALANCE_RULES);
  const r = applyRebalance(s, 0, plan);
  assert.deepEqual(bySpot(r), bySpot(s));
  assert.deepEqual(bySpot(undoLast(makeSub(r, 0), 0)), bySpot(s));
}
// The flex five goes in at the end.
{
  let s = { ...tipped(), flexIds: ["A1", "B2", "A3", "B4", "A5"] };
  for (let i = 0; i < 40 && !isFlexShift(s, currentShift(s)); i++) s = s.phase === "halftime" ? startClock(s, 0) : sub(s);
  s = makeSub(s, 0);
  assert.deepEqual([...onCourtIds(s)].sort(), ["A1", "A3", "A5", "B2", "B4"]);
}

// A game that started before this existed keeps the way it started, also when subs at a time changes.
{
  const { bySpot: _, ...old } = sub(tipped({ subSize: 5 }));
  const s = setSubSize(reload(old as LiveState), 2);
  assert.deepEqual(s.queues, old.queues);
  assert.equal(s.bySpot, undefined);
  assert.deepEqual(nextSubPairs(s), [{ in: "A1", out: "B1" }, { in: "A2", out: "B2" }]);
}
console.log("basketball-fives-subs: all checks passed");
