// The home-spot rule where the app chooses by itself: the rotation's spots,
// Rebalance, the closing five, the coach's-five pairing, filling an open
// place and the upper-half suggestion. The rule itself: basketball-placement.
import assert from "node:assert/strict";
import {
  DEFAULT_BASKETBALL_SETTINGS, GROUP_LAYOUTS, buildRotation, courtPlacement, groupsFor, roleIn, spotsByShift, stickySpots,
  type BasketballPlayer, type CourtSpot, type HomePosition,
} from "../src/lib/basketball-rotation.ts";
import { DEFAULT_REBALANCE_RULES, chooseFive, placeInSpots, rebalance, type RebalancePlayer } from "../src/lib/basketball-rebalance.ts";
import { everyGroupFits, ruleCost, ruleCostNumber, suggestHomeSpots } from "../src/lib/basketball-placement.ts";
import {
  addToCourt, applyRebalance, courtSpots, flexFive, homeIn, moveOnCourt, onCourtIds, pairsForFive, planRebalance, setFlexIds,
  settle, startClock, startState, stopClock, takeOut,
} from "../src/lib/basketball-live.ts";
import { bestFive } from "../src/lib/basketball-best-five.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const groups = groupsFor({ groupLayout: "guards-front", guardSpots: 2, frontSpots: 3 });
const pl = (id: string, role: string, position: HomePosition | null = null, big = false): BasketballPlayer => ({ id, name: id, role, position, big });
const spotOf = (spots: { spot: CourtSpot | null; id: string }[]) => Object.fromEntries(spots.map((x) => [x.id, x.spot]));

// A home spot of 3–5 doesn't make a player a guard when the layout changes.
{
  assert.equal(roleIn("guards-front", { role: "all", position: "4" }), "front");
  assert.equal(roleIn("guards-front", { role: "all", position: "2" }), "guard");
  assert.equal(roleIn("guards-forwards-center", { role: "perimeter", position: "3" }), "forward");
}

// Spots on the sheet and on court: home first, then one step, and stayers keep theirs.
{
  const roster = [pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("f3", "front", "3"), pl("f4", "front", "4"), pl("f5", "front", "5"), pl("f4b", "front", "4"), pl("f5b", "front", "5")];
  const on = (g: string[], f: string[]) => [{ ids: g, spots: groups[0].spots }, { ids: f, spots: groups[1].spots }];
  assert.deepEqual(spotOf(stickySpots(on(["g2", "g1"], ["f5", "f4", "f3"]), roster, null)), { g1: 1, g2: 2, f3: 3, f4: 4, f5: 5 });
  // Two 4s and a 5: the first 4 by name keeps the 4, the other plays the 3, never the 5 at the 3.
  assert.deepEqual(spotOf(stickySpots(on(["g1", "g2"], ["f5", "f4", "f4b"]), roster, null)), { g1: 1, g2: 2, f4b: 3, f4: 4, f5: 5 });
  // f4b comes on for f3 while f4 is at the 4: f4 stays, f4b takes the open 3.
  assert.deepEqual(spotOf(stickySpots(on(["g1", "g2"], ["f4", "f5", "f4b"]), roster, new Map([["g1", 1], ["g2", 2], ["f4", 4], ["f5", 5]]))), { g1: 1, g2: 2, f4b: 3, f4: 4, f5: 5 });
  // Two 5s and a 3 (the old way could put a 5 at the 3 or 4 too; here it's reported as fine: 5→4 is one step).
  const twoFives = courtPlacement(on(["g1", "g2"], ["f5", "f5b", "f3"]), roster)!;
  assert.deepEqual(spotOf(twoFives.spots), { g1: 1, g2: 2, f3: 3, f5b: 4, f5: 5 });
  assert.deepEqual(twoFives.outOfRange, []);
  // The coach's spot for this game comes before the player's own.
  assert.deepEqual(spotOf(stickySpots(on(["g1", "g2"], ["f3", "f4", "f5"]), roster, null, { f3: 5, f5: 3 })), { g1: 1, g2: 2, f5: 3, f4: 4, f3: 5 });
  // Nobody with a home spot: null, and the old placement is used unchanged.
  const plain = [pl("a", "guard"), pl("b", "guard"), pl("c", "front"), pl("d", "front", null, true), pl("e", "front")];
  assert.equal(courtPlacement(on(["a", "b"], ["c", "d", "e"]), plain), null);
  assert.deepEqual(spotOf(stickySpots(on(["a", "b"], ["c", "d", "e"]), plain, null)), { a: 1, b: 2, c: 3, e: 4, d: 5 });
}

// The sheet says when the rotation puts someone more than a step from home.
{
  // Front: two 3s and two 5s, three on court. Whenever both 3s are on with one 5, one 3... is fine at the 4;
  // with three 5s and a 3 a 5 would have to play the 3.
  const roster = [pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("a5", "front", "5"), pl("b5", "front", "5"), pl("c5", "front", "5"), pl("d3", "front", "3")];
  const input = { players: roster, order: roster.map((p) => p.id), settings: { ...DEFAULT_BASKETBALL_SETTINGS, subSize: 1 } };
  const r = buildRotation(input);
  const warning = r.warnings.find((w) => w.startsWith("Home spots:"));
  assert.ok(warning, "three 5s together: one of them plays the 3");
  assert.match(warning!, /\(a 5\) plays the 3/);
  // The sheet's spots match what was reported: everyone else within a step.
  const first = spotsByShift(r, roster).get(0)!;
  assert.equal(first.get(1), "g1");
  assert.equal(first.get(2), "g2");
  // A roster that fits has no such warning; neither has one without home spots.
  const fine = [pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("g3", "guard", "1"), pl("f3", "front", "3"), pl("f4", "front", "4"), pl("f5", "front", "5"), pl("f4b", "front", "4")];
  assert.ok(!buildRotation({ ...input, players: fine, order: fine.map((p) => p.id) }).warnings.some((w) => w.startsWith("Home spots:")));
  const none = fine.map((p) => ({ ...p, position: null }));
  assert.ok(!buildRotation({ ...input, players: none, order: none.map((p) => p.id) }).warnings.some((w) => w.startsWith("Home spots:")));
}

const rp = (id: string, group: string, home: CourtSpot | null, over: Partial<RebalancePlayer> = {}): RebalancePlayer => ({
  id, group, home, playedSec: 0, targetSec: 960, on: false, stintSec: 0, ...over,
});
const farFromHome = (shifts: string[][], home: Record<string, CourtSpot | null>) =>
  shifts.flatMap((five, k) => five.flatMap((id, i) => (home[id] != null && Math.abs(i + 1 - home[id]!) > 1 ? [`shift ${k + 1}: ${id} (a ${home[id]}) at the ${i + 1}`] : [])));

// Rebalance: nobody more than a step from home when the roster allows it.
{
  // 10 players, two per spot. Four 4-minute shifts left.
  const home: Record<string, CourtSpot> = { a1: 1, b1: 1, a2: 2, b2: 2, a3: 3, b3: 3, a4: 4, b4: 4, a5: 5, b5: 5 };
  const on = ["a1", "a2", "a3", "a4", "a5"];
  const players = Object.keys(home).map((id) => rp(id, home[id] <= 2 ? "guard" : "front", home[id], { on: on.includes(id), playedSec: on.includes(id) ? 480 : 240 }));
  const r = rebalance({ players, spotOrder: on, currentLeftSec: 0, shifts: [240, 240, 240, 240], groups, rules: DEFAULT_REBALANCE_RULES });
  assert.deepEqual(farFromHome(r.shifts, home), []);
  assert.ok(!r.warnings.some((w) => /plays the/.test(w)), r.warnings.join(" | "));
  for (const five of r.shifts) assert.equal(new Set(five).size, 5);
}

// Rebalance, lopsided roster: the rule holds, minutes can't be evened, and nobody is under the minimum.
{
  // 7 guards (homes 1 or 2), 1 wing (3), 2 bigs (4, 5); a 32-minute game from the start, 4-minute shifts.
  const home: Record<string, CourtSpot> = { g1: 1, g2: 2, g3: 1, g4: 2, g5: 1, g6: 2, g7: 1, w: 3, b4: 4, b5: 5 };
  const on = ["g1", "g2", "w", "b4", "b5"];
  const players = Object.keys(home).map((id) => rp(id, home[id] <= 2 ? "guard" : "front", home[id], { on: on.includes(id) }));
  const rules = { ...DEFAULT_REBALANCE_RULES, maxOnSec: 3600, maxBenchSec: 3600 };
  const r = rebalance({ players, spotOrder: on, currentLeftSec: 240, shifts: Array(7).fill(240), groups, rules });
  assert.deepEqual(farFromHome(r.shifts, home), [], "no guard at the 4 or 5");
  const min = (ids: string[]) => Math.min(...ids.map((id) => r.projectedSec.get(id)!));
  const max = (ids: string[]) => Math.max(...ids.map((id) => r.projectedSec.get(id)!));
  const guards = Object.keys(home).filter((id) => id.startsWith("g"));
  assert.ok(max(guards) <= 16 * 60, "guards share the 1–3: under an equal share each");
  assert.ok(min(["w", "b4", "b5"]) >= 20 * 60, "the wing and bigs carry the 4 and 5");
  assert.ok(min(guards) >= 12 * 60, "nobody under the minimum (equal share minus 4)");
  // The same roster without home spots is evened out as before, guards at the 4 and 5 included.
  const free = rebalance({ players: players.map((p) => ({ ...p, home: null })), spotOrder: on, currentLeftSec: 240, shifts: Array(7).fill(240), groups, rules: { ...rules, keepGroupBalance: false } });
  assert.ok(Math.max(...[...free.projectedSec.values()]) - Math.min(...[...free.projectedSec.values()]) <= 240);
}

// Rebalance when it can't be met: the fewest out of range, and it says who.
{
  // The only big has hit the on-court limit and must sit; everyone else is a guard.
  const home: Record<string, CourtSpot> = { g1: 1, g2: 2, g3: 1, g4: 2, g5: 1, g6: 2, c: 5 };
  const on = ["g1", "g2", "g3", "g4", "c"];
  const players = Object.keys(home).map((id) => rp(id, id === "c" ? "front" : "guard", home[id], { on: on.includes(id), stintSec: id === "c" ? 470 : 0, playedSec: 470 }));
  const r = rebalance({ players, spotOrder: on, currentLeftSec: 0, shifts: [240], groups, rules: { ...DEFAULT_REBALANCE_RULES, keepGroupBalance: false } }, (id) => id.toUpperCase());
  assert.ok(!r.shifts[0].includes("c"), "the limit comes before the home spot");
  const notes = r.warnings.filter((w) => /plays the/.test(w));
  assert.equal(notes.length, 2, r.warnings.join(" | "));
  assert.match(notes[0], /^Shift 1: G\d \(a 2\) plays the 4\. Nobody nearer that spot could play within your limits\.$/);
  assert.match(notes[1], /\(a 2\) plays the 5/);
}

// The minimum comes before the home spot: a player who can't reach it otherwise plays out of range, and it's said.
{
  // Last shift. z (a 5) has barely played; the 4 and 5 are taken by players who must stay within range... but five 1s and z.
  const home: Record<string, CourtSpot> = { a: 1, b: 2, c: 3, d: 2, e: 1, z: 1 };
  const on = ["a", "b", "c", "d", "e"];
  const players = Object.keys(home).map((id) => rp(id, "all", home[id], { on: on.includes(id), playedSec: id === "z" ? 0 : 900 }));
  const all = [{ key: "all", label: "Players", one: "Player", short: "P", spots: [1, 2, 3, 4, 5] as CourtSpot[] }];
  const r = rebalance({ players, spotOrder: on, currentLeftSec: 0, shifts: [300], groups: all, rules: DEFAULT_REBALANCE_RULES });
  assert.ok(r.shifts[0].includes("z"), "z plays the last shift");
  assert.ok(r.warnings.some((w) => /plays the/.test(w)), "and the app says someone is out of range");
}

// chooseFive and placeInSpots without home spots are exactly as before.
{
  const groupOf = (id: string) => (id.startsWith("g") ? "guard" : "front");
  const ranked = ["g1", "g2", "g3", "f1", "f2", "f3", "f4"];
  const slots = new Map([["guard", 2], ["front", 3]]);
  const rules = { neverTogether: [], atLeastOne: [] };
  assert.deepEqual(chooseFive(ranked, [], groupOf, slots, rules), chooseFive(ranked, [], groupOf, slots, rules, undefined));
  assert.deepEqual(chooseFive(ranked, [], groupOf, slots, rules), ["g1", "g2", "f1", "f2", "f3"]);
  // With the rule: g3 (a 2) is skipped for the open 5 while a front player is there.
  const home: Record<string, CourtSpot> = { g1: 1, g2: 2, g3: 2, g4: 2, f1: 3, f2: 4, f3: 5, f4: 5 };
  const cost = (ids: string[]) => {
    const c = ruleCost({ players: ids.map((id) => ({ id, home: home[id], groupSpots: groups.find((g) => g.key === groupOf(id))!.spots })) });
    return ruleCostNumber(c);
  };
  // By need alone the five would be g1 g2 g3 f1 f2 (nobody for the 5); with the rule f2 (a 4) covers the 5 and it fits.
  assert.deepEqual(chooseFive(["g1", "g2", "g3", "f1", "f2", "f4", "f3"], [], groupOf, null, rules, cost), ["g1", "g2", "g3", "f1", "f2"]);
  // Four guards ahead by need: the fourth (a 2) would have to play the 4, so a front player goes on instead.
  assert.deepEqual(chooseFive(["g1", "g2", "g3", "g4", "f1", "f3", "f2"], [], groupOf, null, rules, (ids) => cost(ids)), ["g1", "g2", "g3", "f1", "f3"]);
  assert.deepEqual(placeInSpots(["g1", "g2", "f1", "f2", "f3"], ["g1", "g3", "f1", "f2", "f4"], groups, groupOf), ["g1", "g3", "f1", "f2", "f4"]);
  assert.deepEqual(placeInSpots(["g1", "g2", "f1", "f2", "f3"], ["g1", "g3", "f1", "f2", "f4"], groups, groupOf, () => null), ["g1", "g3", "f1", "f2", "f4"]);
  // With home spots a newcomer goes within a step of home, not just to the first open spot.
  // f1 (the 3) goes off, f4 (a 5) comes on: f2 and f3 stay at the 4 and 5, so f4 would be two steps out at the 3.
  // Stayers move only for that: f2 (a 4) slides to the 3, f4 takes the 4.
  assert.deepEqual(placeInSpots(["g1", "g2", "f1", "f2", "f3"], ["g1", "g2", "f2", "f3", "f4"], groups, groupOf, (id) => home[id]), ["g1", "g2", "f2", "f4", "f3"]);
}

// A live game.
const roster = [
  pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("g3", "guard", "1"), pl("g4", "guard", "2"),
  pl("f3", "front", "3"), pl("f4", "front", "4"), pl("f5", "front", "5"), pl("f3b", "front", "3"), pl("f4b", "front", "4"), pl("f5b", "front", "5"),
];
const settings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 16, shiftMinutes: 4, subSize: 2, flexShifts: 1 };
const begin = (players = roster) => stopClock(settle(startClock(startState({ players, order: players.map((p) => p.id), settings }), 0), 60_000), 60_000);

// The closing five: open places go to someone who can play them within a step; spots follow home.
{
  const s = begin();
  assert.deepEqual(spotOf(courtSpots(s)), { g1: 1, g2: 2, f3: 3, f4: 4, f5: 5 });
  // Picked: both 5s and a 4. The other two places are the 1–3: guards on court stay.
  const five = flexFive(setFlexIds(s, ["f5", "f5b", "f4b"]));
  assert.equal(five.length, 5);
  const home = (id: string) => homeIn(s, id)!;
  five.forEach((id, i) => assert.ok(Math.abs(i + 1 - home(id)) <= 1 || ["f5", "f5b", "f4b"].includes(id), `${id} at the ${i + 1}`));
  assert.deepEqual(five.slice(0, 2), ["g1", "g2"]);
  // No home spots: the same picks give the same five as before the rule.
  const plain = begin(roster.map((p) => ({ ...p, position: null })));
  assert.deepEqual(flexFive(setFlexIds(plain, ["f5", "f5b", "f4b"])), ["g1", "g2", "f5b", "f4b", "f5"]);
}

// The coach's own five: who comes in is paired with someone at their own spot.
{
  const s = begin();
  // f5b and f3b for f3 and f5: old pairing went by list order (f3b for... whichever came first).
  const pairs = pairsForFive(s, ["g1", "g2", "f4", "f5b", "f3b"]);
  assert.deepEqual(pairs.sort((a, b) => a.in.localeCompare(b.in)), [{ in: "f3b", out: "f3" }, { in: "f5b", out: "f5" }]);
  // Across groups (a guard for a front player): the nearest home goes to the nearest spot.
  const cross = pairsForFive(s, ["g1", "g2", "g4", "f4", "f5b"]);
  assert.deepEqual(cross.sort((a, b) => a.in.localeCompare(b.in)), [{ in: "f5b", out: "f5" }, { in: "g4", out: "f3" }]);
}

// Filling an open place: the short group nearest the player's home.
{
  let s = begin();
  s = takeOut(s, 60_000, "g2");
  s = takeOut(s, 60_000, "g3");
  s = takeOut(s, 60_000, "g4");
  assert.equal(onCourtIds(s).length, 4);
  const before = new Map(courtSpots(s).flatMap((x) => (x.spot ? [[x.id, x.spot] as [string, CourtSpot]] : [])));
  const filled = addToCourt(s, 60_000, "f3b");
  assert.equal(onCourtIds(filled).length, 5);
  // f3b (a 3) is in range at the 2; everyone else stays where they were.
  assert.deepEqual(spotOf(courtSpots(filled, before)), { g1: 1, f3b: 2, f3: 3, f4: 4, f5: 5 });
  // A 5 coming on for the missing guard: nobody can cover the 2 within a step except by sliding f3 down.
  const big = addToCourt(s, 60_000, "f5b");
  assert.deepEqual(spotOf(courtSpots(big, before)), { g1: 1, f3: 2, f4: 3, f5b: 4, f5: 5 });
}

// A move on court is that player's spot for the game: Rebalance keeps them within a step of it.
{
  let s = begin();
  s = moveOnCourt(s, 60_000, courtSpots(s), "f3", 5); // f3 to the 5, f5 to the 3
  assert.deepEqual(spotOf(courtSpots(s)), { g1: 1, g2: 2, f5: 3, f4: 4, f3: 5 });
  assert.equal(homeIn(s, "f3"), 5);
  assert.equal(homeIn(s, "f5"), 3);
  const targets = minuteTargets(roster.map((p) => p.id), 32 * 60);
  const plan = planRebalance(s, targets, DEFAULT_REBALANCE_RULES);
  const far = plan.shifts.flatMap((five, k) => five.flatMap((id, i) => (Math.abs(i + 1 - homeIn(s, id)!) > 1 ? [`shift ${k + 1}: ${id} at the ${i + 1}`] : [])));
  assert.deepEqual(far, []);
  // While those five stay on, the moved players stay exactly where the coach put them.
  const first = plan.shifts[0];
  for (const id of ["f3", "f5"]) if (first.includes(id)) assert.equal(first.indexOf(id) + 1, id === "f3" ? 5 : 3);
  // After Rebalance the game follows the plan; a move there is remembered too.
  let after = applyRebalance(s, 60_000, plan);
  assert.equal(homeIn(after, "f3"), 5, "kept through Rebalance");
  const now = courtSpots(after);
  const mover = now[0].id;
  after = moveOnCourt(after, 60_000, now, mover, 2);
  assert.equal(homeIn(after, mover), 2);
  assert.equal(homeIn(after, now[1].id), 1);
}

// The upper-half suggestion prefers a five that fits the rule when all else is equal.
{
  const players = [pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("f3", "front", "3"), pl("f5", "front", "5"), pl("x5", "front", "5"), pl("y4", "front", "4")];
  const best = bestFive({ ids: players.map((p) => p.id), players, settings, upperHalf: ["g1", "g2", "f3"] });
  // f3 + two of (f5, x5, y4): the pair with the 4 fits; two 5s also fit (5→4). All fit: owed decides. Make one not fit:
  const tight = [pl("g1", "guard", "1"), pl("g2", "guard", "2"), pl("a5", "front", "5"), pl("b5", "front", "5"), pl("c5", "front", "5"), pl("d3", "front", "3")];
  const pick = bestFive({ ids: tight.map((p) => p.id), players: tight, settings, upperHalf: ["g1", "g2"], owedSec: new Map([["a5", 500], ["b5", 400], ["c5", 300], ["d3", 0]]) })!;
  assert.ok(best);
  assert.ok(pick.ids.includes("d3"), "three 5s would put one at the 3: the 3 goes on though owed the least");
  // Without home spots: owed time decides, as before.
  const plain = tight.map((p) => ({ ...p, position: null }));
  const before = bestFive({ ids: plain.map((p) => p.id), players: plain, settings, upperHalf: ["g1", "g2"], owedSec: new Map([["a5", 500], ["b5", 400], ["c5", 300], ["d3", 0]]) })!;
  assert.deepEqual([...before.ids].sort(), ["a5", "b5", "c5", "g1", "g2"]);
}

// "Everyone flexes" (one group of all five spots) with 9 or 12 players: not every five can be
// arranged within the rule whatever the home spots, so Rebalance has to pick fives by what the
// rule costs. It finds a five that fits in every shift and still evens the minutes.
for (const n of [9, 12]) {
  const all = GROUP_LAYOUTS["five-out"].groups;
  const ids = Array.from({ length: n }, (_, i) => `p${String(i).padStart(2, "0")}`);
  const home = suggestHomeSpots(ids.map((id) => ({ id, role: all[0].key })), all);
  assert.equal(everyGroupFits(Object.values(home), all[0].spots), false, "some fives can't fit");
  const on = ids.slice(0, 5);
  const shiftSec = 150;
  const result = rebalance({
    players: ids.map((id) => ({ id, group: all[0].key, playedSec: 0, targetSec: Math.round((15 * shiftSec * 5) / n), on: on.includes(id), stintSec: 0, home: home[id] })),
    spotOrder: on,
    currentLeftSec: shiftSec,
    shifts: Array(14).fill(shiftSec),
    groups: all,
    rules: DEFAULT_REBALANCE_RULES,
  });
  assert.equal(result.shifts.length, 14);
  for (const five of result.shifts) {
    assert.equal(new Set(five).size, 5);
    assert.deepEqual(ruleCost({ players: five.map((id) => ({ id, home: home[id] })) }), { worst: 0, players: 0, steps: 0 });
    // And each stands within a step of home.
    five.forEach((id, i) => assert.ok(Math.abs(i + 1 - home[id]) <= 1, `${id} (a ${home[id]}) at the ${i + 1}`));
  }
  assert.deepEqual(result.warnings, []);
  const sec = ids.map((id) => result.projectedSec.get(id)!);
  assert.ok(Math.max(...sec) - Math.min(...sec) <= shiftSec, `${n} players: within one shift of each other`);
}

console.log("basketball-home-spots: ok");
