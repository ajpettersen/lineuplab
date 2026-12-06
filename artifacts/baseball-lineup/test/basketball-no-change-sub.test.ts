// A sub time where nobody changes (Auditor, 2026-12-06). A plan can keep the
// same five on through a sub time: Rebalance does it by itself sometimes, and
// so can an edit in Change planned subs. That time is skipped quietly and every
// later sub still comes. Before, nothing more happened for the rest of the half.
// Also: after the coach puts the next five on by hand, "next sub" is the one
// after (not "No more planned subs").
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  applyRebalance, makeSub, manualSub, nextSub, onCourtIds, planRebalance, secondsToNextSub, setClock, setNextFive, settle, startClock, startState, stopClock,
  subDue, swapPlayers, takeOut, upcomingPlan, type LiveState,
} from "../src/lib/basketball-live.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4", "g5"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const sorted = (ids: string[]) => [...ids].sort();
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
const T = 0;
// 20-minute halves, 2.5-minute shifts: subs at 17:30, 15:00, 12:30, 10:00, 7:30, 5:00, 2:30.
const base = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, flexShifts: 0, flexMinutes: null };
const SUB_TIMES = [1050, 900, 750, 600, 450, 300, 150];

function at(settings: typeof base, clockSec: number, roster = players): LiveState {
  let s = stopClock(startClock(startState({ players: roster, order: roster.map((p) => p.id), settings }), T), T);
  s = setClock(s, T, clockSec);
  while (subDue(s)) s = makeSub(s, T);
  return s;
}

/** Run the clock down second by second to `until`, making each sub when its alert comes. Returns the five after each sub and when. */
function run(s: LiveState, until: number) {
  let x = s;
  const subs: { at: number; five: string[] }[] = [];
  for (let left = Math.floor(x.clockSec) - 1; left >= until; left--) {
    x = setClock(x, T, left);
    if (subDue(x)) {
      x = makeSub(x, T);
      subs.push({ at: left, five: sorted(onCourtIds(x)) });
    }
  }
  return { x, subs };
}

/** The real changes in a list of fives (each sub time's five, after `from`), with their times. */
function changes(from: string[], fives: string[][], times: number[]) {
  const out: { at: number; five: string[] }[] = [];
  let on = from;
  fives.forEach((five, k) => {
    if (!sameSet(five, on)) out.push({ at: times[k], five: sorted(five) });
    on = five;
  });
  return out;
}

for (const subSize of [2, 3, 5]) {
  const settings = { ...base, subSize };
  const why = `${subSize} at a time`;

  // 1. The plan keeps the same five on at 17:30 (edited in Change planned subs): no alert then,
  // and 15:00, 12:30, 10:00, 7:30, 5:00 and 2:30 all still come.
  {
    const s = at(settings, 1140); // 19:00
    const plan = upcomingPlan(s);
    assert.equal(plan.shifts.length >= SUB_TIMES.length, true);
    const edited = { ...plan, shifts: [fiveOn(s), ...plan.shifts.slice(1)] };
    const g = applyRebalance(s, T, edited);
    assert.equal(secondsToNextSub(g), 1140 - 900, `${why}: the next sub is 15:00, not 17:30`);
    assert.deepEqual(sorted(nextSub(g).in), sorted(edited.shifts[1].filter((id) => !fiveOn(g).includes(id))), `${why}: and it's 15:00's change`);
    const { subs } = run(g, 1);
    const want = changes(fiveOn(g), edited.shifts.slice(0, SUB_TIMES.length), SUB_TIMES);
    assert.ok(want.length >= 5, `${why}: the plan has later subs`);
    assert.deepEqual(subs, want, `${why}: every later sub comes, at its time`);
  }

  // 2. Two sub times in a row keep the same five (17:30 and 15:00): 12:30 is next.
  {
    const s = at(settings, 1140);
    const plan = upcomingPlan(s);
    const edited = { ...plan, shifts: [fiveOn(s), fiveOn(s), ...plan.shifts.slice(2)] };
    const g = applyRebalance(s, T, edited);
    assert.equal(secondsToNextSub(g), 1140 - 750, `${why}: next at 12:30`);
    const { subs } = run(g, 1);
    assert.deepEqual(subs, changes(fiveOn(g), edited.shifts.slice(0, SUB_TIMES.length), SUB_TIMES), `${why}: two quiet times`);
  }

  // 3. A quiet time in the middle (10:00 keeps 12:30's five): the clock runs past it and 7:30 comes.
  {
    const s = at(settings, 1140);
    const plan = upcomingPlan(s);
    const edited = { ...plan, shifts: plan.shifts.map((f, k) => (k === 3 ? plan.shifts[2] : f)) };
    const g = applyRebalance(s, T, edited);
    const { subs } = run(g, 1);
    assert.deepEqual(subs, changes(fiveOn(g), edited.shifts.slice(0, SUB_TIMES.length), SUB_TIMES), `${why}: quiet 10:00`);
    // Right after 12:30, the line names 7:30 and its change.
    const after = run(g, 740).x;
    assert.equal(secondsToNextSub(after), 740 - 450, `${why}: after 12:30, next at 7:30`);
    assert.ok(nextSub(after).in.length > 0);
    // Sub now early there makes 7:30's change, not the quiet 10:00.
    const early = makeSub(after, T);
    assert.deepEqual(sorted(onCourtIds(early)), sorted(edited.shifts[4]), `${why}: Sub now is the change the line shows`);
  }

  // 3b. The clock ran past the quiet 17:30 (nothing saved it yet), then the coach taps someone on mid-shift:
  // the tap stays until 15:00 (no alert straight after it), and 15:00 is the plan's.
  {
    const s = at(settings, 1140);
    const plan = upcomingPlan(s);
    const edited = { ...plan, shifts: [fiveOn(s), ...plan.shifts.slice(1)] };
    const g = setClock(applyRebalance(s, T, edited), T, 1000);
    assert.equal(subDue(g), false);
    const on = fiveOn(g);
    const benchId = players.map((p) => p.id).find((id) => !on.includes(id))!;
    for (const tapped of [swapPlayers(g, T, on[0], benchId), manualSub(g, T, [...on.slice(1), benchId])]) {
      assert.ok(fiveOn(tapped).includes(benchId));
      assert.equal(subDue(tapped), false, `${why}: no alert right after the tap`);
      assert.equal(secondsToNextSub(tapped), 100, `${why}: next at 15:00`);
      const { subs } = run(tapped, 899);
      assert.deepEqual(subs.map((x) => x.five), sameSet(edited.shifts[1], fiveOn(tapped)) ? [] : [sorted(edited.shifts[1])], `${why}: 15:00 is the plan's`);
    }
  }

  // 4. The last sub of the half changes nobody: "no more subs this half", and the second half is as planned.
  {
    const s = at(settings, 400);
    const plan = upcomingPlan(s);
    // Sub times still to come this half: 5:00 and 2:30. 2:30 keeps 5:00's five.
    const edited = { ...plan, shifts: plan.shifts.map((f, k) => (k === 1 ? plan.shifts[0] : f)) };
    const g = applyRebalance(s, T, edited);
    const afterFive = run(g, 290).x;
    assert.equal(secondsToNextSub(afterFive), null, `${why}: nothing after 5:00 this half`);
    assert.deepEqual(nextSub(afterFive).in, [], `${why}: so no next sub is shown`);
    const half = settle(startClock(run(afterFive, 1).x, T), 2000);
    assert.equal(half.phase, "halftime");
    assert.equal(subDue(half), !sameSet(edited.shifts[2], fiveOn(half)), `${why}: the halftime sub is the plan's`);
    let second = half;
    if (subDue(second)) second = makeSub(second, T);
    assert.deepEqual(sorted(onCourtIds(second)), sorted(edited.shifts[2]), `${why}: 2nd half starts as planned`);
    second = stopClock(startClock(second, T), T);
    const { subs } = run(second, 1);
    assert.deepEqual(subs, changes(edited.shifts[2], edited.shifts.slice(3, 3 + SUB_TIMES.length), SUB_TIMES), `${why}: 2nd half subs`);
  }

  // 5. The coach puts 15:00's five on by hand at 16:40: the line names 12:30's change (not "No more planned subs").
  {
    const s = at(settings, 1000);
    const plan = upcomingPlan(s); // 15:00, 12:30, 10:00, …
    const m = manualSub(s, T, plan.shifts[0]);
    assert.ok(sameSet(onCourtIds(m), plan.shifts[0]));
    const want = plan.shifts[1].filter((id) => !plan.shifts[0].includes(id));
    assert.ok(want.length > 0);
    assert.deepEqual(sorted(nextSub(m).in), sorted(want), `${why}: next sub shows 12:30's change`);
    assert.equal(secondsToNextSub(m), 1000 - 750, `${why}: at 12:30`);
    const { subs } = run(m, 1);
    assert.deepEqual(subs, changes(plan.shifts[0], plan.shifts.slice(1, SUB_TIMES.length - 1), SUB_TIMES.slice(2)), `${why}: the rest as planned`);
    // Picking a different five for the next sub (Subs page) applies to that same 12:30 sub.
    const bench = players.map((p) => p.id).filter((id) => !onCourtIds(m).includes(id));
    const mine = [...onCourtIds(m).slice(1), bench[0]];
    const picked = setNextFive(m, mine);
    assert.deepEqual(nextSub(picked).in, [bench[0]]);
    assert.equal(secondsToNextSub(picked), 1000 - 750, `${why}: the coach's five is the next sub, at 12:30`);
    assert.deepEqual(run(picked, 749).subs, [{ at: 750, five: sorted(mine) }], `${why}: it goes in then`);
  }

  // 7. Early Sub now at 17:20 (15:00's sub made early), then the plan is saved: Save swaps or Change planned
  // subs, with nothing changed or with a swap later on. The saved plan lists 15:00 with the five already on
  // (it was made), so 15:00 is quiet: 12:30 is the next sub, and every later one still comes.
  {
    const s = at(settings, 1040); // 17:20
    const early = makeSub(s, T);
    const kept = upcomingPlan(early);
    assert.ok(sameSet(kept.shifts[0], fiveOn(early)), `${why}: the saved list starts at 15:00, already made`);
    const swapped = kept.shifts.map((f) => [...f]);
    {
      // A swap at 7:30 (like Save swaps): someone on then trades with someone on the bench then.
      const row = swapped[3];
      const off = players.map((p) => p.id).find((id) => !row.includes(id))!;
      row[0] = off;
    }
    for (const [what, shifts] of [["nothing changed", kept.shifts], ["a swap at 7:30", swapped]] as const) {
      const g = applyRebalance(early, T, { ...kept, shifts });
      assert.equal(secondsToNextSub(g), 1040 - 750, `${why}, ${what}: next sub at 12:30, not "no more subs"`);
      assert.ok(nextSub(g).in.length > 0, `${why}, ${what}: and it shows 12:30's change`);
      const { subs } = run(g, 1);
      assert.deepEqual(subs, changes(fiveOn(g), shifts.slice(0, SUB_TIMES.length - 1), SUB_TIMES.slice(1)), `${why}, ${what}: every later sub comes`);
      assert.ok(subs.length >= 3, `${why}, ${what}: (several of them)`);
    }
  }

  // 6. Rebalance itself: games where it keeps the same five on through a sub time (either half).
  // Played to the end, every change in its plan happens, in order.
  {
    let found = 0;
    for (let outs = 2; outs <= 4; outs++) {
      for (let clock = 1150; clock > 100; clock -= 37) {
        let s = at(settings, clock);
        for (const id of ["f6", "g5", "f5", "g4"].slice(0, outs)) s = takeOut(s, T, id);
        const here = players.map((p) => p.id).filter((id) => !s.outIds.includes(id));
        const plan = planRebalance(s, minuteTargets(here, 2400), DEFAULT_REBALANCE_RULES);
        let on = fiveOn(s);
        if (!plan.shifts.some((f) => { const same = sameSet(f, on); on = f; return same; })) continue;
        found++;
        const g = applyRebalance(s, T, plan);
        const want = changes(fiveOn(g), plan.shifts, plan.shifts.map((_, k) => k)).map((c) => c.five);
        assert.deepEqual(playOut(g), want, `${why}: Rebalance's quiet time (${outs} out, ${clock}s left)`);
      }
    }
    assert.ok(found >= 3, `${why}: Rebalance made quiet times (${found})`);
  }
}

/** The rest of the game, subs made when their alerts come: the five after each. */
function playOut(s: LiveState): string[][] {
  const first = run(s, 1);
  let x = settle(startClock(first.x, T), 2000);
  assert.equal(x.phase, "halftime");
  const fives = first.subs.map((y) => y.five);
  if (subDue(x)) {
    x = makeSub(x, T);
    fives.push(sorted(onCourtIds(x)));
  }
  x = stopClock(startClock(x, T), T);
  return [...fives, ...run(x, 1).subs.map((y) => y.five)];
}

function fiveOn(s: LiveState): string[] {
  return onCourtIds(s);
}

console.log("basketball-no-change-sub: ok");
