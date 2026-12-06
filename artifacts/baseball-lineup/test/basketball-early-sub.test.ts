// AJ's rule (2026-12-05): a manual sub in the middle of a shift changes only
// the rest of that shift. At the next sub time the planned five come on as
// planned (someone who came in early and is planned next just stays on), the
// plan for later shifts doesn't change, and nothing re-plans by itself.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  addToCourt, currentShift, upcomingPlan, makeSub, manualSub, openSpots, putBack, nextSub, onCourtIds, secondsToNextSub, setClock, settle, skipSub, startClock, startState, stopClock, subDue, swapPlayers, takeOut, undoLast,
  type LiveState,
} from "../src/lib/basketball-live.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4", "g5"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const sorted = (ids: string[]) => [...ids].sort();
const settings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 5, flexShifts: 0, flexMinutes: null };
const T = 0;

/** The game at a moment of the first half, stopped there; the planned subs before it made. */
function at(over: Partial<Parameters<typeof startState>[0]>, clockSec: number): LiveState {
  let s = stopClock(startClock(startState({ players, order: players.map((p) => p.id), settings, ...over }), T), T);
  s = setClock(s, T, clockSec);
  while (subDue(s)) s = makeSub(s, T);
  return s;
}

/** The fives on at each sub time still to come, as the clock gets there. */
function plan(s: LiveState, n: number): string[][] {
  return upcomingPlan(s).shifts.slice(0, n).map(sorted);
}

const ran = { early: 0, double: 0, walked: 0 };
const variants = [
  ["5 at a time", { settings: { ...settings, subSize: 5 } }],
  ["2 at a time", { settings: { ...settings, subSize: 2 } }],
  ["3 at a time", { settings: { ...settings, subSize: 3 } }],
] as const;

for (const [label, over] of variants) {
  for (const clockSec of [595, 450, 300, 1195]) {
    // 595 left = 10:05 into the half (just after the 10:00 sub, like Farmington), 450 = mid shift,
    // 300 = right at the 15:00 sub (made), 1195 = 5 s after tip-off.
    const s = at(over, clockSec);
    const shift = currentShift(s);
    const ahead = plan(s, 3);
    const on = onCourtIds(s);
    const benchIds = players.map((p) => p.id).filter((id) => !on.includes(id));
    const why = `${label}, ${clockSec}s left`;

    // 1. Someone planned for the next shift comes in early (AJ's Myles): he stays on, the next five are exactly the plan's.
    const early = benchIds.find((id) => ahead[0].includes(id));
    const leaving = on.find((id) => !ahead[0].includes(id)) ?? on[0];
    if (early) {
      ran.early++;
      const five = [...on.filter((id) => id !== leaving), early];
      const m = manualSub(s, T, five);
      assert.deepEqual(sorted(onCourtIds(m)), sorted(five), why);
      assert.equal(currentShift(m), shift);
      assert.equal(secondsToNextSub(m), secondsToNextSub(s), `${why}: the next sub time stays where it was`);
      assert.ok(!nextSub(m).out.includes(early), `${why}: ${early} came in early and is planned next, so he isn't taken out`);
      assert.deepEqual(plan(m, 3), ahead, `${why}: every later sub is the plan's`);
      // The same by tapping two players on the court display.
      const tapped = swapPlayers(s, T, leaving, early);
      assert.deepEqual(sorted(onCourtIds(tapped)), sorted(five));
      assert.deepEqual(plan(tapped, 3), ahead, `${why}: tap-to-sub keeps the plan too`);
      // With the clock running to the next sub time: it's due then (not before), and it's the plan's five.
      const toNext = secondsToNextSub(m);
      if (toNext !== null) {
        ran.walked++;
        assert.equal(subDue(setClock(m, T, clockSec - toNext + 1)), false);
        const due = setClock(m, T, clockSec - toNext - 1);
        const made = subDue(due) ? makeSub(due, T) : due;
        assert.deepEqual(sorted(onCourtIds(made)), ahead[0], `${why}: at the sub time`);
      }
      // A second early sub in the same shift keeps the same plan.
      const other = on.find((id) => id !== leaving && !ahead[0].includes(id));
      const second = benchIds.find((id) => id !== early && ahead[0].includes(id));
      if (other && second) assert.deepEqual(plan(manualSub(m, T, [...five.filter((id) => id !== other), second]), 3), ahead, `${why}: two early subs`);
      // Skipping the next sub: nobody changes then, and the sub after is the plan's.
      const skipped = skipSub(setClock(m, T, Math.max(1, clockSec - (toNext ?? 0) - 1)), T);
      if (toNext !== null) assert.deepEqual(sorted(onCourtIds(skipped)), sorted(five));
      // Someone going out is handled as before (from the five on court); nobody is lost.
      const out = takeOut(m, T, early);
      assert.ok(!onCourtIds(out).includes(early));
      assert.deepEqual(sorted(out.queues.flat()), sorted(players.map((p) => p.id).filter((id) => id !== early)));
      assert.ok(plan(out, 3).every((five) => five.length === 5));
    }

    // 2. A double shift (on now and planned next) is subbed out early: at the next sub he goes back on as planned.
    const double = on.find((id) => ahead[0].includes(id));
    const sitter = benchIds.find((id) => !ahead[0].includes(id));
    if (double && sitter) {
      ran.double++;
      const five = [...on.filter((id) => id !== double), sitter];
      const m = manualSub(s, T, five);
      assert.deepEqual(plan(m, 3), ahead, `${why}: the plan's fives after an early sub for a double shift`);
      assert.ok(nextSub(m).out.includes(sitter) && nextSub(m).in.includes(double), why);
      // Undo puts it all back.
      assert.deepEqual(plan(undoLast(m, T), 3), ahead);
    }
  }
}
// Every case above ran for most of the setups.
assert.ok(ran.early >= 9 && ran.double >= 6 && ran.walked >= 6, JSON.stringify(ran));

// A tap (or drag) while a sub is waiting changes that sub's five, as it always has: Sub made then
// puts the plan's five on with the two traded (the Auditor's case: Luke in for Brody before the 17:30 sub).
const tapRan = { stays: 0, leaves: 0, kept: 0 };
for (const [label, over] of variants) {
  const first = at(over, 1199);
  const toNext = secondsToNextSub(first)!;
  const fresh = setClock(first, T, 1199 - toNext - 4);
  const withEarly = (() => {
    // An early sub earlier in the shift, so a plan is kept when the sub comes due.
    const on = onCourtIds(first);
    const benchIds = players.map((p) => p.id).filter((id) => !on.includes(id));
    return setClock(manualSub(first, T, [...on.slice(1), benchIds[0]]), T, 1199 - toNext - 4);
  })();
  for (const [kind, waiting] of [["fresh", fresh], ["after an early sub", withEarly]] as const) {
    assert.ok(subDue(waiting), `${label}: a sub is waiting`);
    const next = sorted(onCourtIds(makeSub(waiting, T)));
    const on = onCourtIds(waiting);
    const benchIds = players.map((p) => p.id).filter((id) => !on.includes(id));
    for (const c of on) {
      for (const d of benchIds.slice(0, 3)) {
        const made = makeSub(swapPlayers(waiting, T, d, c), T);
        const expected = sorted(next.map((id) => (id === c ? d : id === d ? c : id)));
        assert.deepEqual(sorted(onCourtIds(made)), expected, `${label}, ${kind}: tap ${d} for ${c}, then Sub made`);
        if (next.includes(c)) tapRan.stays++;
        else tapRan.leaves++;
        if (waiting === withEarly) tapRan.kept++;
      }
    }
  }
}
assert.ok(tapRan.stays > 0 && tapRan.leaves > 0 && tapRan.kept > 0, JSON.stringify(tapRan));

// After an early sub, a player going out, a late arrival, or a player added to court keeps AJ's rule:
// the plan is changed the same way it would have been without the early sub, and nothing else.
const late = { id: "late", name: "late", role: "front" as const };
for (const [label, over] of variants) {
  const s = at(over, 450);
  const on = onCourtIds(s);
  const ahead = plan(s, 1)[0];
  const benchIds = players.map((p) => p.id).filter((id) => !on.includes(id));
  const early = benchIds.find((id) => ahead.includes(id))!;
  const leaving = on.find((id) => !ahead.includes(id))!;
  const m = manualSub(s, T, on.map((id) => (id === leaving ? early : id)));
  const steps: [string, (x: LiveState) => LiveState][] = [
    ["out (on court, staying next shift)", (x) => takeOut(x, T, on.find((id) => id !== leaving && ahead.includes(id))!)],
    ["out (on the bench)", (x) => takeOut(x, T, benchIds.find((id) => id !== early)!)],
    ["a late arrival", (x) => putBack(x, T, late)],
    ["out, then back in", (x) => putBack(takeOut(x, T, benchIds.find((id) => id !== early)!), T, players.find((p) => p.id === benchIds.find((id) => id !== early))!)],
  ];
  for (const [what, step] of steps) {
    const after = step(m);
    assert.deepEqual(plan(after, 3), plan(step(s), 3), `${label}: ${what} after an early sub`);
    // Still planned for the next shift (bringing someone back puts them next in, which can change that): stays on.
    if (plan(step(s), 1)[0].includes(early)) assert.ok(!nextSub(after).out.includes(early), `${label}: ${what}: ${early} still stays on`);
  }
  // Short of guards: everyone but one guard goes out, then a front player is added to court.
  const guards = players.filter((p) => p.role === "guard").map((p) => p.id);
  const short = (x: LiveState) => guards.slice(1).reduce((y, id) => takeOut(y, T, id), x);
  const sm = short(m);
  const ss = short(s);
  assert.ok(openSpots(sm) > 0 && openSpots(ss) > 0, `${label}: short of guards`);
  {
    const add = players.map((p) => p.id).find((id) => !onCourtIds(sm).includes(id) && !onCourtIds(ss).includes(id) && !guards.slice(1).includes(id))!;
    assert.deepEqual(plan(addToCourt(sm, T, add), 2), plan(addToCourt(ss, T, add), 2), `${label}: added to court after an early sub`);
  }
}

// Halftime: the coach puts their own five on for the start of the second half. That's the halftime sub;
// at the next sub time the plan's five come on, and the rest of the half is as planned.
for (const [label, over] of variants) {
  const half = settle(startClock(at(over, 1), T), T + 2000);
  assert.equal(half.phase, "halftime", label);
  assert.ok(subDue(half));
  const ahead = plan(half, 4);
  const planned = ahead[0];
  const benchIds = players.map((p) => p.id).filter((id) => !planned.includes(id));
  const five = [...planned.slice(1), benchIds[0]];
  const m = manualSub(half, T, five);
  assert.equal(subDue(m), false, `${label}: the halftime sub is made`);
  assert.deepEqual(sorted(onCourtIds(m)), sorted(five));
  // (At halftime the list starts with the halftime sub itself: here, the coach's five.)
  assert.deepEqual(plan(m, 4)[0], sorted(five));
  assert.deepEqual(plan(m, 4).slice(1), ahead.slice(1), `${label}: the second half as planned`);
}

// Nothing rebalances by itself: an early sub only offers it.
{
  const s = at(variants[0][1], 450);
  const on = onCourtIds(s);
  const benchIds = players.map((p) => p.id).filter((id) => !on.includes(id));
  const m = manualSub(s, T, [...on.slice(1), benchIds[0]]);
  assert.equal(m.offPlan, true, "Rebalance is offered");
  assert.equal(m.script ?? null, s.script ?? null, "but the plan isn't changed");
  assert.equal(makeSub(m, T).offPlan, false, "and once the plan's five are back on, it's on the plan again");
}

console.log("basketball-early-sub: ok", JSON.stringify(ran));
