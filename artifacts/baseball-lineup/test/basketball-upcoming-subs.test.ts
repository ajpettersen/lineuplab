import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, shiftSlots, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import { makeSub, nextSubPairs, settle, startClock, startState, upcomingPlan, upcomingSubs, type LiveState } from "../src/lib/basketball-live.ts";

// The court display's Subs page: every sub to come, with the next-sub line's own pairs.
const guards: BasketballPlayer[] = ["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard", position: null }));
const fronts: BasketballPlayer[] = ["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" }));
const players = [...guards, ...fronts];
const input = { players, settings: DEFAULT_BASKETBALL_SETTINGS, order: players.map((p) => p.id) };
const nonFlex = shiftSlots(DEFAULT_BASKETBALL_SETTINGS).filter((x) => !x.flex).length;

let s: LiveState = startClock(startState(input), 0);
s = settle(s, 10_000);
let subs = upcomingSubs(s);
const plan = upcomingPlan(s);
const planned = subs.filter((x) => !x.flex);
assert.equal(planned.length, nonFlex - 1, "every sub time after this shift");
assert.deepEqual(planned.map((x) => x.five), plan.shifts, "the same fives as the plan");
assert.deepEqual(subs[0].pairs, nextSubPairs(s), "the first is the next-sub line");
for (const x of planned) {
  assert.equal(new Set(x.pairs.map((p) => p.in)).size, x.pairs.length);
  for (const p of x.pairs) assert.ok(x.five.includes(p.in) && !x.five.includes(p.out));
}

// Each later sub matches the next-sub line once the game gets there.
let x = s;
for (let k = 1; k < 4; k++) {
  x = makeSub(x, 0);
  assert.deepEqual(upcomingSubs(x)[0].pairs, subs[k].pairs, `sub ${k + 1} pairs`);
}

// A sub that's waiting comes first, in the current shift.
const firstLen = shiftSlots(DEFAULT_BASKETBALL_SETTINGS)[0].minutes * 60;
const late = settle(s, (firstLen + 20) * 1000);
subs = upcomingSubs(late);
assert.equal(subs[0].shift, 1, "the waiting sub is shift 1");
assert.deepEqual(subs[0].pairs, nextSubPairs(late));
assert.equal(subs.filter((y) => !y.flex).length, nonFlex - 1);

// Nothing before tip-off or after the final.
assert.deepEqual(upcomingSubs(startState(input)), []);

console.log("basketball-upcoming-subs: all checks passed");
