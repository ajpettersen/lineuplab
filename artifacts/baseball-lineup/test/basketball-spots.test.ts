// Spots on the floor: the starters' own (1–4 subs at a time) and trades during the game.
import assert from "node:assert/strict";
import { moveToSpot, savedStarterSpots } from "../src/lib/basketball-fives.ts";
import { courtSpots, makeSub, moveOnCourt, onCourtIds, startState, undoLast, type LiveState } from "../src/lib/basketball-live.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type RotationInput } from "../src/lib/basketball-rotation.ts";

const players: BasketballPlayer[] = Array.from({ length: 10 }, (_, i) => ({ id: "abcdefghij"[i], name: "ABCDEFGHIJ"[i], role: i % 2 ? "front" : "guard", big: i % 4 === 3 }));
const input: RotationInput = {
  players,
  settings: { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, flexMinutes: null, subSize: 2, groupLayout: "guards-front" },
  order: players.map((p) => p.id),
};
const at = (s: LiveState) => Object.fromEntries(courtSpots(s).map((x) => [x.id, x.spot]));

// A guard starts at the 4 and a front player at the 1: the plan and the game both say so.
const plain = at(startState(input));
const spots = moveToSpot(plain as never, "a", 4);
assert.equal(new Set(Object.values(spots)).size, 5);
assert.equal(spots.a, 4);
const list = Object.keys(spots).sort((x, y) => spots[x] - spots[y]);
assert.deepEqual(savedStarterSpots([list], 2), spots);
assert.equal(savedStarterSpots([list], 5), null);
const mine = { ...input, starterSpots: spots };
assert.deepEqual(at(startState(mine)), spots);
const shifts = spotsByShift(buildRotation(mine), players);
assert.equal(shifts.get(0)!.get(4), "a");
for (const s of shifts.values()) assert.equal(s.size, 5);
// Who plays when doesn't change.
assert.deepEqual(buildRotation(mine).minutes, buildRotation(input).minutes);

// Trading spots in the game: only where they stand, kept through a reload, and Undo puts it back.
let s = startState(input);
const before = at(s);
const traded = moveOnCourt(s, 0, courtSpots(s), "a", 5);
assert.equal(at(traded).a, 5);
assert.deepEqual(traded.queues, s.queues);
assert.ok(!traded.offPlan);
assert.deepEqual(at(JSON.parse(JSON.stringify(traded))), at(traded));
assert.deepEqual(at(undoLast(JSON.parse(JSON.stringify(traded)), 0)), before);
// Subs carry on with five different spots.
s = traded;
for (let i = 0; i < 6; i++) {
  s = makeSub(s, 0);
  assert.equal(new Set(courtSpots(s).map((x) => x.spot)).size, 5);
  assert.deepEqual(onCourtIds(s).length, 5);
}
// Following a full plan: the two trade places in it.
const script = startState({ ...input, customShifts: [["a", "b", "c", "d", "e"], ["f", "g", "h", "i", "j"]] });
const moved = moveOnCourt(script, 0, courtSpots(script), "a", 3);
assert.deepEqual(moved.queues[0].slice(0, 5), ["c", "b", "a", "d", "e"]);
assert.deepEqual(undoLast(moved, 0).queues, script.queues);
console.log("basketball-spots: all checks passed");
