// The floor and the bench as one board (lib/basketball-bench-board.ts): who is
// on at which spot, who comes off next, and for each bench player when they
// next come in, where and for whom. It must say what the game then does.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer, type BasketballSettings } from "../src/lib/basketball-rotation.ts";
import {
  bench, courtSpots, makeSub, moveOnCourt, nextSubPairs, onCourtIds, settle, startClock, startState, subDue, takeOut, upcomingSubs,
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
  assert.deepEqual(board.bench[0], { playerId: "g3", nextInShift: 1, nextInPeriod: 1, nextInClockSec: 17.5 * 60, waitSec: 150, spot: 2, replacesPlayerId: "g1", inNextSub: true, flex: false });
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

console.log("basketball-bench-board: ok");
