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

// ── A saved floor that isn't one is ignored: the floor is placed as if none were saved, and nothing breaks. ──
// (Auditor 4, PR 110: a hand-made floor naming the right five at spots 6 to 10, a 9 or words blanked the court
// page. The app never writes one; this is for bad data from anywhere else.)
{
  const base = makeSub(settle(startClock(startState(input), 0), SHIFT), SHIFT);
  const on = onCourtIds(base);
  const good = Object.fromEntries(on.map((id, k) => [id, ((k + 2) % 5) + 1])) as Record<string, CourtSpot>;
  const used = { ...base, floor: good, spotsSet: null };
  assert.deepEqual(at(used), good, "a real floor is used");
  const [a, b, c, d, e] = on;
  const off = bench(base)[0];
  const spots = (v: unknown[]) => Object.fromEntries(on.map((id, k) => [id, v[k]]));
  const bad: [string, unknown][] = [
    ["spots 6 to 10", spots([6, 7, 8, 9, 10])],
    ["one spot of 9", spots([1, 2, 3, 4, 9])],
    ["a spot of 0", spots([0, 1, 2, 3, 4])],
    ["a spot of -1", spots([-1, 2, 3, 4, 5])],
    ["a spot of 2.5", spots([1, 2.5, 3, 4, 5])],
    ["words for spots", spots(["left", "right", "top", "post", "corner"])],
    ["numbers as text", spots(["1", "2", "3", "4", "5"])],
    ["a spot of null", spots([1, 2, 3, 4, null])],
    ["a spot of true", spots([true, 2, 3, 4, 5])],
    ["a spot that is a list", spots([[1], 2, 3, 4, 5])],
    ["a spot of NaN", spots([NaN, 2, 3, 4, 5])],
    ["two players at one spot", spots([1, 1, 3, 4, 5])],
    ["all at one spot", spots([3, 3, 3, 3, 3])],
    ["a player missing", { [a]: 1, [b]: 2, [c]: 3, [d]: 4 }],
    ["an extra player", { ...good, [off]: 5 }],
    ["a player not on court in place of one who is", { [a]: 1, [b]: 2, [c]: 3, [d]: 4, [off]: 5 }],
    ["an unknown id", { [a]: 1, [b]: 2, [c]: 3, [d]: 4, nobody: 5 }],
    ["a name every object has", { [a]: 1, [b]: 2, [c]: 3, [d]: 4, toString: 5 }],
    ["empty", {}],
    ["a list", [1, 2, 3, 4, 5]],
    ["a list of pairs", on.map((id, k) => [id, k + 1])],
    ["text", "1,2,3,4,5"],
    ["a number", 12345],
    ["true", true],
  ];
  const none = { ...base, floor: null, spotsSet: null };
  for (const [what, floor] of bad) {
    // As the saved floor, as the coach's moved spots (same check), and as both.
    for (const where of ["floor", "spotsSet", "both"] as const) {
      const s = { ...base, floor: where === "spotsSet" ? null : floor, spotsSet: where === "floor" ? null : floor } as unknown as LiveState;
      const label = `${what} (as ${where})`;
      assert.equal(floorNow(s), null, `${label}: not a floor`);
      assert.deepEqual(courtSpots(s), courtSpots(none), `${label}: placed as if none were saved`);
      assert.deepEqual(courtSpots(reload(s)), courtSpots(none), `${label}: the same after a reload`);
      assert.ok(courtSpots(s).every((x) => x.spot !== null && Number.isInteger(x.spot) && x.spot >= 1 && x.spot <= 5), `${label}: everyone drawn at a spot 1 to 5`);
      // Every reader and every action still works, and each leaves a real floor behind.
      assert.doesNotThrow(() => nextSubPairs(s), label);
      const after: LiveState[] = [
        makeSub(settle(s, 2 * SHIFT), 2 * SHIFT),
        takeOut(s, SHIFT + 1000, a),
        manualSub(s, SHIFT + 1000, [b, c, d, e, off]),
        moveOnCourt(s, SHIFT + 1000, courtSpots(s), a, 3),
        swapPlayers(s, SHIFT + 1000, a, off),
        undoLast(s, SHIFT + 1000),
      ];
      for (const [k, x] of after.entries()) {
        const drawn = courtSpots(x);
        assert.ok(drawn.every((p) => p.spot === null || (Number.isInteger(p.spot) && p.spot >= 1 && p.spot <= 5)), `${label}: after action ${k} the spots are 1 to 5`);
        assert.equal(new Set(drawn.map((p) => p.spot)).size, drawn.length, `${label}: after action ${k} nobody shares a spot`);
        assert.deepEqual(courtSpots(reload(x)), drawn, `${label}: after action ${k} a reload draws the same`);
      }
    }
    // Inside a lineup Undo goes back to.
    const held = { ...used, undo: [{ ...used.undo[used.undo.length - 1], floor }] } as unknown as LiveState;
    const back = undoLast(held, SHIFT + 2000);
    assert.ok(courtSpots(back).every((x) => x.spot !== null && x.spot >= 1 && x.spot <= 5), `${what}: Undo into it draws spots 1 to 5`);
    assert.deepEqual(courtSpots(reload(back)), courtSpots(back), `${what}: Undo into it, a reload draws the same`);
  }
  console.log(`basketball-floor: ${bad.length} kinds of bad saved floor ignored, as the floor, as the coach's spots, and inside Undo`);
}

// ── A change before tip-off, Start, then Undo: the floor is saved again, as drawn from scratch. ──
// (Auditor 4, PR 110: Undo went back to the lineup from before tip-off, which has no floor; the open page drew
// from what it remembered and a device opening the page drew from scratch, two players swapped between them.)
{
  const page = () => {
    let previous: Map<string, CourtSpot> | null = null;
    return (s: LiveState) => { const drawn = courtSpots(s, previous); previous = new Map(drawn.flatMap((x) => (x.spot === null ? [] : [[x.id, x.spot] as [string, CourtSpot]]))); return drawn; };
  };
  const show = (x: { spot: CourtSpot | null; id: string }[]) => x.map((p) => `${p.spot} ${p.id}`).join(", ");
  // The smallest case found: two players share home spot 5, and one of them is taken out before tip-off.
  const homes: [string, CourtSpot][] = [["Avery", 1], ["Blake", 2], ["Emery", 5], ["Finley", 1], ["Gray", 5], ["Harper", 2], ["Indy", 3]];
  const roster: BasketballPlayer[] = homes.map(([name, position]) => ({ id: name, name, role: "all", position }));
  const game: RotationInput = { ...input, players: roster, order: roster.map((p) => p.id) };
  const pre = startState(game);
  const open = page();
  assert.equal(show(open(pre)), "1 Avery, 2 Finley, 3 Blake, 4 Gray, 5 Emery");
  const changed = takeOut(pre, 0, "Emery");
  assert.equal(show(open(changed)), "1 Avery, 2 Finley, 3 Blake, 4 Harper, 5 Gray");
  const live = startClock(changed, 1000);
  open(live);
  const undone = undoLast(settle(live, 4000), 4000);
  assert.ok(floorNow(undone), "after the Undo the game has a saved floor");
  assert.equal(show(open(undone)), "1 Avery, 2 Finley, 3 Blake, 4 Gray, 5 Emery", "the open page goes back to the floor from before the change");
  assert.equal(show(page()(reload(undone))), "1 Avery, 2 Finley, 3 Blake, 4 Gray, 5 Emery", "and a device opening the page draws the same");
  // Before tip-off Undo saves nothing, as before.
  assert.equal(undoLast(changed, 500).floor ?? null, null);

  // Many teams and kinds of change before tip-off.
  let seed = 5;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  let games = 0, withSharedHomes = 0;
  for (let g = 0; g < 1500; g++) {
    const n = 7 + rnd(4), how = rnd(3);
    const team: BasketballPlayer[] = NAMES.slice(0, n).map((name) => ({ id: name, name, role: "all", ...(how && rnd(how === 1 ? 3 : 2) === 0 ? { position: (1 + rnd(5)) as CourtSpot } : {}) }));
    const start = startState({ ...input, players: team, order: team.map((p) => p.id), settings: { ...input.settings, subSize: 1 + rnd(5) } });
    const dev = page();
    dev(start);
    const on = onCourtIds(start), sit = bench(start), out = on[rnd(5)], come = sit[rnd(sit.length)];
    const kind = rnd(3);
    let s = kind === 0 ? takeOut(start, 0, out) : kind === 1 ? manualSub(start, 0, [...on.filter((x) => x !== out), come]) : manualSub(start, 0, [...on.filter((x) => x !== out), come], [{ in: come, out }]);
    dev(s);
    s = startClock(s, 1000);
    dev(s);
    s = undoLast(settle(s, 4000), 4000);
    games++;
    if (new Set(team.flatMap((p) => (p.position ? [p.position] : []))).size < team.filter((p) => p.position).length) withSharedHomes++;
    assert.ok(floorNow(s), `game ${g}: a saved floor after the Undo`);
    assert.equal(show(dev(s)), show(page()(reload(s))), `game ${g}: open page and a fresh device agree after the Undo`);
    assert.equal(show(dev(s)), show(courtSpots(start)), `game ${g}: and it is the floor from before the change`);
  }
  assert.ok(withSharedHomes > 200, `enough teams with shared home spots: ${withSharedHomes}`);
  console.log(`basketball-floor: change before tip-off, Start, Undo: ${games} games (${withSharedHomes} with shared home spots), open page and fresh device agree`);
}


console.log("basketball-floor: all checks passed");
