// "Blank home spots mean nothing changes."
//
// Made-up rosters with no home spot on anyone (Big ticks, every layout, every
// subs-at-a-time, half of them lopsided so fives with too many of one group
// come up), run through the Bench Sheet, a live game of 40 actions (subs,
// swaps, players taken out and added, closing fives, Rebalance looked at and
// applied) and Rebalance on its own. The results are digested and compared with digests recorded from
// main at 870d383, before home spots existed. If one of these differs, a team
// that never set a home spot would see a different lineup: that's a bug here,
// not a number to update. (To record again on purpose: RECORD=1.)
// One part is recorded apart from main: the ORDER of the spots while a game follows a plan (see floorPinned).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as rot from "../src/lib/basketball-rotation.ts";
import * as reb from "../src/lib/basketball-rebalance.ts";
import * as live from "../src/lib/basketball-live.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const RECORDED: Record<string, string> = {
  sheets: "a13744ef8fcd3a52",
  // Who is on the floor, the queues, next-sub pairs, closing fives, Rebalance's plans, warnings and minutes; and,
  // with no plan, the floor's spots. Recorded on PR 97 at 5999688, where the earlier whole-game fingerprint
  // (088e01bd2e2832b7, from main at 870d383) also passed: the same data, with plan spot order taken out.
  games: "31f196f5e7f8dd53",
  // The order of the spots while following a plan. Before the hand-move change: 61ca029d70991467 (5999688).
  // After: the plan's spots show from the moment a shift's time comes. 30 of 12,211 such floors differ, in 15 of
  // 400 games, each time the same five in another order. The behaviour is tested by name in basketball-plan-edit
  // ("the floor takes the plan's spots").
  gamesPlanSpots: "a457f96cc9006925",
  rebalance: "4acf7242a6d17e54",
};

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
const text = (x: unknown) => JSON.stringify(x, (_k, v) => (v instanceof Map ? [...v] : v));
const digest = (x: unknown) => createHash("sha256").update(text(x)).digest("hex").slice(0, 16);

function roster() {
  const layout = pick(["guards-front", "guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const);
  const keys = rot.GROUP_LAYOUTS[layout].groups.map((g) => g.key);
  const n = 6 + Math.floor(rnd() * 7);
  // Half the rosters are lopsided: far more of one group than its spots, so fives with too many of one group come up.
  const lopsided = rnd() < 0.5;
  const players = Array.from({ length: n }, (_, i) => {
    const role = i < keys.length ? keys[i] : lopsided && rnd() < 0.8 ? keys[0] : pick(keys);
    // Big ticks on about half the front players (and now and then on a guard, where it means nothing).
    return { id: `p${i}`, name: pick(["Ava", "Ben", "Cal", "Dee", "Eli", "Fin"]) + i, role, big: rnd() < (role === "front" ? 0.5 : 0.1), position: null };
  });
  const settings = {
    ...rot.DEFAULT_BASKETBALL_SETTINGS,
    groupLayout: layout,
    halfMinutes: pick([16, 20]),
    shiftMinutes: pick([2, 2.5, 4]),
    subSize: pick([1, 2, 3, 4, 5]),
    flexShifts: pick([0, 1]),
  };
  const order = [...players].sort(() => rnd() - 0.5).map((p) => p.id);
  return { players, settings, order };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function sheet(r: ReturnType<typeof roster>) {
  const built = rot.buildRotation(r as Any);
  const spots = [...rot.spotsByShift(built, rot.withLayoutRoles(r.players as Any, r.settings))].map(([k, m]) => [k, [...m]]);
  return [built.halves, built.minutes, built.warnings, spots];
}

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

function game(r: ReturnType<typeof roster>, steps: number[]) {
  const out: unknown[] = [];
  let s: Any = live.startClock(live.startState(r as Any), 0);
  let t = 0;
  for (const k of steps) {
    t += 45_000 + (k % 7) * 20_000;
    s = live.settle(s, t);
    const on = live.onCourtIds(s);
    const bench = live.bench(s);
    const act = k % 10;
    if (act === 0 && live.subDue(s)) s = live.makeSub(s, t);
    else if (act === 1 && bench.length) s = live.swapPlayers(s, t, on[k % on.length], bench[k % bench.length]);
    else if (act === 2 && on.length > 3) s = live.takeOut(s, t, on[k % on.length]);
    else if (act === 3 && live.openSpots(s) > 0 && bench.length) s = live.addToCourt(s, t, bench[k % bench.length]);
    else if (act === 4) s = live.setFlexIds(s, [...on, ...bench].filter((_, i) => (i + k) % 3 === 0).slice(0, 5));
    else if (act === 5 && bench.length >= 2) s = live.manualSub(s, t, [...on.slice(0, 3), ...bench.slice(0, 2)]);
    else if (act === 6 || act === 9) {
      const ids = s.players.filter((p: Any) => !s.outIds.includes(p.id)).map((p: Any) => p.id);
      const plan = live.planRebalance(s, minuteTargets(ids, rot.gameLength(s.settings) * 60), reb.DEFAULT_REBALANCE_RULES);
      out.push(plan.shifts, plan.warnings, [...plan.projectedSec]);
      if (k % 2) s = live.applyRebalance(s, t, plan);
    } else if (live.subDue(s)) s = live.makeSub(s, t);
    const after = live.onCourtIds(s);
    out.push(floorPinned(s, live.courtSpots(s)), live.nextSubPairs(s), live.flexFive(s), live.pairsForFive(s, [...live.bench(s).slice(0, 2), ...after.slice(0, 3)]), s.queues);
  }
  return out;
}

/** Rebalance on its own, with fives that have too many of one group, Big or not. */
function rebalanceCase() {
  const layout = pick(["guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const);
  const groups = rot.GROUP_LAYOUTS[layout].groups;
  const n = 6 + Math.floor(rnd() * 7);
  const heavy = pick(groups).key;
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const groupOf = new Map(ids.map((id, i) => [id, i < groups.length ? groups[i].key : rnd() < 0.7 ? heavy : pick(groups).key]));
  const on = [...ids].sort(() => rnd() - 0.5).slice(0, 5);
  const shifts = Array.from({ length: 3 + Math.floor(rnd() * 12) }, () => pick([120, 150, 240]));
  const target = Math.round(((shifts.reduce((a, b) => a + b, 0) + 150) * 5) / n);
  const result = reb.rebalance({
    players: ids.map((id) => ({ id, group: groupOf.get(id)!, playedSec: Math.floor(rnd() * 4) * 60, targetSec: target, on: on.includes(id), stintSec: Math.floor(rnd() * 3) * 120 })),
    spotOrder: on,
    currentLeftSec: pick([0, 60, 150]),
    shifts,
    groups,
    rules: reb.DEFAULT_REBALANCE_RULES,
  } as Any);
  return [result.shifts, result.warnings, [...result.projectedSec]];
}

const results: Record<string, unknown[]> = { sheets: [], games: [], gamesPlanSpots: [], rebalance: [] };
for (let i = 0; i < 400; i++) {
  const r = roster();
  results.sheets.push(sheet(r));
  const steps = Array.from({ length: 40 }, () => Math.floor(rnd() * 1000));
  results.games.push(game(r, steps));
  results.gamesPlanSpots.push(planSpots.splice(0));
  results.rebalance.push(rebalanceCase());
}

// The coach's own placements (the two fives, a trade between them, starter
// spots, a move on court) are compared with main the same way in
// basketball-coach-spots.
// The cases really do include what they're here for.
assert.ok(results.sheets.length === 400 && results.rebalance.length === 400);

if (process.env.RECORD) {
  for (const [name, value] of Object.entries(results)) console.log(`  ${JSON.stringify(name)}: "${digest(value)}",`);
} else {
  for (const [name, value] of Object.entries(results)) {
    assert.equal(digest(value), RECORDED[name], `${name}: with no home spots, the result differs from main's`);
  }
  console.log("basketball-no-home-same: ok");
}
