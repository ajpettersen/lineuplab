import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, shiftSlots, type BasketballPlayer, type BasketballSettings } from "../src/lib/basketball-rotation.ts";
import {
  courtSpots,
  currentShift,
  makeSub,
  nextSubPairs,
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

// Nothing before tip-off.
assert.deepEqual(upcomingSubs(game({})), []);

console.log("basketball-upcoming-subs: all checks passed");
