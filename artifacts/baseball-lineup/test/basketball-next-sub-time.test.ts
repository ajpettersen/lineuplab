// "Next sub at …" names the next sub that really happens (PM, 2026-12-06).
// After an early Sub now the next shift's sub is already made, so its time
// changes nobody: the line, the countdown, the heads-up and the sub alert all
// go to the sub after it. Same when the coach already put the next five on.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  makeSub, manualSub, nextSub, onCourtIds, secondsToNextSub, setClock, setFlexIds, settle, startClock, startState, stopClock, subDue,
  type LiveState,
} from "../src/lib/basketball-live.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4", "g5"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const sorted = (ids: string[]) => [...ids].sort();
// 20-minute halves, 5-minute shifts: subs at 15:00, 10:00 and 5:00 (900, 600, 300 s left).
const base = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 5, flexShifts: 0, flexMinutes: null };
const T = 0;
const HEADS_UP_SEC = 30; // as on the court display

function at(settings: typeof base, clockSec: number, flexIds?: string[]): LiveState {
  let s = stopClock(startClock(startState({ players, order: players.map((p) => p.id), settings, ...(flexIds ? { flexIds } : {}) }), T), T);
  s = setClock(s, T, clockSec);
  while (subDue(s)) s = makeSub(s, T);
  return s;
}

/** What the court display shows and does as the clock runs from `s` to `untilSec` left: every second, the countdown, heads-up and alert. */
function walk(s: LiveState, untilSec: number) {
  const seen: { left: number; toNext: number | null; headsUp: boolean; due: boolean }[] = [];
  for (let left = Math.floor(s.clockSec); left >= untilSec; left--) {
    const x = setClock(s, T, left);
    const due = subDue(x);
    const toNext = secondsToNextSub(x);
    seen.push({ left, toNext, due, headsUp: !due && toNext !== null && toNext <= HEADS_UP_SEC && nextSub(x).in.length > 0 });
  }
  return seen;
}

/** The countdown always lands on the real sub time, the heads-up only shows in its last 30 s, and the alert only comes at it. */
function checkRunsTo(s: LiveState, subAt: number, why: string) {
  const seen = walk(s, subAt - 1);
  for (const w of seen) {
    if (w.left > subAt) {
      assert.equal(w.toNext, w.left - subAt, `${why}: at ${w.left}s left the line says the sub is at ${subAt}s`);
      assert.equal(w.due, false, `${why}: no sub alert at ${w.left}s left`);
      assert.equal(w.headsUp, w.left - subAt <= HEADS_UP_SEC, `${why}: heads-up at ${w.left}s left`);
    }
  }
  assert.equal(seen.find((w) => w.left === subAt - 1)!.due, true, `${why}: the alert comes at ${subAt}s`);
}

for (const subSize of [5, 3, 2]) {
  const settings = { ...base, subSize };
  const why = `${subSize} at a time`;

  // 1. Early Sub now at 16:40 (1000 s left): the 15:00 sub is made, so the next one is 10:00.
  {
    const s = at(settings, 1000);
    assert.equal(secondsToNextSub(s), 100, `${why}: before, the next sub is at 15:00`);
    const next = makeSub(s, T);
    assert.equal(secondsToNextSub(next), 400, `${why}: after Sub now, the next sub is at 10:00 (not 15:00)`);
    checkRunsTo(next, 600, `${why}, early Sub now`);
    // Sub now when it fires is the plan's next five.
    const ahead = makeSub(next, T);
    const made = makeSub(setClock(next, T, 599), T);
    assert.deepEqual(sorted(onCourtIds(made)), sorted(onCourtIds(ahead)), `${why}: the 10:00 sub is the plan's`);
    assert.equal(secondsToNextSub(made), 299, `${why}: then 5:00`);
  }

  // 2. Two early Sub nows in a row: 15:00 and 10:00 both made, so the next is 5:00.
  {
    const two = makeSub(makeSub(at(settings, 1000), T), T);
    assert.equal(secondsToNextSub(two), 700, `${why}: two early, next at 5:00`);
    checkRunsTo(two, 300, `${why}, two early`);
  }

  // 3. The coach puts the next shift's five on early, by hand: the 15:00 sub changes nobody (made quietly), so 10:00 is next.
  {
    const s = at(settings, 1000);
    const five = onCourtIds(makeSub(s, T));
    const m = manualSub(s, T, five);
    assert.deepEqual(sorted(onCourtIds(m)), sorted(five));
    assert.equal(secondsToNextSub(m), 400, `${why}: next five already on, next sub at 10:00`);
    checkRunsTo(m, 600, `${why}, next five on early`);
    assert.deepEqual(sorted(onCourtIds(makeSub(setClock(m, T, 599), T))), sorted(onCourtIds(makeSub(makeSub(s, T), T))), `${why}: the 10:00 five is the plan's`);
  }

  // 4. Nothing early: unchanged, the next shift's time.
  {
    const s = at(settings, 1000);
    checkRunsTo(s, 900, `${why}, on plan`);
  }

  // 5. Halftime. Early Sub now in the last shift of the half: there's no sub left this half, none at the half,
  // and the second half's first is at 15:00.
  {
    const s = at(settings, 200);
    assert.equal(secondsToNextSub(s), null, `${why}: last shift, no sub left this half`);
    const early = makeSub(s, T);
    assert.equal(secondsToNextSub(early), null, `${why}: still none this half`);
    const half = settle(startClock(early, T), 200_000);
    assert.equal(half.phase, "halftime");
    assert.equal(subDue(half), false, `${why}: the half's sub was already made`);
    const second = startClock(half, T);
    assert.equal(second.half, 2);
    assert.equal(secondsToNextSub(second), 300, `${why}: 2nd half, next at 15:00`);
    checkRunsTo(stopClock(second, T), 900, `${why}, 2nd half after early`);
    // Without the early one the half's sub is waiting at halftime, and then 15:00 is next as before.
    const plain = settle(startClock(s, T), 200_000);
    assert.equal(subDue(plain), true);
    const madeAtHalf = startClock(makeSub(plain, T), T);
    assert.equal(secondsToNextSub(madeAtHalf), 300);
  }
}

// 6. The flex (2nd half, the last 1:30): counts only once the coach picks; an early Sub now before the
// last planned sub makes the flex the next real one.
{
  const settings = { ...base, subSize: 5, flexShifts: 1, flexMinutes: 1.5 };
  // 2nd half subs at 15:20, 10:45, 6:05 and the flex at 1:30 (920, 645, 365, 90 s left).
  const PICK = ["g1", "g4", "f1", "f5", "f6"];
  const secondHalf = (flexIds?: string[]) => {
    let s = at(settings, 1, flexIds);
    s = settle(startClock(s, T), 1000);
    while (subDue(s)) s = makeSub(s, T);
    return stopClock(startClock(s, T), T);
  };
  /** The clock moved to `sec` left, with the planned subs on the way made. */
  const to = (s: LiveState, sec: number) => {
    let x = setClock(s, T, sec);
    while (subDue(x)) x = makeSub(x, T);
    return x;
  };
  // Picked: 6:05, then the flex at 1:30.
  {
    const s = to(secondHalf(PICK), 480);
    assert.equal(secondsToNextSub(s), 115, "next is 6:05");
    const early = makeSub(s, T);
    assert.equal(secondsToNextSub(early), 390, "Sub now early at 8:00: the flex at 1:30 is next");
    checkRunsTo(early, 90, "early before the flex");
    const flexed = makeSub(setClock(early, T, 89), T);
    assert.deepEqual(sorted(onCourtIds(flexed)), sorted(PICK), "the flex puts the picks on");
    assert.equal(secondsToNextSub(flexed), null);
  }
  // Not picked: early Sub now before 6:05 leaves nothing coming, so no next sub time.
  {
    const s = to(secondHalf(), 480);
    assert.equal(secondsToNextSub(s), 115);
    assert.equal(secondsToNextSub(makeSub(s, T)), null, "flex not picked: no next sub");
    // Picking it brings the flex time back.
    assert.equal(secondsToNextSub(setFlexIds(makeSub(s, T), PICK)), 390);
  }
  // Picked, but the picks are the five already on: the flex changes nobody, so there's no next sub.
  {
    const early = makeSub(to(secondHalf(PICK), 480), T);
    const same = setFlexIds(early, onCourtIds(early));
    assert.equal(secondsToNextSub(same), null, "flex picks already on: nothing at 1:30");
  }
}

console.log("basketball-next-sub-time: ok");
