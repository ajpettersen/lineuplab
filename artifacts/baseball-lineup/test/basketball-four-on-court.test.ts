// Only 4 on court (players taken out, the red "Only 4 on court" bar): trading
// a bench player and a court player must trade exactly those two. Since PR 78
// a mid-shift trade went through the coach's-five path, which padded the four
// back to five with the very player being taken off, so nothing changed.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  addToCourt, bench, currentShift, makeSub, manualSub, onCourtIds, openSpots, setClock, startClock, startState, stopClock, subDue,
  swapPlayers, takeOut, undoLast, upcomingPlan,
  type LiveState,
} from "../src/lib/basketball-live.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const sorted = (ids: string[]) => [...ids].sort();
const base = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 5, flexShifts: 0, flexMinutes: null };
const T = 0;

/** The game at a moment of the first half, stopped; with `makeDue`, the planned subs before it made. */
function at(subSize: number, clockSec: number, makeDue: boolean): LiveState {
  let s = stopClock(startClock(startState({ players, order: players.map((p) => p.id), settings: { ...base, subSize } }), T), T);
  s = setClock(s, T, clockSec);
  while (makeDue && subDue(s)) s = makeSub(s, T);
  return s;
}

/** Take guards out (the court's guards first) until only 4 are on court. */
function fourOn(s: LiveState): LiveState {
  for (const id of ["g1", "g2", "g3", "g4"].sort((a, b) => Number(onCourtIds(s).includes(b)) - Number(onCourtIds(s).includes(a)))) {
    if (onCourtIds(s).length === 4) break;
    s = takeOut(s, T, id);
  }
  return s;
}

const ran = { midShift: 0, waiting: 0, manual: 0, added: 0, five: 0 };

for (const subSize of [1, 2, 3, 5]) {
  for (const clockSec of [1195, 900, 450, 301]) {
    for (const makeDue of [true, false]) {
      const s = fourOn(at(subSize, clockSec, makeDue));
      const why = `${subSize} at a time, ${clockSec}s left${makeDue ? "" : ", sub waiting"}`;
      const on = onCourtIds(s);
      assert.equal(on.length, 4, `${why}: 4 on court`);
      assert.ok(openSpots(s) > 0, `${why}: the court is short`);
      const waiting = subDue(s);
      for (const out of on) {
        for (const inn of bench(s)) {
          const want = sorted(on.map((id) => (id === out ? inn : id)));
          // Both ways round: a drag or tap from the bench onto court, and from court onto the bench.
          for (const [a, b] of [[inn, out], [out, inn]]) {
            const x = swapPlayers(s, T, a, b);
            // With a sub waiting the trade goes into that sub instead (checked below).
            if (!waiting) {
              assert.deepEqual(sorted(onCourtIds(x)), want, `${why}: ${a} ↔ ${b} trades exactly those two`);
              assert.equal(currentShift(x), currentShift(s), `${why}: no sub time is used up`);
              assert.deepEqual(sorted(onCourtIds(undoLast(x))), sorted(on), `${why}: Undo puts it back`);
              // Add a player afterwards: back to five, the trade kept.
              const add = bench(x).find((id) => id !== out)!;
              const five = addToCourt(x, T, add);
              assert.deepEqual(sorted(onCourtIds(five)), sorted([...want, add]), `${why}: add a player after the trade`);
              ran.midShift++;
              ran.added++;
            }
          }
        }
      }
      // The coach's own four (Manual sub, one player changed): the same trade.
      if (!waiting) {
        const out = on[0];
        const inn = bench(s)[0];
        const four = on.map((id) => (id === out ? inn : id));
        assert.deepEqual(sorted(onCourtIds(manualSub(s, T, four))), sorted(four), `${why}: manual sub with 4 on court`);
        ran.manual++;
      }
    }
  }
}

// A sub waiting with 4 on court: the trade goes into that sub, and making it brings the bench player on.
for (const subSize of [1, 2, 3, 5]) {
  const s = fourOn(at(subSize, 900, false));
  assert.ok(subDue(s), `${subSize}: a sub is waiting`);
  const made = makeSub(s, T);
  // Someone staying on through that sub, and someone staying on the bench: the bench player takes their place.
  for (const out of onCourtIds(s).filter((id) => onCourtIds(made).includes(id))) {
    for (const inn of bench(s).filter((id) => !onCourtIds(made).includes(id))) {
      ran.waiting++;
      const after = makeSub(swapPlayers(s, T, inn, out), T);
      assert.ok(onCourtIds(after).includes(inn) && !onCourtIds(after).includes(out), `${subSize} at a time, waiting: ${inn} on for ${out}`);
      assert.equal(onCourtIds(after).length, 4, `${subSize} at a time, waiting: still 4 on court`);
    }
  }
}

// Five on court: unchanged (one court player and one bench player trade, nothing else).
for (const subSize of [1, 2, 3, 5]) {
  const s = at(subSize, 450, true);
  const on = onCourtIds(s);
  for (const out of on) {
    for (const inn of bench(s)) {
      const x = swapPlayers(s, T, inn, out);
      assert.deepEqual(sorted(onCourtIds(x)), sorted(on.map((id) => (id === out ? inn : id))), `${subSize}: 5 on court, ${inn} for ${out}`);
      assert.deepEqual(upcomingPlan(x).shifts.slice(1).map(sorted), upcomingPlan(s).shifts.slice(1).map(sorted), `${subSize}: 5 on court, later shifts as planned`);
      ran.five++;
    }
  }
}

assert.ok(ran.midShift > 100 && ran.waiting > 5 && ran.manual > 10 && ran.five > 50, JSON.stringify(ran));
console.log("basketball-four-on-court: ok", ran);
