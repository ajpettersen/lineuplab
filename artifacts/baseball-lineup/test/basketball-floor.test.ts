// The saved floor (LiveState.floor): what a game saved without it does, what
// a page from before it existed can and can't do to it, and Undo.
import assert from "node:assert/strict";
import {
  applyRebalance,
  courtSpots,
  floorNow,
  manualSub,
  pairsForFive,
  planRebalance,
  takeOut,
  makeSub,
  moveOnCourt,
  nextSubPairs,
  onCourtIds,
  settle,
  startClock,
  startState,
  swapPlayers,
  bench,
  undoLast,
  type LiveState,
} from "../src/lib/basketball-live.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { gameLength, type BasketballPlayer, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const NAMES = ["Morgan", "Avery", "Jordan", "Casey", "Drew", "Riley", "Quinn", "Blake", "Harper", "Emery"];
const players: BasketballPlayer[] = NAMES.map((name, i) => ({ id: `p${i}`, name, role: "all" }));
const input: RotationInput = {
  players,
  settings: { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 2, groupLayout: "five-out" },
  order: players.map((p) => p.id),
};
const at = (s: LiveState) => Object.fromEntries(courtSpots(s).map((x) => [x.id, x.spot]));
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));
const SHIFT = 150_000;

// Before tip-off nothing is saved; Start saves the floor as drawn.
const pre = startState(input);
assert.equal(pre.floor, undefined);
let s = settle(startClock(pre, 0), 10_000);
assert.deepEqual(s.floor, at(pre));
assert.deepEqual(floorNow(s), at(pre));

// A sub: whoever stays keeps their spot, and a reload shows the same floor.
const before = at(s);
s = makeSub(settle(s, SHIFT + 1000), SHIFT + 1000);
const after = at(s);
for (const id of onCourtIds(s)) if (before[id]) assert.equal(after[id], before[id], `${id} stayed on and kept the ${before[id]}`);
assert.deepEqual(at(reload(s)), after);
assert.equal(new Set(Object.values(after)).size, 5);

// The next-sub line pairs whoever comes on with whoever has the spot they take.
const pairs = nextSubPairs(s);
const next = at(makeSub(settle(s, 2 * SHIFT + 1000), 2 * SHIFT + 1000));
assert.ok(pairs.length > 0);
for (const p of pairs) assert.equal(next[p.in], after[p.out], `${p.in} for ${p.out}`);

// Undo puts the floor back exactly.
assert.deepEqual(at(undoLast(makeSub(settle(s, 2 * SHIFT + 1000), 2 * SHIFT + 1000), 2 * SHIFT + 2000)), after);

// A game saved before floors were: drawn as before (from scratch) until its next change, then saved from there.
const { floor: _gone, ...rest } = s;
const old = { ...rest, undo: s.undo.map(({ floor: _f, ...l }) => l) } as LiveState;
assert.equal(floorNow(old), null);
const scratch = at(old);
const oldNext = makeSub(settle(old, 2 * SHIFT + 1000), 2 * SHIFT + 1000);
assert.ok(floorNow(oldNext));
for (const id of onCourtIds(oldNext)) if (scratch[id]) assert.equal(at(oldNext)[id], scratch[id], `${id} kept the ${scratch[id]} it was drawn at`);
// Its Undo (a lineup kept without a floor) goes back to the from-scratch drawing, not to a floor for other players.
assert.deepEqual(at(undoLast(oldNext, 2 * SHIFT + 2000)), scratch);

// A page from before floors existed keeps the field (it copies the whole game) but doesn't update it.
// It makes a sub: the saved floor now names players who came off, so it is ignored, never shown as right.
const stale: LiveState = { ...s, starts: s.starts.map((x) => x + 2), subsMade: s.subsMade + 1 };
assert.notDeepEqual(onCourtIds(stale).sort(), onCourtIds(s).sort());
assert.equal(floorNow(stale), null);
assert.deepEqual(at(stale), at({ ...stale, floor: null }));
// The next change by a current page saves it again.
assert.ok(floorNow(makeSub(settle(stale, 3 * SHIFT + 1000), 3 * SHIFT + 1000)));
// It moves a player on the floor: it writes only `spotsSet`, and that newer move wins over the floor.
const five = Object.keys(after);
const movedByOld = { ...after, [five[0]]: after[five[1]], [five[1]]: after[five[0]] } as Record<string, CourtSpot>;
assert.deepEqual(at({ ...s, spotsSet: movedByOld }), movedByOld);
// A floor that gives two players the same spot, or leaves one out, is not trusted.
assert.equal(floorNow({ ...s, floor: { ...after, [five[0]]: after[five[1]] } as Record<string, CourtSpot> }), null);
assert.equal(floorNow({ ...s, floor: Object.fromEntries(Object.entries(after).slice(1)) as Record<string, CourtSpot> }), null);

// The coach moves a player: exact, saved, the same after a reload, and Undo puts it back.
const drawn = courtSpots(s);
const mover = drawn.find((x) => x.spot === 2)!.id;
const moved = moveOnCourt(s, 2 * SHIFT - 30_000, drawn, mover, 5);
assert.equal(at(moved)[mover], 5);
assert.deepEqual(moved.floor, moved.spotsSet);
assert.deepEqual(at(reload(moved)), at(moved));
assert.deepEqual(at(undoLast(reload(moved), 2 * SHIFT - 20_000)), after);
// At the next sub the mover, staying on, is still at the 5; the traded spots are done with.
const onward = makeSub(settle(moved, 2 * SHIFT + 1000), 2 * SHIFT + 1000);
if (onCourtIds(onward).includes(mover)) assert.equal(at(onward)[mover], 5);
assert.equal(onward.spotsSet ?? null, null);
assert.deepEqual(at(reload(onward)), at(onward));

// The coach swaps a bench player in for someone mid shift: they take exactly that spot.
const out = courtSpots(s).find((x) => x.spot === 3)!.id;
const inn = bench(s)[0];
const swapped = swapPlayers(s, 2 * SHIFT - 30_000, out, inn);
assert.equal(at(swapped)[inn], 3);
for (const id of onCourtIds(swapped)) if (id !== inn) assert.equal(at(swapped)[id], after[id]);
assert.deepEqual(at(reload(swapped)), at(swapped));

// ── Two things that used to go by a made-up order now go by the floor as drawn ──
// Both were read off a five laid out from scratch, which is not what the court page was showing.
// They can change who plays later, so they are named here with an example a coach would recognise.
{
  const NAMES10 = ["Morgan", "Avery", "Jordan", "Casey", "Drew", "Riley", "Quinn", "Blake", "Harper", "Emery"];
  const roster: BasketballPlayer[] = NAMES10.map((name) => ({ id: name, name, role: "all" }));
  const setup = (subSize: number): RotationInput => ({
    players: roster,
    settings: { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize, groupLayout: "five-out" },
    order: NAMES10,
  });
  const line = (g: LiveState) => courtSpots(g).map((x) => `${x.spot} ${x.id}`).join(", ");
  const subAt = (g: LiveState, i: number) => makeSub(settle(g, i * SHIFT + 1000), i * SHIFT + 1000);

  // 1. A manual sub with no pairs chosen: who goes in for whom is matched by the floor as drawn.
  //    One at a time, two subs in. The floor shows Quinn at the 1 and Drew at the 3.
  //    The coach puts Morgan and Blake on for Quinn and Drew without saying who is for whom.
  //    Before: "Morgan for Drew, Blake for Quinn" (it went by a from-scratch order that had Drew ahead of Quinn).
  //    Now: the first player named takes the lowest spot as drawn: "Morgan for Quinn, Blake for Drew".
  //    Who plays right then is the same either way; Morgan and Blake take over different places in the
  //    line, so much later in a game the two can come on at different times than before.
  let g = settle(subAt(subAt(startClock(startState(setup(1)), 0), 1), 2), 2 * SHIFT + 60_000);
  assert.equal(line(g), "1 Quinn, 2 Casey, 3 Drew, 4 Jordan, 5 Riley");
  const five = ["Casey", "Jordan", "Riley", "Morgan", "Blake"];
  assert.deepEqual(pairsForFive(g, five), [{ in: "Morgan", out: "Quinn" }, { in: "Blake", out: "Drew" }]);
  const placeOf = (x: LiveState, id: string) => x.queues[0].indexOf(id);
  const made = manualSub(g, 2 * SHIFT + 60_000, five);
  assert.equal(line(made), "1 Morgan, 2 Casey, 3 Blake, 4 Jordan, 5 Riley");
  assert.equal(placeOf(made, "Morgan"), placeOf(g, "Quinn"), "Morgan takes Quinn's place in the line");
  assert.equal(placeOf(made, "Blake"), placeOf(g, "Drew"), "Blake takes Drew's place in the line");

  // 2. Rebalance starts from the floor as drawn.
  //    Two at a time, two subs in: 1 Quinn, 2 Blake, 3 Drew, 4 Harper, 5 Riley. The coach applies a Rebalance.
  //    Before: the floor was redrawn as 1 Blake, 2 Drew, 3 Harper, 4 Quinn, 5 Riley although nobody was subbed
  //    (the plan was built on a from-scratch order). Now nobody moves.
  g = settle(subAt(subAt(startClock(startState(setup(2)), 0), 1), 2), 2 * SHIFT + 60_000);
  assert.equal(line(g), "1 Quinn, 2 Blake, 3 Drew, 4 Harper, 5 Riley");
  const ids = NAMES10;
  const plan = planRebalance(g, minuteTargets(ids, gameLength(setup(2).settings) * 60), DEFAULT_REBALANCE_RULES);
  let r = applyRebalance(g, 2 * SHIFT + 60_000, plan);
  assert.equal(line(r), "1 Quinn, 2 Blake, 3 Drew, 4 Harper, 5 Riley", "applying a Rebalance moves nobody on the floor");
  //    Who the plan plays is the same as before, sub for sub. It is the spots that follow the floor now, and
  //    with them who fills in when a planned player is no longer there: a sub later Riley (on the bench) is
  //    taken out of the game. The next four subs are as before; at the fifth, before: Blake, Drew, Harper,
  //    Jordan, Quinn; now: Avery, Blake, Drew, Harper, Quinn (Avery, not Jordan, has the spot that opens).
  r = subAt(r, 3);
  r = takeOut(settle(r, 3 * SHIFT + 70_000), 3 * SHIFT + 70_000, "Riley");
  const later: string[] = [];
  for (let i = 4; i <= 8; i++) { r = subAt(r, i); later.push([...onCourtIds(r)].sort().join(" ")); }
  assert.deepEqual(later, [
    "Blake Casey Emery Harper Jordan",
    "Blake Drew Emery Morgan Quinn",
    "Avery Blake Emery Harper Quinn",
    "Avery Casey Emery Jordan Morgan",
    "Avery Blake Drew Harper Quinn",
  ]);
}

console.log("basketball-floor: all checks passed");
