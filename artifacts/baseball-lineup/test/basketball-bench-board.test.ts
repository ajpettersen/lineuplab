// The floor and the bench as one board (lib/basketball-bench-board.ts): who is
// on at which spot, who comes off next, and for each bench player when they
// next come in, where and for whom. It must say what the game then does.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer, type BasketballSettings } from "../src/lib/basketball-rotation.ts";
import {
  addToCourt, bench, courtSpots, makeSub, manualSub, moveOnCourt, nextSub, nextSubPairs, onCourtIds, openSpots, putBack, settle, startClock, startState, subDue, takeOut, upcomingSubs,
  type LiveState,
} from "../src/lib/basketball-live.ts";
import { benchBoard, coachPlaced } from "../src/lib/basketball-bench-board.ts";

const guards: BasketballPlayer[] = ["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard", position: null }));
const fronts: BasketballPlayer[] = ["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" }));
const players = [...guards, ...fronts];
const game = (settings: Partial<BasketballSettings>, roster = players) =>
  startState({ players: roster, settings: { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, ...settings }, order: roster.map((p) => p.id) });
const sorted = (ids: string[]) => [...ids].sort();

// Before the game: the floor is the starting five, "next" is the first sub. Two at a time.
{
  const s = game({ subSize: 2 });
  const board = benchBoard(s);
  assert.deepEqual(board.floor.map((x) => [x.playerId, x.spot, x.outInNextSub]), [["g1", 1, true], ["g2", 2, false], ["f1", 3, true], ["f2", 4, false], ["f3", 5, false]]);
  assert.deepEqual(board.bench[0], { playerId: "g3", nextInShift: 1, nextInPeriod: 1, nextInClockSec: 17.5 * 60, waitSec: 150, spot: 1, replacesPlayerId: "g1", inNextSub: true, flex: false });
  assert.deepEqual(board.bench.map((x) => [x.playerId, x.nextInShift, x.inNextSub]), [["g3", 1, true], ["f4", 1, true], ["g4", 2, false], ["f5", 2, false], ["f6", 3, false]]);
  // Before tip-off and one second in say the same thing.
  const live = settle(startClock(s, 0), 1_000);
  assert.deepEqual(benchBoard(live).bench.map((x) => [x.playerId, x.nextInShift, x.spot, x.replacesPlayerId]), board.bench.map((x) => [x.playerId, x.nextInShift, x.spot, x.replacesPlayerId]));
  assert.equal(benchBoard(live).bench[0].waitSec, 149);
}

// At every number of subs at a time, through the whole first half: the board says what the game then does.
for (const subSize of [1, 2, 3, 4, 5]) {
  for (const roster of [players, players.slice(0, 9), [...players, { id: "f7", name: "f7", role: "front" }, { id: "g5", name: "g5", role: "guard", position: null }]]) {
    let s: LiveState = startClock(game({ subSize }, roster), 0);
    const first = benchBoard(game({ subSize }, roster));
    for (let n = 0, t = 0; n < 7; n++) {
      const board = benchBoard(s);
      const label = `${subSize} at a time, ${roster.length} players, sub ${n + 1}`;
      // The floor is the court, in spot order.
      assert.deepEqual(board.floor.map((x) => ({ spot: x.spot, id: x.playerId })), courtSpots(s), label);
      // The bench is everyone else in the game, once each.
      assert.deepEqual(sorted(board.bench.map((x) => x.playerId)), sorted(bench(s)), label);
      // Next in first.
      const shifts = board.bench.map((x) => x.nextInShift ?? Infinity);
      assert.deepEqual(shifts, [...shifts].sort((a, b) => a - b), label);
      // The marks are the next-sub line's own pairs.
      const pairs = upcomingSubs(s)[0]?.pairs ?? [];
      assert.deepEqual(pairs, nextSubPairs(s), label);
      assert.deepEqual(sorted(board.bench.filter((x) => x.inNextSub).map((x) => x.playerId)), sorted(pairs.map((p) => p.in)), label);
      assert.deepEqual(sorted(board.floor.filter((x) => x.outInNextSub).map((x) => x.playerId)), sorted(pairs.map((p) => p.out)), label);
      for (const x of board.bench.filter((y) => y.inNextSub)) assert.equal(x.replacesPlayerId, pairs.find((p) => p.in === x.playerId)!.out, label);
      if (n === 0) assert.deepEqual(first, { ...board, bench: board.bench }, `${label}: same as before tip-off`);
      // Run to the next sub time and make it: they come in where the board said.
      const wait = board.bench.find((x) => x.inNextSub)?.waitSec;
      if (wait == null) break;
      t += wait * 1000;
      s = settle(s, t);
      assert.ok(subDue(s), `${label}: due when the board said`);
      const due = benchBoard(s);
      assert.deepEqual(due.bench.filter((x) => x.inNextSub).map((x) => [x.playerId, x.spot, x.replacesPlayerId, x.waitSec]), board.bench.filter((x) => x.inNextSub).map((x) => [x.playerId, x.spot, x.replacesPlayerId, 0]), label);
      assert.equal(due.bench.find((x) => x.inNextSub)!.nextInClockSec, s.clockSec, "a waiting sub: the clock now");
      s = makeSub(s, t);
      const now = Object.fromEntries(courtSpots(s).map((x) => [x.id, x.spot]));
      for (const x of board.bench.filter((y) => y.inNextSub)) assert.equal(now[x.playerId], x.spot, `${label}: ${x.playerId} came in at the ${x.spot}`);
      for (const x of board.floor.filter((y) => y.outInNextSub)) assert.equal(now[x.playerId], undefined, `${label}: ${x.playerId} came off`);
    }
  }
}

// Ties go to whoever has sat longest; a player taken out isn't on the board; nobody is listed twice.
{
  let s = startClock(game({ subSize: 5 }), 0);
  s = settle(s, 150_000);
  s = makeSub(s, 150_000); // the second five is on; the starters now sit
  s = settle(s, 200_000);
  const board = benchBoard(s);
  assert.deepEqual(sorted(board.bench.map((x) => x.playerId)), ["f1", "f2", "f3", "g1", "g2"]);
  assert.ok(board.bench.every((x) => x.inNextSub && x.nextInShift === 2 && x.waitSec === 100));
  const out = takeOut(s, 200_000, "f1");
  assert.ok(!benchBoard(out).bench.some((x) => x.playerId === "f1"));
  assert.ok(!benchBoard(out).floor.some((x) => x.playerId === "f1"));
}

// After the game: everyone on the bench has no next time.
{
  const s: LiveState = { ...startClock(game({ subSize: 2 }), 0), phase: "final", runningSince: null };
  const board = benchBoard(s);
  assert.ok(board.bench.length > 0);
  assert.ok(board.bench.every((x) => x.nextInShift === null && x.nextInClockSec === null && x.waitSec === null && x.spot === null && x.replacesPlayerId === null && !x.inNextSub));
  assert.ok(board.floor.every((x) => !x.outInNextSub));
}

// "Your move": a spot the coach gave a player on court. The player traded with is marked too (the coach placed both).
{
  let s = settle(startClock(game({ subSize: 2 }), 0), 30_000);
  assert.ok(benchBoard(s).floor.every((x) => !x.coachPlaced));
  s = moveOnCourt(s, 30_000, courtSpots(s), "f1", 5);
  const floor = benchBoard(s).floor;
  assert.deepEqual(floor.filter((x) => x.coachPlaced).map((x) => [x.playerId, x.spot]), [["f3", 3], ["f1", 5]]);
  assert.equal(coachPlaced(s, "f1"), true);
  assert.equal(coachPlaced(s, "g1"), false);
  // A spot the saved lineup already had (the coach's own fives) isn't a move; a different one is.
  assert.equal(coachPlaced(s, "f1", { f1: 5 }), false);
  assert.equal(coachPlaced(s, "f1", { f1: 3 }), true);
  assert.deepEqual(benchBoard(s, { f1: 5, f3: 5 }).floor.filter((x) => x.coachPlaced).map((x) => x.playerId), ["f3"]);
  assert.deepEqual(onCourtIds(s).length, 5);
}

// ── The three faults Auditor 3 found in the first version ──────────────────
const five10: BasketballPlayer[] = ["Avery 4", "Avery 12", "Casey", "Drew", "Jordan", "Jordan 7", "Morgan", "Riley", "Quinn", "Blake"].map((id) => ({ id, name: id, role: "all" }));
const oneGroup = (settings: Partial<BasketballSettings> = {}) =>
  startState({ players: five10, settings: { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, groupLayout: "five-out", subSize: 2, ...settings } as BasketballSettings, order: five10.map((p) => p.id) });
const drawn = (s: LiveState) => courtSpots(s).map((x) => `${x.spot} ${x.id}`).join(", ");
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));

// 1. Spots are the live court page's: whoever stays on keeps their spot, so a player coming in takes the spot
//    of the player going out. (The first version numbered them by their place in a re-sorted five.)
{
  let s = settle(startClock(oneGroup(), 0), 1_000);
  const start = courtSpots(s);
  const before = benchBoard(s);
  const pairs = nextSubPairs(s);
  assert.equal(pairs.length, 2);
  const spotOf = (id: string) => start.find((x) => x.id === id)!.spot;
  // Each comes in at the spot of the player they come in for (two different spots, not "4 and 5").
  const bySpot = (rows: (string | number | null)[][]) => rows.sort((x, y) => Number(x[1]) - Number(y[1]));
  assert.deepEqual(bySpot(before.bench.filter((x) => x.inNextSub).map((x) => [x.playerId, x.spot, x.replacesPlayerId])), bySpot(pairs.map((p) => [p.in, spotOf(p.out), p.out])));
  assert.equal(new Set(before.bench.filter((x) => x.inNextSub).map((x) => x.spot)).size, 2);
  s = makeSub(settle(s, 150_000), 150_000);
  // Nobody who stayed on moved; the two who came on stand where the two who left stood.
  assert.deepEqual(courtSpots(s).map((x) => x.id), start.map((x) => pairs.find((p) => p.out === x.id)?.in ?? x.id));
  assert.deepEqual(benchBoard(s).floor.map((x) => `${x.spot} ${x.playerId}`).join(", "), drawn(s), "the board's floor is the page's floor");
  assert.deepEqual(benchBoard(reload(s)), benchBoard(s), "and the same after a reload or on a second device");
}

// 2. After a sub made early, somebody is still marked next: whoever the next-sub line names.
{
  let s = settle(startClock(oneGroup(), 0), 1_000);
  s = settle(makeSub(s, 1_000), 2_000); // "Sub now", long before it was due
  assert.equal(upcomingSubs(s)[0].pairs.length, 0, "the shift just made early is listed with no changes");
  const line = nextSubPairs(s);
  assert.equal(line.length, 2);
  const board = benchBoard(s);
  assert.deepEqual(sorted(board.bench.filter((x) => x.inNextSub).map((x) => x.playerId)), sorted(line.map((p) => p.in)));
  assert.deepEqual(sorted(board.floor.filter((x) => x.outInNextSub).map((x) => x.playerId)), sorted(line.map((p) => p.out)));
  for (const x of board.bench.filter((y) => y.inNextSub)) {
    assert.equal(x.replacesPlayerId, line.find((p) => p.in === x.playerId)!.out);
    assert.equal(x.waitSec, 298, "the sub after next: 5:00 on the clock, less the 2 seconds played");
  }
  assert.ok(board.bench[0].inNextSub && board.bench[1].inNextSub && !board.bench[2].inNextSub, "next in first");
}

// 3. Fewer than five on court: the spots keep their gap, and the board says the spot the page then shows.
{
  const six = [...guards.slice(0, 2), ...fronts.slice(0, 4)];
  let s = settle(startClock(game({ subSize: 1 }, six), 0), 100_000);
  s = takeOut(s, 100_000, "g1");
  assert.equal(drawn(s), "2 g2, 3 f1, 4 f2, 5 f3", "one guard taken out: the 1 is open");
  const board = benchBoard(s);
  assert.deepEqual(board.floor.map((x) => x.spot), [2, 3, 4, 5]);
  const next = board.bench.find((x) => x.inNextSub)!;
  assert.deepEqual([next.playerId, next.replacesPlayerId, next.spot], ["f4", "f1", 3], "f4 comes in for f1, at the 3");
  s = makeSub(settle(s, 150_000), 150_000);
  assert.equal(courtSpots(s).find((x) => x.id === "f4")!.spot, 3, "and that is where the game puts them");
}

// ── The board against the game, through whole halves ──────────────────────
// Whatever the coach does (subs on time, early subs, players taken out and put back or added, a manual sub,
// a move on court), at every look: the floor is the page's floor, the marks are the next-sub line's, a reload
// says the same, and when the next sub is made each player comes in at the spot the board gave.
{
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const homes = (roster: BasketballPlayer[]) => roster.map((p, i) => (i % 3 === 0 ? { ...p, position: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5 } : p));
  let looks = 0, cameIn = 0, short = 0, early = 0, later = 0;
  for (let g = 0; g < 240; g++) {
    const subSize = 1 + (g % 5);
    const base = g % 3 === 0 ? five10 : g % 3 === 1 ? players : players.slice(0, 7 + (g % 4));
    const roster = g % 4 === 3 ? homes(base) : base;
    const layout = base === five10 ? { groupLayout: "five-out" } : {};
    let s: LiveState = startClock(startState({ players: roster, settings: { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, subSize, ...layout } as BasketballSettings, order: roster.map((p) => p.id) }), 0);
    let t = 0;
    for (let n = 0; n < 14 && s.phase === "live"; n++) {
      const label = `game ${g} (${subSize} at a time, ${roster.length} players), look ${n + 1}`;
      t += 20_000 + Math.floor(rnd() * 150_000);
      s = settle(s, t);
      if (s.phase !== "live") break;
      const act = Math.floor(rnd() * 10);
      const on = onCourtIds(s);
      const sitting = bench(s);
      if ((act === 0 || act === 6) && on.length > 3) s = takeOut(s, t, on[Math.floor(rnd() * on.length)]);
      else if (act === 1 && n % 3 === 0 && s.outIds.length) s = putBack(s, t, roster.find((p) => p.id === s.outIds[0])!);
      else if (act === 2 && n % 2 === 0 && openSpots(s) > 0 && sitting.length) s = addToCourt(s, t, sitting[0]);
      else if (act === 3 && sitting.length && on.length === 5) s = manualSub(s, t, [...on.slice(1), sitting[Math.floor(rnd() * sitting.length)]]);
      else if (act === 4 && on.length === 5) s = moveOnCourt(s, t, courtSpots(s), on[0], ((n % 5) + 1) as 1 | 2 | 3 | 4 | 5);
      else if (act === 5 && !subDue(s)) { s = makeSub(s, t); early++; }
      const board = benchBoard(s);
      looks++;
      if (board.floor.length < 5) short++;
      assert.deepEqual(board.floor.map((x) => ({ spot: x.spot, id: x.playerId })), courtSpots(s), `${label}: the floor`);
      assert.deepEqual(sorted(board.bench.map((x) => x.playerId)), sorted(bench(s)), `${label}: the bench`);
      assert.deepEqual(benchBoard(reload(s)), board, `${label}: the same after a reload`);
      const line = nextSub(s);
      const pairs = nextSubPairs(s);
      assert.deepEqual(sorted(board.bench.filter((x) => x.inNextSub).map((x) => x.playerId)), sorted(line.in.filter((id) => bench(s).includes(id))), `${label}: who is marked next`);
      assert.deepEqual(sorted(board.floor.filter((x) => x.outInNextSub).map((x) => x.playerId)), sorted(line.out), `${label}: who is marked coming off`);
      for (const x of board.bench.filter((y) => y.inNextSub)) assert.equal(x.replacesPlayerId, pairs.find((p) => p.in === x.playerId)?.out ?? null, `${label}: for whom`);
      const marks = board.bench.map((x) => x.inNextSub);
      assert.ok(!marks.slice(marks.indexOf(false) < 0 ? marks.length : marks.indexOf(false)).includes(true), `${label}: next in first`);
      // Make the next sub when it's due (or now, if it is waiting): they come in where the board said.
      const coming = board.bench.filter((x) => x.inNextSub && !x.flex);
      if (!coming.length || coming[0].waitSec == null) continue;
      t += Math.ceil(coming[0].waitSec) * 1000;
      const due = settle(s, t);
      if (due.phase !== "live" || !subDue(due)) continue;
      const again = benchBoard(due).bench.filter((x) => x.inNextSub);
      assert.deepEqual(again.map((x) => [x.playerId, x.spot, x.replacesPlayerId]), coming.map((x) => [x.playerId, x.spot, x.replacesPlayerId]), `${label}: the same answer when the sub is due`);
      // Those after the next one: where the Subs page's own row for that sub puts them.
      for (const x of board.bench.filter((y) => !y.inNextSub && y.nextInShift !== null && !y.flex)) {
        const row = upcomingSubs(s).find((r) => r.shift === x.nextInShift && r.five.includes(x.playerId))!;
        assert.equal(row.spots.find((y) => y.id === x.playerId)!.spot, x.spot, `${label}: ${x.playerId} later`);
        assert.deepEqual(row.spots.map((y) => y.id), row.five, `${label}: the row's spots are its five, in spot order`);
        later++;
      }
      s = makeSub(due, t);
      const now = Object.fromEntries(courtSpots(s).map((x) => [x.id, x.spot]));
      for (const x of coming) { assert.equal(now[x.playerId], x.spot, `${label}: ${x.playerId} came in at the ${x.spot} (${drawn(s)})`); cameIn++; }
      for (const x of board.floor.filter((y) => y.outInNextSub)) assert.equal(now[x.playerId], undefined, `${label}: ${x.playerId} came off`);
    }
  }
  assert.ok(looks > 1500 && cameIn > 1500 && short > 80 && early > 100 && later > 1500, `enough of each: ${looks} looks, ${cameIn} came in, ${short} short-handed, ${early} early subs, ${later} later`);
  console.log(`basketball-bench-board: ${looks} looks, ${cameIn} players came in where the board said, ${short} looks short-handed, ${early} early subs, ${later} later spots`);
}

console.log("basketball-bench-board: ok");
