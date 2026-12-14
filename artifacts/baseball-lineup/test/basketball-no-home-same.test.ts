// "Blank home spots mean nothing changes."
//
// Made-up rosters with no home spot on anyone (Big ticks, every layout, every
// subs-at-a-time, half of them lopsided so fives with too many of one group
// come up), run through the Bench Sheet, live games of 40 actions (subs,
// swaps, players taken out and added, closing fives; and subs with Rebalance
// looked at and applied) and Rebalance on its own. The results are digested and compared with digests recorded from
// main, before home spots existed. If one of these differs, a team
// that never set a home spot would see a different lineup: that's a bug here,
// not a number to update. (To record again on purpose: RECORD=1.)
//
// Since the court spots fix (the floor saved in the live game) the live games
// are compared on who plays and on the floor the open device draws, not on
// the from-scratch spots main gave a reload, the next-sub line, the Subs page
// and the Rebalance preview: those were the fault, and now follow the floor.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as rot from "../src/lib/basketball-rotation.ts";
import * as reb from "../src/lib/basketball-rebalance.ts";
import * as live from "../src/lib/basketball-live.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const RECORDED: Record<string, string> = {
  sheets: "a13744ef8fcd3a52",
  // Recorded from main (7e32cca) with this file's own game(): see the note on game().
  // 4-on-court fix: a bench <-> court trade with 3 or 4 on court now trades the two (on main it changed nobody). Every game that differs first differs at such a trade. Before: 7b7ad57fa0bede5b.
  gamesWhoPlays: "6be429374296db1d",
  // Same fix. Before: bc6410670c3de8df.
  gamesFloor: "6b204ac498748610",
  rebalanceGamesWhoPlays: "d920d5e75f3a4af2",
  // The order of the spots while following a plan (Functionality's fingerprint, same name and meaning). In
  // these games a plan is only followed after a Rebalance is applied. The court spots fix changes this on
  // purpose: Rebalance starts from the floor as drawn, so applying one moves nobody (named check in
  // basketball-floor). Who is in each five is the same (the fingerprints above, pinned to main).
  // Before, on the hand-move branch d8411f2 with this file's game(): 5d9c91f661d00d33. After:
  gamesPlanSpots: "9291692bb796f6e8",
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

const sorted = (ids: string[]) => [...ids].sort();
/** The line as far as who plays goes. Following a full plan the line's order is the spots, so only who is on and who is off. */
const inLine = (s: Any) => (s.script ? [sorted((s.queues[0] ?? []).slice(0, 5)), sorted((s.queues[0] ?? []).slice(5))] : s.queues);
/** This version saves the floor in the game (LiveState.floor); main at 870d383 didn't. */
const SAVES_FLOOR = "floorNow" in live;

/**
 * The court page on a device left open all game, as it is on main: it keeps
 * the last floor it drew, and when the coach says who goes in for whom they
 * take that spot (pages/basketball-court-display.tsx: previousSpots, takeSpots).
 */
function openDevice(start: Any) {
  let s = start;
  let memory: Map<string, rot.CourtSpot> | null = null;
  const draw = () => {
    const next = live.courtSpots(s, memory);
    memory = new Map(next.filter((x: Any) => x.spot !== null).map((x: Any) => [x.id, x.spot]));
    return next;
  };
  const takeSpots = (pairs: { in: string; out: string }[]) => {
    if (!memory) return;
    for (const p of pairs) {
      const [a, b] = [memory.get(p.in), memory.get(p.out)];
      memory.delete(p.in);
      memory.delete(p.out);
      if (b) memory.set(p.in, b);
      if (a) memory.set(p.out, a);
    }
  };
  let drawn = draw();
  return {
    get state() { return s; },
    get drawn() { return drawn; },
    set(next: Any) { s = next; drawn = draw(); },
    subMade(t: number) {
      if (s.nextFive || live.spotsNow(s)) takeSpots(live.nextSubPairs(s));
      this.set(live.makeSub(s, t));
    },
    swap(t: number, on: string, off: string) {
      const next = live.swapPlayers(s, t, on, off);
      // Only when it changed who's on now (with a sub waiting it changes that sub instead).
      if (live.onCourtIds(next).includes(off) && !live.onCourtIds(next).includes(on)) takeSpots([{ in: off, out: on }]);
      this.set(next);
    },
  };
}

// The floor, split as Functionality split it for the hand-move change (floorPinned), and one step further.
// WHO is on the floor goes into the fingerprints pinned to main. While the game follows a plan (the coach's
// own, or after Rebalance) the ORDER of their spots goes into a fingerprint of its own ("…PlanSpots"): since
// the hand-move change the court display shows a plan's spots for a shift from the moment its time comes.
// With no plan, the spots are no longer pinned here either since the court spots fix: the open device's floor
// is pinned to main where main drew it right (gamesFloor), and the rest is held by basketball-spots-agree.
const planSpots: unknown[] = [];
const floorPinned = (s: Any, spots: { spot: unknown; id: string }[]) => {
  if (s.script) planSpots.push(spots);
  return sorted(spots.map((x) => x.id));
};

/**
 * A live game of 40 coach actions. `acts` says which kinds the coach uses
 * (the rest are planned subs). The coach picks people, not places in a list
 * (by id), so the same people are picked whatever order the game keeps them in.
 *
 * Returns who plays, never where: who is on court after every action, the
 * line, who the next sub brings on and takes off, the closing five, every
 * sub to come and each Rebalance's fives, warnings and projected minutes.
 * And, apart, the floor as the open device drew it after every action.
 *
 * Where each player stands after a reload, the pairs' spots, the Subs page's
 * order and the Rebalance preview's order are not in here: on main those were
 * laid out from scratch and disagreed with the floor. They are held to "the
 * same as the game page and the floor as drawn" by basketball-spots-agree.
 */
function game(r: ReturnType<typeof roster>, steps: number[], acts: readonly number[]) {
  const who: unknown[] = [];
  const floors: unknown[] = [];
  const p = openDevice(live.startClock(live.startState(r as Any), 0));
  let t = 0;
  for (const k of steps) {
    t += 45_000 + (k % 7) * 20_000;
    p.set(live.settle(p.state, t));
    const s: Any = p.state;
    const on = sorted(live.onCourtIds(s));
    const bench = sorted(live.bench(s));
    const act = acts.includes(k % 10) ? k % 10 : 8;
    if (act === 0 && live.subDue(s)) p.subMade(t);
    else if (act === 1 && bench.length) p.swap(t, on[k % on.length], bench[k % bench.length]);
    else if (act === 2 && on.length > 3) p.set(live.takeOut(s, t, on[k % on.length]));
    else if (act === 3 && live.openSpots(s) > 0 && bench.length) p.set(live.addToCourt(s, t, bench[k % bench.length]));
    else if (act === 4) p.set(live.setFlexIds(s, [...on, ...bench].filter((_, i) => (i + k) % 3 === 0).slice(0, 5)));
    else if (act === 6 || act === 9) {
      const ids = s.players.filter((x: Any) => !s.outIds.includes(x.id)).map((x: Any) => x.id);
      const plan = live.planRebalance(s, minuteTargets(ids, rot.gameLength(s.settings) * 60), reb.DEFAULT_REBALANCE_RULES);
      who.push(plan.shifts.map(sorted), plan.warnings, [...plan.projectedSec]);
      if (k % 2) p.set(live.applyRebalance(s, t, plan));
    } else if (live.subDue(s)) p.subMade(t);
    const now: Any = p.state;
    const next = live.nextSub(now);
    who.push(floorPinned(now, live.courtSpots(now)), inLine(now), sorted(next.in), sorted(next.out), sorted(live.flexFive(now)), live.upcomingSubs(now).map((x) => [x.shift, sorted(x.five)]));
    floors.push(p.drawn);
    // With the floor saved in the game, a reload or a second device draws what the open device shows.
    if (SAVES_FLOOR) assert.deepEqual(live.courtSpots(JSON.parse(JSON.stringify(now)), null), p.drawn, "a reload draws the floor the open device shows");
  }
  return { who, floors };
}
/** Planned subs, bench ↔ court swaps, players taken out and added, closing fives. */
const STEADY = [0, 1, 2, 3, 4, 8];
/** Planned subs and Rebalance (looked at, and applied half the time). */
const REBALANCED = [0, 6, 8, 9];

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

const results: Record<string, unknown[]> = { sheets: [], gamesWhoPlays: [], gamesFloor: [], rebalanceGamesWhoPlays: [], gamesPlanSpots: [], rebalance: [] };
for (let i = 0; i < 400; i++) {
  const r = roster();
  results.sheets.push(sheet(r));
  const steps = Array.from({ length: 40 }, () => Math.floor(rnd() * 1000));
  // Who plays, and the floor the open device draws: the same as main, action for action.
  const steady = game(r, steps, STEADY);
  assert.equal(planSpots.length, 0, "no plan is followed in these games");
  results.gamesWhoPlays.push(steady.who);
  results.gamesFloor.push(steady.floors);
  // After a Rebalance main redrew the floor from scratch, so only who plays is compared there.
  results.rebalanceGamesWhoPlays.push(game(r, steps, REBALANCED).who);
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
