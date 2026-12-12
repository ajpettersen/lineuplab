// Where the coach puts a player is exact.
//
// "Have the ability to be manually moved": a spot the coach gives a player
// (a move on court, a starter spot or the fives in Set Lineup) is not a home
// spot with a step of slack. While that player stays on court they keep it
// through every sub and Rebalance, and so does the player they traded with,
// until the coach moves them or they come off.
//
// And a team with no home spots saved on any player sees nothing new at all:
// with the two fives saved, fives after a trade, starter spots the coach
// changed and moves on court, every sheet, game and Rebalance is the same as
// on main before home spots (digests recorded there; RECORD=1 to print).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as rot from "../src/lib/basketball-rotation.ts";
import * as reb from "../src/lib/basketball-rebalance.ts";
import * as live from "../src/lib/basketball-live.ts";
import * as fives from "../src/lib/basketball-fives.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Spot = rot.CourtSpot;

const NAMES = ["Ava", "Ben", "Cal", "Dee", "Eli", "Fin", "Gus", "Hal", "Ivy", "Jo"];
const team = (n: number, homes: Record<string, string> = {}) =>
  NAMES.slice(0, n).map((name, i) => ({ id: name, name, role: i < 4 ? "guard" : "front", big: false, position: homes[name] ?? null }));
const floor = (spots: { spot: Spot | null; id: string }[]) => spots.map((x) => `${x.spot}=${x.id}`).join(" ");
const asMap = (spots: { spot: Spot | null; id: string }[]) => new Map(spots.filter((x) => x.spot !== null).map((x) => [x.id, x.spot as Spot]));
/** The court page: each drawing starts from the one before. */
function page(s: Any) {
  let state = s;
  let drawn = live.courtSpots(state, null);
  return {
    get state() { return state; },
    get drawn() { return drawn; },
    do(next: Any) { state = next; drawn = live.courtSpots(state, asMap(drawn)); return drawn; },
  };
}
const SHIFT = 150_000;

// ── The Auditor's first case: 2 at a time, a move on court, then a sub ────
for (const homes of [{}, { Ava: "1", Ben: "2", Cal: "1", Dee: "2", Eli: "3", Fin: "4", Gus: "5", Hal: "3", Ivy: "4", Jo: "5" }, { Cal: "1" }, { Hal: "4" }] as Record<string, string>[]) {
  const input = { players: team(10, homes), settings: { ...rot.DEFAULT_BASKETBALL_SETTINGS, subSize: 2 }, order: NAMES };
  const p = page(live.startClock(live.startState(input as Any), 0));
  assert.equal(floor(p.drawn), "1=Ava 2=Ben 3=Eli 4=Fin 5=Gus");
  // The coach moves Ben from the 2 to the 3; Eli takes the 2.
  p.do(live.moveOnCourt(p.state, 1000, p.drawn, "Ben", 3));
  assert.equal(floor(p.drawn), "1=Ava 2=Eli 3=Ben 4=Fin 5=Gus");
  // Next sub: Cal for Ava, Hal for Eli. Ben never left the court, so Ben is still at the 3.
  p.do(live.makeSub(live.settle(p.state, SHIFT), SHIFT));
  assert.equal(floor(p.drawn), "1=Cal 2=Hal 3=Ben 4=Fin 5=Gus", `homes ${JSON.stringify(homes)}`);
}

// ── The second: 1 at a time, Ava moved from the 1 to the 3 ────────────────
for (const homes of [{}, { Ava: "1", Ben: "2", Eli: "3", Hal: "3" }, { Hal: "5" }] as Record<string, string>[]) {
  const input = { players: team(10, homes), settings: { ...rot.DEFAULT_BASKETBALL_SETTINGS, subSize: 1 }, order: NAMES };
  const p = page(live.startClock(live.startState(input as Any), 0));
  p.do(live.moveOnCourt(p.state, 1000, p.drawn, "Ava", 3));
  const moved = asMap(p.drawn);
  assert.equal(moved.get("Ava"), 3);
  const partner = [...moved].find(([id, spot]) => spot === 1)![0];
  p.do(live.makeSub(live.settle(p.state, SHIFT), SHIFT));
  const after = asMap(p.drawn);
  assert.equal(after.get("Ava"), 3, `Ava stays at the 3 (homes ${JSON.stringify(homes)}): ${floor(p.drawn)}`);
  if (after.has(partner)) assert.equal(after.get(partner), 1, "and whoever Ava traded with keeps the 1");
}

// ── Starter spots the coach set in Set Lineup hold the same way (the Bench Sheet) ──
for (const homes of [{}, { Ava: "1", Ben: "2", Cal: "1", Dee: "2", Eli: "3", Fin: "4", Gus: "5", Hal: "3" }] as Record<string, string>[]) {
  const input = { players: team(10, homes), settings: { ...rot.DEFAULT_BASKETBALL_SETTINGS, subSize: 2 }, order: NAMES, starterSpots: { Ava: 1, Eli: 2, Ben: 3, Fin: 4, Gus: 5 } };
  const built = rot.buildRotation(input as Any);
  const sheet = rot.spotsByShift(built, rot.withLayoutRoles(input.players as Any, input.settings));
  assert.equal([1, 2, 3, 4, 5].map((k) => `${k}=${sheet.get(0)!.get(k as Spot)}`).join(" "), "1=Ava 2=Eli 3=Ben 4=Fin 5=Gus");
  assert.equal(sheet.get(1)!.get(3), "Ben", `shift 2: Ben is still at the 3 the coach gave him (homes ${JSON.stringify(homes)})`);
}

// ── Never silently: the two fives stand a 3 at the 1, and the sheet says so ──
{
  const names = ["Ava", "Ben", "Cal", "Dee", "Eli", "Fin", "Gus", "Hal", "Ivy", "Jo", "Kit"];
  const homes: Record<string, string> = { Ava: "5", Ben: "5", Eli: "3", Fin: "3", Ivy: "3" };
  const players = names.map((n) => ({ id: n, name: n, role: "all", big: false, position: homes[n] ?? null }));
  const settings = { ...rot.DEFAULT_BASKETBALL_SETTINGS, groupLayout: "five-out", halfMinutes: 16, shiftMinutes: 2.5, subSize: 5 };
  const f = fives.fivesFromOrder(players as Any, settings as Any, "Kit Gus Dee Cal Hal Ben Ivy Eli Ava Fin Jo".split(" "), []);
  const built = rot.buildRotation({ players, settings, order: fives.fivesOrder(f), homes: fives.homeSpots(f), absentIds: [] } as Any);
  const line = built.warnings.find((w: string) => w.startsWith("Home spots:"));
  assert.ok(line, "three 3s and two 5s on together: someone is two steps out, and the sheet says it");
  assert.match(line!, /\(a 3\) plays the 1/);
  assert.match(line!, /Trade players between the fives or a home spot/);
  // A starter standing where the coach put them is the coach's choice: no line about them.
  const two = rot.buildRotation({ players: team(10, { Ben: "2" }), settings: { ...rot.DEFAULT_BASKETBALL_SETTINGS, subSize: 2 }, order: NAMES, starterSpots: { Ava: 1, Eli: 2, Fin: 3, Ben: 4, Gus: 5 } } as Any);
  const first = rot.spotsByShift(two, rot.withLayoutRoles(team(10, { Ben: "2" }) as Any, rot.DEFAULT_BASKETBALL_SETTINGS)).get(0)!;
  assert.equal(first.get(4), "Ben");
  assert.ok(!two.warnings.some((w: string) => /Ben \(a 2\) plays the 4/.test(w)), two.warnings.join(" | "));
}

// ── Many games, on teams WITH home spots: a hand-placed player never moves while on court ──
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
{
  let checks = 0;
  let previewChecks = 0;
  for (let g = 0; g < 600; g++) {
    const layout = pick(["guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const);
    const groups = rot.GROUP_LAYOUTS[layout].groups;
    const n = 7 + Math.floor(rnd() * 5);
    const players = Array.from({ length: n }, (_, i) => {
      const group = groups[i % groups.length];
      // Most players have a home spot in their group; some have none.
      return { id: `p${i}`, name: `P${String(i).padStart(2, "0")}`, role: group.key, big: rnd() < 0.3, position: rnd() < 0.75 ? String(pick(group.spots)) : null };
    });
    if (!players.some((x) => x.position)) players[0].position = String(groups[0].spots[0]);
    const settings = { ...rot.DEFAULT_BASKETBALL_SETTINGS, groupLayout: layout, subSize: pick([1, 2, 3]), flexShifts: 0 };
    const order = [...players].sort(() => rnd() - 0.5).map((x) => x.id);
    const p = page(live.startClock(live.startState({ players, settings, order } as Any), 0));
    if (p.drawn.filter((x) => x.spot !== null).length < 5) continue;
    const who = pick(p.drawn).id;
    const from = asMap(p.drawn).get(who)!;
    const to = pick(([1, 2, 3, 4, 5] as Spot[]).filter((s) => s !== from));
    p.do(live.moveOnCourt(p.state, 1000, p.drawn, who, to));
    const held = new Map([...asMap(p.drawn)].filter(([, spot]) => spot === to || spot === from));
    assert.equal(held.get(who), to);

    // A Rebalance looked at right after the move: both stay put for as long as the plan keeps them on.
    const ids = players.map((x) => x.id);
    const plan = live.planRebalance(p.state, minuteTargets(ids, rot.gameLength(settings) * 60), reb.DEFAULT_REBALANCE_RULES);
    for (const [id, spot] of held) {
      for (const five of plan.shifts) {
        if (!five.includes(id)) break;
        if (five.length === 5) {
          assert.equal(five.indexOf(id) + 1, spot, `Rebalance preview moved ${id} off the ${spot}: ${five.join(" ")}`);
          previewChecks++;
        }
      }
    }

    // The game goes on: at every sub, whoever of the two is still on court is still at that spot.
    let t = 0;
    for (let k = 0; k < 6 && held.size; k++) {
      t += SHIFT;
      const next = live.settle(p.state, t);
      if (!live.subDue(next)) break;
      p.do(live.makeSub(next, t));
      const now = asMap(p.drawn);
      for (const [id, spot] of [...held]) {
        if (!now.has(id)) held.delete(id); // came off: no longer held
        else {
          assert.equal(now.get(id), spot, `game ${g}, sub ${k + 1}: ${id} was moved off the ${spot} (${floor(p.drawn)})`);
          checks++;
        }
      }
    }
  }
  assert.ok(checks > 1000 && previewChecks > 500, `${checks} / ${previewChecks}`);
}

// ── A team with no home spots: the same as main, whatever the coach set in Set Lineup or moved on court ──
const RECORDED: Record<string, string> = {
  "fivesSheets": "3b2793d64e35594f",
  // Pinned to main, plan spot order taken out (was f347b23a1ec0ca81 as one fingerprint; recorded on 5999688, where that passed).
  "fivesGames": "f20f8ec5428b7e08",
  // Spot order while following a plan. Before the hand-move change 9498313b50a22969; 68 of 10,632, in 12 of 250 games differ, the same five in another order.
  "fivesGamesPlanSpots": "bffd61be77e8a5fd",
  "tradedSheets": "29a22eba79e2c4e1",
  // Pinned to main, plan spot order taken out (was d349e38f9c2c9582 as one fingerprint; recorded on 5999688, where that passed).
  "tradedGames": "3f39c50528b68b40",
  // Spot order while following a plan. Before the hand-move change 070073496cb9dcbf; 70 of 10,632, in 14 of 250 games differ, the same five in another order.
  "tradedGamesPlanSpots": "63ce65943cc145a3",
  "starterSheets": "1f112612eb1d6221",
  // Pinned to main, plan spot order taken out (was b6b85b6a7050ebd0 as one fingerprint; recorded on 5999688, where that passed).
  "starterGames": "859a225d848e080f",
  // Spot order while following a plan. Before the hand-move change 096ebdac109c90f6; 90 of 10,632, in 19 of 250 games differ, the same five in another order.
  "starterGamesPlanSpots": "1fe533a01b4ea0e4",
  // Pinned to main, plan spot order taken out (was 298af98f14fef8ae as one fingerprint; recorded on 5999688, where that passed).
  "movedGames": "e82ef0746a05c690",
  // Spot order while following a plan. Before the hand-move change cfe288a4fcc94064; 88 of 10,632, in 18 of 250 games differ, the same five in another order.
  "movedGamesPlanSpots": "83bfb3680e7ae6b3",
};
const text = (x: unknown) => JSON.stringify(x, (_k, v) => (v instanceof Map ? [...v] : v));
const digest = (x: unknown) => createHash("sha256").update(text(x)).digest("hex").slice(0, 16);
seed = 23;

function roster() {
  const layout = pick(["guards-front", "guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const);
  const keys = rot.GROUP_LAYOUTS[layout].groups.map((g) => g.key);
  const n = 6 + Math.floor(rnd() * 7);
  const lopsided = rnd() < 0.4;
  const players = Array.from({ length: n }, (_, i) => {
    const role = i < keys.length ? keys[i] : lopsided && rnd() < 0.8 ? keys[0] : pick(keys);
    return { id: `p${i}`, name: pick(["Ava", "Ben", "Cal", "Dee", "Eli", "Fin"]) + i, role, big: rnd() < (role === "front" ? 0.5 : 0.1), position: null };
  });
  const settings = { ...rot.DEFAULT_BASKETBALL_SETTINGS, groupLayout: layout, halfMinutes: pick([16, 20]), shiftMinutes: pick([2, 2.5, 4]), subSize: pick([1, 2, 3, 4]), flexShifts: pick([0, 1]) };
  const order = [...players].sort(() => rnd() - 0.5).map((p) => p.id);
  return { players, settings, order };
}

/** What Set Lineup saves for five at a time: the two fives as drawn, or after `trades` trades. */
function withFives(r: ReturnType<typeof roster>, trades: number) {
  const settings = { ...r.settings, subSize: 5 };
  let f = fives.fivesFromOrder(r.players as Any, settings as Any, r.order, []);
  for (let i = 0; i < trades; i++) {
    const all = [...f.first, ...f.second, ...f.extras].filter((id): id is string => !!id);
    f = fives.tradeFives(f, pick(all), pick(all));
  }
  return { players: r.players, settings, order: fives.fivesOrder(f), homes: fives.homeSpots(f), absentIds: [] };
}

/** 1 to 4 at a time with starter spots the coach changed in Set Lineup. */
function withStarterSpots(r: ReturnType<typeof roster>) {
  const built = rot.buildRotation(r as Any);
  const first = rot.spotsByShift(built, rot.withLayoutRoles(r.players as Any, r.settings)).get(0);
  let spots: Record<string, Spot> = Object.fromEntries([...(first ?? [])].map(([spot, id]) => [id, spot]));
  const ids = Object.keys(spots);
  if (ids.length < 2) return null;
  for (let i = 0; i < 1 + Math.floor(rnd() * 2); i++) spots = fives.moveToSpot(spots, pick(ids), pick([1, 2, 3, 4, 5] as Spot[]));
  return { ...r, starterSpots: spots };
}

function sheet(input: Any) {
  const built = rot.buildRotation(input);
  const spots = [...rot.spotsByShift(built, rot.withLayoutRoles(input.players, input.settings))].map(([k, m]) => [k, [...m]]);
  return [built.halves, built.minutes, built.warnings, spots];
}

/** A live game as the court page plays it, the coach moving players on court now and then. */
// The floor, split in two. While the game follows a plan (the coach's own, or after Rebalance), WHO is on the
// floor goes into the fingerprint that is pinned to main, and the ORDER of their spots goes into a fingerprint
// of its own ("…PlanSpots"). Since the hand-move change the court display shows a plan's spots for a shift from
// the moment its time comes, where main showed them at the next lineup action, so only that second fingerprint
// was recorded again. Without a plan the whole floor, spots included, stays in the pinned one.
const planSpots: unknown[] = [];
const floorPinned = (s: Any, spots: { spot: unknown; id: string }[]) => {
  if (!s.script) return spots;
  planSpots.push(spots);
  return spots.map((x) => x.id).sort();
};

function game(input: Any, steps: number[]) {
  const out: unknown[] = [];
  const p = page(live.startClock(live.startState(input), 0));
  let t = 0;
  for (const k of steps) {
    t += 45_000 + (k % 7) * 20_000;
    let s: Any = live.settle(p.state, t);
    const on = live.onCourtIds(s);
    const bench = live.bench(s);
    const act = k % 10;
    if (act === 0 && live.subDue(s)) s = live.makeSub(s, t);
    else if (act === 1 && bench.length) s = live.swapPlayers(s, t, on[k % on.length], bench[k % bench.length]);
    else if (act === 2 && on.length > 3) s = live.takeOut(s, t, on[k % on.length]);
    else if (act === 3 && live.openSpots(s) > 0 && bench.length) s = live.addToCourt(s, t, bench[k % bench.length]);
    else if (act === 4 || act === 7) {
      const placed = p.drawn.filter((x) => x.spot !== null);
      if (placed.length) s = live.moveOnCourt(s, t, p.drawn, placed[k % placed.length].id, ((k % 5) + 1) as Spot);
    } else if (act === 5) s = live.setFlexIds(s, [...on, ...bench].filter((_, i) => (i + k) % 3 === 0).slice(0, 5));
    else if (act === 6 || act === 9) {
      const ids = s.players.filter((x: Any) => !s.outIds.includes(x.id)).map((x: Any) => x.id);
      const plan = live.planRebalance(s, minuteTargets(ids, rot.gameLength(s.settings) * 60), reb.DEFAULT_REBALANCE_RULES);
      out.push(plan.shifts, plan.warnings, [...plan.projectedSec]);
      if (k % 2) s = live.applyRebalance(s, t, plan);
    } else if (live.subDue(s)) s = live.makeSub(s, t);
    p.do(s);
    const after = live.onCourtIds(s);
    // `homes` is in here on purpose: what the game remembers of the coach's spots is the same too.
    out.push(floorPinned(s, p.drawn), floorPinned(s, live.courtSpots(s)), live.nextSubPairs(s), live.flexFive(s), live.pairsForFive(s, [...live.bench(s).slice(0, 2), ...after.slice(0, 3)]), live.upcomingSubs(s).map((x) => [x.shift, x.five, x.pairs]), s.queues, s.homes ?? null);
  }
  return out;
}

const results: Record<string, unknown[]> = {
  fivesSheets: [], fivesGames: [], fivesGamesPlanSpots: [], tradedSheets: [], tradedGames: [], tradedGamesPlanSpots: [],
  starterSheets: [], starterGames: [], starterGamesPlanSpots: [], movedGames: [], movedGamesPlanSpots: [],
};
for (let i = 0; i < 250; i++) {
  const r = roster();
  const steps = Array.from({ length: 30 }, () => Math.floor(rnd() * 1000));
  const untouched = withFives(r, 0);
  results.fivesSheets.push(sheet(untouched));
  results.fivesGames.push(game(untouched, steps));
  results.fivesGamesPlanSpots.push(planSpots.splice(0));
  const traded = withFives(r, 1 + Math.floor(rnd() * 3));
  results.tradedSheets.push(sheet(traded));
  results.tradedGames.push(game(traded, steps));
  results.tradedGamesPlanSpots.push(planSpots.splice(0));
  const starters = withStarterSpots(r);
  if (starters) {
    results.starterSheets.push(sheet(starters));
    results.starterGames.push(game(starters, steps));
    results.starterGamesPlanSpots.push(planSpots.splice(0));
  }
  results.movedGames.push(game(r, steps));
  results.movedGamesPlanSpots.push(planSpots.splice(0));
}
assert.ok(results.starterSheets.length > 200);
// No "Home spots" line, and nobody called "a 3", on a team with no home spots.
assert.ok(!/Home spots|\(a [1-5]\)/.test(text(results)), "a team with no home spots is never told about home spots");

if (process.env.RECORD) {
  for (const [name, value] of Object.entries(results)) console.log(`  ${JSON.stringify(name)}: "${digest(value)}",`);
} else {
  for (const [name, value] of Object.entries(results)) {
    assert.equal(digest(value), RECORDED[name], `${name}: with no home spots, the result differs from main's`);
  }
  console.log("basketball-coach-spots: ok");
}
