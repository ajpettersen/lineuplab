// Time put back after a period ends, overtime, and filling an empty spot.
import assert from "node:assert/strict";
import { addOvertime, addTimeout, addToCourt, bench, benchSideNow, cancelOvertime, elapsedGameSec, makeSub, manualSub, nudgeClock, onCourtIds, openSpots, overtimeIsNext, putBack, setClock, settle, startClock, startState, stopClock, subDue, takeOut, teamFoulsOf, addFoul, timeoutsLeft, trackStints, undoLast, courtSpots, type LiveState } from "../src/lib/basketball-live.ts";
import { describeChange } from "../src/lib/basketball-live-sync.ts";
import { periodName, periodShort, type BasketballPlayer, type RotationInput } from "../src/lib/basketball-rotation.ts";

const make = (guards: number, front: number): BasketballPlayer[] => [
  ...Array.from({ length: guards }, (_, i) => ({ id: `g${i + 1}`, name: `G${i + 1}`, role: "guard", big: false })),
  ...Array.from({ length: front }, (_, i) => ({ id: `f${i + 1}`, name: `F${i + 1}`, role: "front", big: i > 3 })),
];
const input = (players: BasketballPlayer[], over: object = {}): RotationInput => ({
  players,
  settings: { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, flexMinutes: null, subSize: 2, groupLayout: "guards-front", ...over },
  order: players.map((p) => p.id),
});
const T = 1_000_000;
/** Play this many seconds (stopping at the end of the period), subbing when due is up to the test. */
const play = (s: LiveState, sec: number): LiveState => trackStints(stopClock(settle(trackStints(startClock(s, T)), T + sec * 1000), T + sec * 1000));
const total = (s: LiveState) => Object.values(s.playedSec).reduce((a, b) => a + b, 0);
const ok = (s: LiveState) => assert.ok(Math.abs(total(s) - elapsedGameSec(s) * 5) < 0.01, `${total(s)} vs ${elapsedGameSec(s) * 5}`);

// ── Time back ──
let s = trackStints(startState(input(make(4, 6))));
s = play(s, 1200);
assert.equal(s.phase, "halftime");
const five = onCourtIds(s);
// A sub during the break, then the ref puts 0:30 back: those who finished the half lose it, not the new five.
const subbed = trackStints(makeSub(s, T));
const back = nudgeClock(subbed, T, 30);
assert.deepEqual([back.phase, back.half, back.clockSec, back.runningSince], ["live", 1, 30, null]);
for (const id of five) assert.equal(back.playedSec[id], 1170);
ok(back);
assert.match(describeChange(subbed, back, (x) => x), /put 0:30 back/);
// Play it out: halftime again, then the second half starts at 20:00.
const again = play(trackStints(back), 40);
assert.deepEqual([again.phase, again.half], ["halftime", 1]);
ok(again);
const second = startClock(again, T);
assert.deepEqual([second.half, second.clockSec], [2, 1200]);
// Nothing changed at halftime: same thing. Taking time off a finished period does nothing.
assert.equal(startClock(s, T).half, 2);
assert.equal(nudgeClock(s, T, -60), s);
// Put back by mistake: set it to 0 and end the half.
const oops = startClock(setClock(back, T, 0), T);
assert.equal(settle(oops, T).phase, "halftime");
ok(settle(oops, T));

// ── Final, and overtime ──
let end = play(play(s, 1200), 0);
assert.equal(end.phase, "final");
assert.equal(startClock(end, T), end);
const late = setClock(end, T, 30);
assert.deepEqual([late.phase, late.half, late.clockSec], ["live", 2, 30]);
ok(late);
assert.equal(play(trackStints(late), 30).phase, "final");

end = addFoul(end, "f1");
let ot = addOvertime(end, 3);
assert.ok(overtimeIsNext(ot));
assert.equal(cancelOvertime(ot).phase, "final");
assert.equal(cancelOvertime(ot).settings.overtimes!.length, 0);
assert.equal(elapsedGameSec(ot), 2400);
assert.equal(subDue(ot), false);
// Time back from the overtime break drops the overtime.
assert.deepEqual([setClock(ot, T, 20).half, setClock(ot, T, 20).settings.overtimes], [2, []]);
ot = trackStints(startClock(ot, T));
assert.deepEqual([ot.half, ot.clockSec], [3, 180]);
ot = trackStints(stopClock(settle(ot, T + 60_000), T + 60_000));
assert.equal(elapsedGameSec(ot), 2460);
ok(ot);
assert.equal(subDue(ot), false);
assert.equal(setClock(ot, T, 999).clockSec, 180); // no more than the overtime itself
// Subs by hand, and Undo, without planned subs coming back.
const inn = bench(ot)[0];
const out = onCourtIds(ot)[0];
const man = manualSub(ot, T, [...onCourtIds(ot).filter((id) => id !== out), inn]);
assert.ok(onCourtIds(man).includes(inn) && !onCourtIds(man).includes(out));
assert.equal(subDue(undoLast(man, T)), false);
assert.equal(subDue(undoLast({ ...ot, undo: [{ ...ot, subsMade: 2 }] } as LiveState, T)), false);
// Fouls and baskets carry over; everyone gets one more timeout.
assert.equal(teamFoulsOf(ot), 1);
assert.equal(benchSideNow(ot, "left"), "right");
assert.equal(timeoutsLeft(addTimeout(ot, "us"), "us", { count: 2, per: "half" }), 2);
assert.equal(timeoutsLeft(end, "us", { count: 2, per: "half" }), 2);
// Ends final; a second overtime works.
ot = play(ot, 200);
assert.equal(ot.phase, "final");
ok(ot);
const ot2 = play(addOvertime(ot, 2), 500);
assert.deepEqual([ot2.phase, elapsedGameSec(ot2)], ["final", 2400 + 180 + 120]);
ok(ot2);
assert.deepEqual([periodName(3, 2), periodName(6, 4), periodShort(5, 4)], ["OT", "OT2", "OT"]);
// Quarters, with a closing five.
let q = trackStints(startState({ ...input(make(4, 6), { periods: 4, halfMinutes: 8, flexMinutes: 2 }), flexIds: ["g1", "g2", "f1", "f2", "f3"] }));
for (let i = 0; i < 4; i++) q = play(q, 480);
assert.equal(q.phase, "final");
q = addOvertime(q, 4);
assert.equal(subDue(q), false);
q = play(q, 100);
assert.equal(subDue(q), false);
assert.equal(q.half, 5);

// ── Four on court ──
let four = play(trackStints(startState(input(make(3, 6)))), 60);
assert.equal(openSpots(four), 0);
four = takeOut(takeOut(four, T, "g1"), T, "g2");
assert.equal(onCourtIds(four).length, 4);
assert.equal(openSpots(four), 1);
const who = bench(four)[1];
const full = addToCourt(four, T, who);
assert.equal(onCourtIds(full).length, 5);
assert.ok(onCourtIds(full).includes(who));
assert.equal(new Set(courtSpots(full).map((x) => x.spot)).size, 5);
assert.equal(openSpots(full), 0);
assert.equal(addToCourt(full, T, bench(full)[0]), full); // never six
assert.equal(addToCourt(four, T, onCourtIds(four)[0]), four);
assert.deepEqual(onCourtIds(undoLast(full, T)), onCourtIds(four));
// Subs go on with five, nobody lost, and a guard who comes back joins the bench.
let on = putBack(full, T, full.players.find((p) => p.id === "g1")!);
for (let i = 0; i < 12; i++) {
  on = makeSub(on, T);
  assert.equal(new Set(onCourtIds(on)).size, 5);
  assert.equal(onCourtIds(on).length + bench(on).length, 8);
}
// Only four players left: nothing to add.
assert.equal(openSpots(startState(input(make(2, 2)))), 0);
console.log("basketball-periods: all checks passed");
