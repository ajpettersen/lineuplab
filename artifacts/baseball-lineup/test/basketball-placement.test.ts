import assert from "node:assert/strict";
import { GROUP_LAYOUTS, groupsFor, type CourtSpot } from "../src/lib/basketball-rotation.ts";
import {
  OUT_OF_RANGE_ORDER,
  asCourtSpot,
  everyGroupFits,
  fitsTheRule,
  homeSpotCounts,
  homeSpotOf,
  inRange,
  outOfRangeNote,
  placeFive,
  ruleCost,
  ruleCostNumber,
  stepsOver,
  suggestHomeSpots,
  type PlacementPlayer,
} from "../src/lib/basketball-placement.ts";

const p = (id: string, home: CourtSpot | null, groupSpots?: CourtSpot[]): PlacementPlayer => ({ id, home, groupSpots });
const at = (r: ReturnType<typeof placeFive>) => Object.fromEntries(r.spots.map((x) => [x.id, x.spot]));

// One step either way, never two.
{
  const two = p("sam", 2);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => inRange(two, s as CourtSpot)), [true, true, true, false, false]);
  assert.equal(stepsOver(two, 4), 1);
  assert.equal(stepsOver(two, 5), 2);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => inRange(p("a", 1), s as CourtSpot)), [true, true, false, false, false]);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => inRange(p("e", 5), s as CourtSpot)), [false, false, false, true, true]);
  // No home spot: free within the group's spots, as before; no group = anywhere.
  const front = p("f", null, [3, 4, 5]);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => stepsOver(front, s as CourtSpot)), [2, 1, 0, 0, 0]);
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => stepsOver(p("x", null), s as CourtSpot)), [0, 0, 0, 0, 0]);
}

// Saved values.
{
  assert.equal(asCourtSpot("3"), 3);
  assert.equal(asCourtSpot(5), 5);
  for (const bad of ["0", "6", "", "12", null, undefined, 0, 6, 2.5, "PG"]) assert.equal(asCourtSpot(bad), null);
  assert.equal(homeSpotOf({ id: "a", position: "2" }), 2);
  assert.equal(homeSpotOf({ id: "a", position: "2" }, { a: 4 }), 4, "the coach's placement in this game comes first");
  assert.equal(homeSpotOf({ id: "a", position: null }, { b: 4 }), null);
}

// Everyone at home when they can be.
{
  const r = placeFive({ players: [p("e", 5), p("c", 3), p("a", 1), p("d", 4), p("b", 2)] });
  assert.deepEqual(r.spots, [
    { spot: 1, id: "a" },
    { spot: 2, id: "b" },
    { spot: 3, id: "c" },
    { spot: 4, id: "d" },
    { spot: 5, id: "e" },
  ]);
  assert.deepEqual(r.outOfRange, []);
}

// Two players share a home: one moves a single step, nobody else is disturbed more than needed.
{
  // Homes 1, 2, 2, 4, 5: the second 2 plays the 3.
  const r = placeFive({ players: [p("a", 1), p("b", 2), p("b2", 2), p("d", 4), p("e", 5)] });
  assert.deepEqual(at(r), { a: 1, b: 2, b2: 3, d: 4, e: 5 });
  assert.deepEqual(r.outOfRange, []);
  // Three guards and two bigs (1, 1, 2, 4, 5): 1→1, 1→2, 2→3 keeps everyone within a step.
  const three = placeFive({ players: [p("a", 1), p("a2", 1), p("b", 2), p("d", 4), p("e", 5)] });
  assert.deepEqual(at(three), { a: 1, a2: 2, b: 3, d: 4, e: 5 });
  assert.equal(fitsTheRule({ players: [p("a", 1), p("a2", 1), p("b", 2), p("d", 4), p("e", 5)] }), true);
}

// Ties: the earlier player stays at home.
{
  // Two 2s for the 1 and 2: the first keeps the 2 (as two guards both tagged "2" always did).
  assert.deepEqual(at(placeFive({ players: [p("ava", 2), p("fin", 2)], spots: [1, 2] })), { fin: 1, ava: 2 });
  assert.deepEqual(at(placeFive({ players: [p("ava", 1), p("fin", 1)], spots: [1, 2] })), { ava: 1, fin: 2 });
  // Two 4s with the 3 and 5 taken... the first keeps the 4, the second goes to the open 3.
  assert.deepEqual(at(placeFive({ players: [p("a", 1), p("b", 2), p("d", 4), p("d2", 4), p("e", 5)] })), { a: 1, b: 2, d2: 3, d: 4, e: 5 });
}

// Can't be met: the fewest players out of range, by the least, and it says who.
{
  // Four guards and a center: someone has to play the 4.
  const players = [p("a", 1), p("a2", 1), p("b", 2), p("b2", 2), p("e", 5)];
  const r = placeFive({ players });
  assert.equal(r.outOfRange.length, 1);
  assert.deepEqual(r.outOfRange[0], { id: "b2", home: 2, spot: 4, stepsOver: 1 });
  assert.equal(at(r).e, 5);
  assert.equal(fitsTheRule({ players }), false);
  assert.deepEqual(ruleCost({ players }), { worst: 1, players: 1, steps: 1 });
  assert.equal(outOfRangeNote(r.outOfRange[0], (id) => (id === "b2" ? "Sam" : id)), "Sam (a 2) plays the 4");
  // Five point guards: 1, 2 in range; three out by 1, 2 and 3 steps.
  const all = placeFive({ players: ["a", "b", "c", "d", "e"].map((id) => p(id, 1)) });
  assert.deepEqual(ruleCost({ players: ["a", "b", "c", "d", "e"].map((id) => p(id, 1)) }), { worst: 3, players: 3, steps: 6 });
  assert.deepEqual(all.spots.map((x) => x.id), ["a", "b", "c", "d", "e"], "ties go in the order given");
}

// When it can't be met, the worst case comes first: nobody further out than they must be.
{
  assert.deepEqual(OUT_OF_RANGE_ORDER, ["worst", "count", "total"]);
  // Homes 1, 1, 1, 3, 3. Fewest-out would leave one player out, a 1 at the 5 (three steps past range).
  // Worst-first: a 1 plays the 3 and a 3 plays the 5, two players out by one step each.
  const players = [p("a", 1), p("b", 1), p("c", 1), p("d", 3), p("e", 3)];
  const r = placeFive({ players });
  assert.deepEqual(at(r), { a: 1, b: 2, c: 3, d: 4, e: 5 });
  assert.deepEqual(r.outOfRange, [
    { id: "c", home: 1, spot: 3, stepsOver: 1 },
    { id: "e", home: 3, spot: 5, stepsOver: 1 },
  ]);
  assert.deepEqual(ruleCost({ players }), { worst: 1, players: 2, steps: 2 });
  // As one number for comparing fives: in range is 0, and a worse worst case always costs more.
  assert.equal(ruleCostNumber({ worst: 0, players: 0, steps: 0 }), 0);
  assert.ok(ruleCostNumber({ worst: 1, players: 4, steps: 4 }) < ruleCostNumber({ worst: 2, players: 1, steps: 2 }));
  assert.ok(ruleCostNumber({ worst: 1, players: 1, steps: 1 }) < ruleCostNumber({ worst: 1, players: 2, steps: 2 }));
}

// Ties: the earlier player stays at home.
{
  // Two 2s for the 1 and 2: the first keeps the 2 (as two guards both tagged "2" always did).
  assert.deepEqual(at(placeFive({ players: [p("ava", 2), p("fin", 2)], spots: [1, 2] })), { fin: 1, ava: 2 });
  assert.deepEqual(at(placeFive({ players: [p("ava", 1), p("fin", 1)], spots: [1, 2] })), { ava: 1, fin: 2 });
  // Two 4s: the first keeps the 4, the second goes to the open 3.
  assert.deepEqual(at(placeFive({ players: [p("a", 1), p("b", 2), p("d", 4), p("d2", 4), p("e", 5)] })), { a: 1, b: 2, d2: 3, d: 4, e: 5 });
}

// A home that isn't 1–5 is no home: it never switches the other rules off.
{
  const bad = [undefined, Number.NaN, 0, 6, 9, -1, 2.5, "7", "PG", {}] as unknown as (CourtSpot | null)[];
  for (const home of bad) {
    const odd: PlacementPlayer = { id: "x", home, groupSpots: [2, 3] };
    assert.deepEqual([1, 2, 3, 4, 5].map((s) => stepsOver(odd, s as CourtSpot)), [1, 0, 0, 1, 2], `home ${String(home)} is free within the group`);
    // b (a 2) is at the 3 and stays; with a bad home on someone else, b still keeps the 3 (x is fine at the 2 or the 3).
    const players = [p("a", 1), p("b", 2), odd, p("d", 4), p("e", 5)];
    const r = placeFive({ players, previous: { a: 1, b: 3, d: 4, e: 5 } });
    assert.deepEqual(at(r), { a: 1, x: 2, b: 3, d: 4, e: 5 }, `home ${String(home)}`);
    assert.deepEqual(r.outOfRange, []);
    assert.ok(Number.isFinite(ruleCostNumber(ruleCost({ players }))));
    // Same result as a plain null.
    assert.deepEqual(r, placeFive({ players: [p("a", 1), p("b", 2), { id: "x", home: null, groupSpots: [2, 3] }, p("d", 4), p("e", 5)], previous: { a: 1, b: 3, d: 4, e: 5 } }));
  }
  // Bad group spots are dropped too.
  assert.equal(stepsOver({ id: "x", home: null, groupSpots: [0, Number.NaN] as unknown as CourtSpot[] }, 5), 0);
}

// The coach's own placement always holds and is never reported.
{
  // A 1 the coach put at the 5.
  const players = [p("a", 1), p("b", 2), p("c", 3), p("d", 4), p("e", 5)];
  const r = placeFive({ players, pinned: { a: 5 } });
  assert.equal(at(r).a, 5);
  assert.deepEqual(r.outOfRange, [], "the others shuffle down within a step: 2→1, 3→2, 4→3, 5→4");
  assert.deepEqual(at(r), { b: 1, c: 2, d: 3, e: 4, a: 5 });
  // Pinned where nobody else can follow: only the app's own choices are reported.
  const hard = placeFive({ players: [p("a", 1), p("b", 5), p("c", 5), p("d", 5), p("e", 5)], pinned: { a: 5 } });
  assert.equal(at(hard).a, 5);
  assert.ok(hard.outOfRange.every((x) => x.id !== "a"));
  // Two pinned to one spot (shouldn't happen): the first keeps it, the other is placed by the rule.
  const clash = placeFive({ players, pinned: { a: 3, b: 3 } });
  assert.equal(at(clash).a, 3);
  assert.notEqual(at(clash).b, 3);
  assert.equal(new Set(clash.spots.map((x) => x.spot)).size, 5);
}

// Players who stay on keep their spot, unless moving them is the only way to keep the rule.
{
  // b (a 2) is at the 3 and stays; c (a 3) comes on. b keeps the 3 and c takes the open 2: both in range.
  const players = [p("a", 1), p("b", 2), p("c", 3), p("d", 4), p("e", 5)];
  const kept = placeFive({ players, previous: { a: 1, b: 3, d: 4, e: 5 } });
  assert.deepEqual(at(kept), { a: 1, c: 2, b: 3, d: 4, e: 5 });
  assert.deepEqual(kept.outOfRange, []);
  // b (a 2) is at the 3 and stays; x (a 5) comes on with only the 2 open: b moves so x isn't three steps out.
  const moved = placeFive({ players: [p("a", 1), p("b", 2), p("x", 5), p("d", 4), p("e", 5)], previous: { a: 1, b: 3, d: 4, e: 5 } });
  assert.deepEqual(moved.outOfRange, []);
  assert.deepEqual(at(moved), { a: 1, b: 2, d: 3, x: 4, e: 5 });
  // Without home spots nobody who stays is moved.
  const free = placeFive({
    players: [p("g1", null, [1, 2]), p("g3", null, [1, 2]), p("f1", null, [3, 4, 5]), p("f2", null, [3, 4, 5]), p("f3", null, [3, 4, 5])],
    previous: { g1: 2, f1: 5, f2: 3, f3: 4 },
  });
  assert.deepEqual(at(free), { g3: 1, g1: 2, f2: 3, f3: 4, f1: 5 });
}

// No home spots at all: everyone inside their group, in the order given.
{
  const players = [p("f1", null, [3, 4, 5]), p("g1", null, [1, 2]), p("f2", null, [3, 4, 5]), p("g2", null, [1, 2]), p("f3", null, [3, 4, 5])];
  const r = placeFive({ players });
  assert.deepEqual(at(r), { g1: 1, g2: 2, f1: 3, f2: 4, f3: 5 });
  assert.deepEqual(r.outOfRange, []);
  // Three guards on (a front player short): one guard has to leave the guard spots, and it's said.
  const short = placeFive({ players: [p("g1", null, [1, 2]), p("g2", null, [1, 2]), p("g3", null, [1, 2]), p("f1", null, [3, 4, 5]), p("f2", null, [3, 4, 5])] });
  assert.deepEqual(short.outOfRange, [{ id: "g3", home: null, spot: 3, stepsOver: 1 }]);
  assert.equal(outOfRangeNote(short.outOfRange[0]), "g3 plays the 3");
  // Mixed: one player with a home spot, the rest by group.
  const mixed = placeFive({ players: [p("g1", null, [1, 2]), p("g2", 2), p("f1", null, [3, 4, 5]), p("f2", null, [3, 4, 5]), p("f3", 3)] });
  assert.deepEqual(at(mixed), { g1: 1, g2: 2, f3: 3, f1: 4, f2: 5 });
}

// Short-handed, limited spots, extras and repeats.
{
  const four = placeFive({ players: [p("a", 1), p("c", 3), p("d", 4), p("e", 5)] });
  assert.deepEqual(at(four), { a: 1, c: 3, d: 4, e: 5 }, "the 2 stays open");
  const guards = placeFive({ players: [p("b", 2), p("a", 1)], spots: [1, 2] });
  assert.deepEqual(guards.spots, [{ spot: 1, id: "a" }, { spot: 2, id: "b" }]);
  const six = placeFive({ players: [p("a", 1), p("b", 2), p("c", 3), p("d", 4), p("e", 5), p("x", 3)] });
  assert.deepEqual(six.spots[5], { spot: null, id: "x" });
  // Six players and the coach placed the sixth: the coach's player is on, at that spot; the last of the others is left over.
  const sixth = placeFive({ players: [p("a", 1), p("b", 2), p("c", 3), p("d", 4), p("e", 5), p("x", 3)], pinned: { x: 1 } });
  assert.deepEqual(sixth.spots, [
    { spot: 1, id: "x" },
    { spot: 2, id: "a" },
    { spot: 3, id: "b" },
    { spot: 4, id: "c" },
    { spot: 5, id: "d" },
    { spot: null, id: "e" },
  ]);
  assert.deepEqual(sixth.outOfRange, []);
  const twice = placeFive({ players: [p("a", 1), p("a", 1), p("b", 2)] });
  assert.equal(twice.spots.length, 2);
  assert.deepEqual(placeFive({ players: [] }), { spots: [], outOfRange: [] });
  // A pinned spot outside the spots on offer is ignored.
  assert.deepEqual(placeFive({ players: [p("a", 1), p("b", 2)], spots: [1, 2], pinned: { a: 5 } }).spots, [{ spot: 1, id: "a" }, { spot: 2, id: "b" }]);
}

// Every arrangement of every set of homes: nobody out of range whenever some arrangement allows it.
{
  const perms = (xs: number[]): number[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));
  const all = perms([1, 2, 3, 4, 5]);
  let checked = 0;
  for (let n = 0; n < 5 ** 5; n++) {
    const homes = [0, 1, 2, 3, 4].map((k) => (Math.floor(n / 5 ** k) % 5) + 1) as CourtSpot[];
    const players = homes.map((h, i) => p(`p${i}`, h));
    const cost = (perm: number[]) => homes.reduce((sum, h, i) => sum + Math.max(0, Math.abs(perm[i] - h) - 1), 0);
    const outs = (perm: number[]) => homes.filter((h, i) => Math.abs(perm[i] - h) > 1).length;
    const worstOf = (perm: number[]) => Math.max(...homes.map((h, i) => Math.max(0, Math.abs(perm[i] - h) - 1)));
    // Worst case first, then how many, then how much in all.
    const worst = Math.min(...all.map(worstOf));
    const fewest = Math.min(...all.filter((x) => worstOf(x) === worst).map(outs));
    const least = Math.min(...all.filter((x) => worstOf(x) === worst && outs(x) === fewest).map(cost));
    const r = placeFive({ players });
    assert.equal(r.spots.length, 5);
    assert.equal(new Set(r.spots.map((x) => x.spot)).size, 5);
    assert.deepEqual(ruleCost({ players }), { worst, players: fewest, steps: least }, `homes ${homes.join("")}`);
    checked += 1;
  }
  assert.equal(checked, 3125);
}

// First guess for the Bench Sheet: a spread over each group's spots.
{
  const groups = groupsFor({ groupLayout: "guards-front", guardSpots: 2, frontSpots: 3 });
  const roster = [
    ...["g1", "g2", "g3", "g4"].map((id) => ({ id, role: "guard" })),
    ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, role: "front" })),
  ];
  // No tags at all (a team that never set any): guards alternate 1, 2; front spreads 3, 4, 5.
  assert.deepEqual(suggestHomeSpots(roster, groups), { g1: 1, g2: 2, g3: 1, g4: 2, f1: 3, f2: 4, f3: 5, f4: 3, f5: 4, f6: 5 });
  // Tagged guards keep their spot; Bigs take the 5 and 4, the others the 3 first.
  const tagged = suggestHomeSpots(
    [
      { id: "g1", role: "guard", position: "2" },
      { id: "g2", role: "guard", position: "2" },
      { id: "g3", role: "guard" },
      { id: "f1", role: "front" },
      { id: "f2", role: "front", big: true },
      { id: "f3", role: "front", big: true },
      { id: "f4", role: "front", big: true },
      { id: "f5", role: "front" },
    ],
    groups,
  );
  assert.deepEqual(tagged, { g1: 2, g2: 2, g3: 1, f1: 3, f2: 5, f3: 4, f4: 4, f5: 3 });
  // A saved 1–5 is kept when it's one of the group's spots; a stray one is replaced.
  assert.deepEqual(suggestHomeSpots([{ id: "f1", role: "front", position: "4" }, { id: "f2", role: "front", position: "1" }], groups), { f1: 4, f2: 3 });
  // Other layouts.
  const five = suggestHomeSpots(["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id, role: "all" })), GROUP_LAYOUTS["five-out"].groups);
  assert.deepEqual(Object.values(five), [1, 2, 3, 4, 5, 1, 2]);
  const gfc = suggestHomeSpots(
    [{ id: "g", role: "guard" }, { id: "f1", role: "forward" }, { id: "f2", role: "forward" }, { id: "c1", role: "center" }, { id: "c2", role: "center" }],
    GROUP_LAYOUTS["guards-forwards-center"].groups,
  );
  assert.deepEqual(gfc, { g: 1, f1: 3, f2: 4, c1: 5, c2: 5 });
  // A player whose role isn't one of the groups gets nothing (roles carry over elsewhere first).
  assert.deepEqual(suggestHomeSpots([{ id: "x", role: "big" }], groups), {});
}

// Three spots: never more than two homed at either end, the rest in the middle.
{
  const front: CourtSpot[] = [3, 4, 5];
  assert.deepEqual(homeSpotCounts(3, front), [1, 1, 1]);
  assert.deepEqual(homeSpotCounts(4, front), [1, 2, 1]);
  assert.deepEqual(homeSpotCounts(6, front), [2, 2, 2]);
  assert.deepEqual(homeSpotCounts(7, front), [2, 3, 2]);
  assert.deepEqual(homeSpotCounts(10, front), [2, 6, 2]);
  assert.deepEqual(homeSpotCounts(5, [1, 2]), [3, 2]);
  assert.deepEqual(homeSpotCounts(7, [1, 2, 3, 4, 5]), [2, 2, 1, 1, 1]);
  // The two rosters that used to break: three 3s (nobody for the 5) and three 5s (nobody for the 3).
  assert.equal(everyGroupFits([3, 4, 5, 3, 4, 5, 3], front), false);
  assert.equal(everyGroupFits([3, 4, 5, 5, 4, 5], front), false);
  const groups = groupsFor({ groupLayout: "guards-front", guardSpots: 2, frontSpots: 3 });
  const seven = suggestHomeSpots(["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id, role: "front" })), groups);
  assert.deepEqual(Object.values(seven), [3, 4, 5, 3, 4, 5, 4]);
  const bigs = suggestHomeSpots(["a", "b", "c", "d", "e", "f"].map((id, i) => ({ id, role: "front", big: i >= 3 })), groups);
  assert.deepEqual(bigs, { a: 3, b: 4, c: 3, d: 5, e: 4, f: 5 });
}

// Every roster: any five the layout can field from the suggested spots can be arranged within the rule.
{
  const fits = (homes: CourtSpot[], spots: CourtSpot[]) => everyGroupFits(homes, spots);
  let rosters = 0;
  // Guards / Front: 2 to 6 guards, 3 to 7 front, every mix of Bigs among the front players (and of tagged 1s and 2s among guards).
  const gf = groupsFor({ groupLayout: "guards-front", guardSpots: 2, frontSpots: 3 });
  for (let g = 2; g <= 6; g++) for (let f = 3; f <= 7; f++) for (let mask = 0; mask < 2 ** f; mask++) {
    const players = [
      ...Array.from({ length: g }, (_, i) => ({ id: `g${i}`, role: "guard" })),
      ...Array.from({ length: f }, (_, i) => ({ id: `f${i}`, role: "front", big: !!(mask & (1 << i)) })),
    ];
    const homes = suggestHomeSpots(players, gf);
    assert.equal(Object.keys(homes).length, g + f);
    assert.ok(fits(players.filter((x) => x.role === "front").map((x) => homes[x.id]), [3, 4, 5]), `guards ${g}, front ${f}, bigs ${mask.toString(2)}`);
    assert.ok(fits(players.filter((x) => x.role === "guard").map((x) => homes[x.id]), [1, 2]));
    // And put together: any two guards with any three front players, on all five spots.
    if (mask === 0 || mask === 2 ** f - 1 || mask === 0b101) {
      const G = players.filter((x) => x.role === "guard");
      const F = players.filter((x) => x.role === "front");
      for (let a = 0; a < G.length; a++) for (let b = a + 1; b < G.length; b++)
        for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) for (let k = j + 1; k < F.length; k++) {
          const five = [G[a], G[b], F[i], F[j], F[k]].map((x) => p(x.id, homes[x.id]));
          assert.equal(ruleCost({ players: five }).players, 0, five.map((x) => `${x.id}:${x.home}`).join(" "));
        }
    }
    rosters += 1;
  }
  assert.equal(rosters, 1240);
  // Other spot counts for Guards / Front (3 + 2, 1 + 4, 4 + 1) and the other grouped layouts.
  const layouts = [
    groupsFor({ groupLayout: "guards-front", guardSpots: 3, frontSpots: 2 }),
    groupsFor({ groupLayout: "guards-front", guardSpots: 1, frontSpots: 4 }),
    groupsFor({ groupLayout: "guards-front", guardSpots: 4, frontSpots: 1 }),
    GROUP_LAYOUTS["guards-forwards-center"].groups,
    GROUP_LAYOUTS["perimeter-bigs"].groups,
  ];
  for (const groups of layouts) for (const group of groups) for (let n = 1; n <= 9; n++) {
    const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, role: group.key }));
    const homes = suggestHomeSpots(players, groups);
    assert.ok(Object.values(homes).every((h) => group.spots.includes(h)));
    // Four spots hold at most six players this way: three who can reach the low end and three the high end
    // (a seventh makes four on one side, and four from one side can't cover the far spot).
    const possible = group.spots.length < 4 || n <= 6;
    assert.equal(fits(Object.values(homes), group.spots), possible, `${group.key} ${group.spots.join("")} with ${n}`);
  }
  // One group of five ("Everyone flexes"): no home spots can make every five legal with a big roster, so it's an even spread and says so in its comment.
  const nine = suggestHomeSpots(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, role: "all" })), GROUP_LAYOUTS["five-out"].groups);
  assert.deepEqual(Object.values(nine), [1, 2, 3, 4, 5, 1, 2, 3, 4]);
  assert.equal(everyGroupFits(Object.values(nine), [1, 2, 3, 4, 5]), false);
}

console.log("basketball-placement: ok");
