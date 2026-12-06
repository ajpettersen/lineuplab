import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, shiftSlots, type BasketballPlayer, type BasketballSettings } from "../src/lib/basketball-rotation.ts";
import { swapInPlan } from "../src/lib/basketball-live-edit.ts";
import {
  applyRebalance,
  courtSpots,
  currentShift,
  makeSub,
  nextSubPairs,
  onCourtIds,
  secondsToNextSub,
  setClock,
  stopClock,
  subDue,
  swapPlayers,
  setFlexIds,
  setNextFive,
  settle,
  startClock,
  startState,
  upcomingPlan,
  upcomingSubs,
  type LiveState,
} from "../src/lib/basketball-live.ts";

// The court display's Subs page: every sub to come, lined up with upcomingPlan, with the next-sub line's own pairs.
const guards: BasketballPlayer[] = ["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard", position: null }));
const fronts: BasketballPlayer[] = ["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" }));
const players = [...guards, ...fronts];
const game = (settings: Partial<BasketballSettings>) => startState({ players, settings: { ...DEFAULT_BASKETBALL_SETTINGS, ...settings }, order: players.map((p) => p.id) });
const onSet = (s: LiveState) => courtSpots(s).map((x) => x.id).sort().join();
const sorted = (ids: string[]) => [...ids].sort().join();
const sec = (settings: BasketballSettings, i: number) => {
  const slots = shiftSlots(settings);
  return (slots.slice(0, i).reduce((a, x) => a + x.minutes, 0)) * 60;
};

/** upcomingSubs agrees with upcomingPlan, and with what the game does when it gets to each sub (first half). */
function check(s: LiveState, label: string) {
  const slots = shiftSlots(s.settings);
  const subs = upcomingSubs(s);
  const planned = subs.filter((x) => !x.waiting && !x.flex);
  const plan = upcomingPlan(s);
  assert.deepEqual(planned.map((x) => x.five), plan.shifts, `${label}: one row per planned sub time, same fives`);
  assert.deepEqual(planned.map((x) => x.shift), planned.map((_, k) => plan.firstShift + k).filter((i) => !slots[i].flex), `${label}: same sub times`);
  for (const x of subs) assert.ok(x.shift >= 0 && x.shift < slots.length, `${label}: shift ${x.shift} is a real shift`);
  let g = s;
  let prev = onSet(s);
  for (const x of subs) {
    if (x.flex || slots[x.shift].period !== 1) break;
    if (!x.waiting) g = settle(g, (sec(s.settings, x.shift) + 1) * 1000);
    const due = g.subsMade < currentShift(g);
    if (x.pairs.length) {
      assert.ok(due, `${label}: a sub is due at ${x.shift}`);
      assert.deepEqual(x.pairs, nextSubPairs(g), `${label}: pairs at ${x.shift} are the next-sub line's`);
      for (const p of x.pairs) assert.ok(x.five.includes(p.in) && !x.five.includes(p.out) && prev.split(",").includes(p.out), `${label}: ${p.in} for ${p.out}`);
    }
    if (due) g = makeSub(g, (sec(s.settings, x.shift) + 1) * 1000);
    assert.equal(onSet(g), sorted(x.five), `${label}: the five after the sub at ${x.shift}`);
    if (!x.pairs.length) assert.equal(sorted(x.five), prev, `${label}: same five stay on at ${x.shift}`);
    prev = onSet(g);
  }
  return subs;
}

for (const subSize of [2, 3, 5]) {
  const base = startClock(game({ subSize }), 0);
  const s = settle(base, 10_000);
  const subs = check(s, `${subSize} at a time`);
  assert.equal(subs.filter((x) => !x.waiting && !x.flex).length, shiftSlots(s.settings).filter((x) => !x.flex).length - 1);
  assert.deepEqual(subs[0].pairs, nextSubPairs(s), "the first is the next-sub line");

  // An early Sub now: the next sub time has nobody changing, and the rows still line up.
  const early = makeSub(s, 10_000);
  const e = check(early, `${subSize} at a time, early sub`);
  assert.deepEqual(e[0].pairs, [], "nothing happens at the next sub time after an early sub");
  assert.equal(e[0].five.join(), courtSpots(early).sort((a, b) => (a.spot ?? 9) - (b.spot ?? 9)).map((x) => x.id).join());

  // A next five picked by hand.
  const on = courtSpots(s).map((x) => x.id);
  const bench = players.map((p) => p.id).filter((id) => !on.includes(id));
  const mine = setNextFive(s, [...on.slice(0, 3), ...bench.slice(0, 2)]);
  const m = check(mine, `${subSize} at a time, hand-picked next five`);
  assert.equal(sorted(m[0].five), sorted([...on.slice(0, 3), ...bench.slice(0, 2)]));

  // A sub that's waiting comes first, in the current shift.
  const late = settle(s, (sec(s.settings, 1) + 20) * 1000);
  const w = check(late, `${subSize} at a time, waiting`);
  assert.ok(w[0].waiting && w[0].shift === 1, "the waiting sub is first");
  assert.deepEqual(w[0].pairs, nextSubPairs(late));
}

// No flex, late in the game, next five put on by hand: nothing past the last shift.
{
  const settings = { flexShifts: 0 };
  let s = startClock(game(settings), 0);
  s = settle(s, 20 * 60_000 + 1000);
  assert.equal(s.phase, "halftime");
  s = settle(startClock(s, 1_300_000), 1_300_000 + 16 * 60_000);
  const slots = shiftSlots(s.settings);
  assert.equal(currentShift(s), slots.length - 2, "second-to-last shift");
  const on = courtSpots(s).map((x) => x.id);
  const bench = players.map((p) => p.id).filter((id) => !on.includes(id));
  const mine = setNextFive(s, [...on.slice(0, 3), ...bench.slice(0, 2)]);
  for (const x of [s, mine, makeSub(mine, 1_300_000 + 16 * 60_000)]) {
    for (const sub of upcomingSubs(x)) assert.ok(sub.shift < slots.length, "no shift past the end");
    const planned = upcomingSubs(x).filter((y) => !y.waiting && !y.flex);
    assert.deepEqual(planned.map((y) => y.five), upcomingPlan(x).shifts);
  }
}

// In the flex with a closing five picked: it's waiting, first.
{
  let s = startClock(game({}), 0);
  s = settle(s, 20 * 60_000 + 1000);
  s = settle(startClock(s, 1_300_000), 1_300_000 + 17 * 60_000 + 40_000);
  const slots = shiftSlots(s.settings);
  assert.ok(slots[currentShift(s)].flex, "in the flex");
  assert.equal(upcomingSubs(s)[0]?.flex, true, "the flex shows with nobody picked");
  assert.deepEqual(upcomingSubs(s)[0].five, []);
  const five = players.slice(0, 5).map((p) => p.id);
  const picked = setFlexIds(s, five);
  const subs = upcomingSubs(picked);
  assert.equal(subs.length, 1);
  assert.ok(subs[0].waiting && subs[0].flex, "the closing five is waiting");
  assert.equal(sorted(subs[0].five), sorted(five));
  assert.deepEqual(subs[0].pairs, nextSubPairs(picked));
}

// What really happens, against the rows: run this period's clock down second by
// second, making each sub when it's due (as the court display does), until the
// flex or the end. Each row that changes someone is one of those subs, at its
// time, with the same pairs and five; a "Same five stay on" row has none; and
// the first is the one Court's "Next sub at" / SUB NOW names. (PM, 2026-12-06)
{
  const T = 0;
  const big: BasketballPlayer[] = [...["g1", "g2", "g3", "g4", "g5"].map((id) => ({ id, name: id, role: "guard" as const, position: null })), ...fronts];
  const ids = big.map((p) => p.id);
  const fiveOn = (s: LiveState) => onCourtIds(s);
  const owed = (s: LiveState) => { let x = s; for (let n = 0; n < 20 && subDue(x); n++) x = makeSub(x, T); return x; };
  /** Clock stopped at `clockSec` left in `half`, every sub before it made (or, with leaveOwed, the last one not made). */
  function at(settings: BasketballSettings, half: 1 | 2, clockSec: number, leaveOwed = false): LiveState {
    let s = stopClock(startClock(startState({ players: big, order: ids, settings }), T), T);
    if (half === 2) {
      s = owed(setClock(s, T, 1));
      s = owed(settle(startClock(s, T), 5000));
      assert.equal(s.phase, "halftime");
      s = owed(stopClock(startClock(s, 10_000), 10_000));
    }
    // Leaving one owed: every sub up to 10 seconds before made, then the clock runs past the next sub time.
    if (leaveOwed) s = owed(setClock(s, T, clockSec + 10));
    s = setClock(s, T, clockSec);
    return leaveOwed ? s : owed(s);
  }
  function truth(s: LiveState) {
    const slots = shiftSlots(s.settings);
    const happened: { left: number; pairs: { in: string; out: string }[][]; five: string }[] = [];
    let x = s;
    for (let left = Math.floor(x.clockSec); left >= 1; left--) {
      x = setClock(x, T, left);
      if (slots[currentShift(x)]?.flex) break;
      for (let n = 0; n < 20 && subDue(x); n++) {
        const pairs = nextSubPairs(x);
        x = makeSub(x, T);
        const last = happened.at(-1);
        if (last?.left === left) { last.pairs.push(pairs); last.five = sorted(fiveOn(x)); } else happened.push({ left, pairs: [pairs], five: sorted(fiveOn(x)) });
      }
    }
    return happened;
  }
  function agree(s: LiveState, label: string) {
    const slots = shiftSlots(s.settings);
    const len = s.settings.halfMinutes * 60;
    const now = Math.floor(s.clockSec);
    const rows = upcomingSubs(s).filter((r) => !r.flex && slots[r.shift].period === s.half);
    const real = truth(s);
    const shown = rows.filter((r) => r.pairs.length).map((r) => ({ left: r.waiting ? now : len - slots[r.shift].startMin * 60, five: sorted(r.five), pairs: r.pairs }));
    assert.deepEqual(shown.map((r) => [r.left, r.five]), real.map((r) => [r.left, r.five]), `${label}: the subs listed are the subs that happen, at their times`);
    shown.forEach((r, k) => { if (real[k].pairs.length === 1) assert.deepEqual(r.pairs, real[k].pairs[0], `${label}: pairs at ${r.left}`); });
    // Same five stay on: nothing happens at that time.
    for (const r of rows.filter((r) => !r.pairs.length)) assert.ok(!real.some((h) => h.left === len - slots[r.shift].startMin * 60), `${label}: nothing at shift ${r.shift}`);
    // The first change is the one Court shows.
    const first = shown[0];
    if (subDue(s)) {
      assert.ok(first && first.left === now, `${label}: SUB NOW is listed first`);
      assert.deepEqual(first.pairs, nextSubPairs(s), `${label}: with SUB NOW's pairs`);
    } else {
      const toNext = secondsToNextSub(s);
      assert.equal(first ? now - first.left : null, toNext, `${label}: first change is Court's "Next sub at"`);
      if (first) assert.deepEqual(first.pairs, nextSubPairs(s), `${label}: with Court's pairs`);
    }
    return { rows, real };
  }
  const SUB_TIMES = [1050, 900, 750, 600, 450, 300, 150];
  for (const flexShifts of [0, 1]) {
    for (const subSize of [2, 3, 5]) {
      const settings: BasketballSettings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, flexShifts, flexMinutes: null, subSize };
      for (const half of [1, 2] as const) {
        const why = `${subSize} at a time, ${flexShifts ? "flex" : "no flex"}, half ${half}`;
        const s = at(settings, half, 1140);
        agree(s, `${why}, 19:00`);
        // Early Sub now, then Save swaps on the Subs page.
        const early = makeSub(s, T);
        const e = agree(early, `${why}, early sub`);
        assert.deepEqual(e.rows[0].pairs, [], `${why}: 17:30 keeps the five after an early sub`);
        const plan = upcomingPlan(early);
        const row = plan.shifts.findIndex((f, k) => k > 0 && f.join() !== plan.shifts[k - 1].join());
        const benchId = ids.find((id) => !plan.shifts[row].includes(id))!;
        const swapped = applyRebalance(early, T, { ...plan, shifts: swapInPlan(plan.shifts, row, plan.shifts[row][0], benchId) });
        agree(swapped, `${why}, early sub then Save swaps`);
        // The next five tapped on by hand at 18:40, one swap at a time.
        let tapped = setClock(s, T, 1120);
        for (const p of nextSubPairs(tapped)) tapped = swapPlayers(tapped, T, p.out, p.in);
        assert.equal(sorted(fiveOn(tapped)), sorted(upcomingPlan(s).shifts[0]), `${why}: 17:30's five is on`);
        const t = agree(tapped, `${why}, next five tapped on at 18:40`);
        assert.deepEqual(t.rows[0].pairs, [], `${why}: 17:30 keeps the five`);
        // Picked as the next five and put on early.
        const on = fiveOn(s);
        const bench = ids.filter((id) => !on.includes(id));
        agree(makeSub(setNextFive(setClock(s, T, 1120), [...on.slice(0, 3), ...bench.slice(0, 2)]), T), `${why}, hand-picked five put on at 18:40`);
        // A sub waiting: 5 seconds after each sub time, not made yet (the last one before the flex too).
        for (const left of SUB_TIMES) {
          const w = at(settings, half, left - 5, true);
          if (!subDue(w)) continue;
          const r = agree(w, `${why}, ${left} sub waiting`);
          assert.ok(r.rows[0]?.waiting, `${why}: the ${left} sub is waiting, first`);
        }
      }
    }
  }
}

// Nothing before tip-off.
assert.deepEqual(upcomingSubs(game({})), []);

console.log("basketball-upcoming-subs: all checks passed");
