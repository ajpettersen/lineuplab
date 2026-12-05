import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import { lineupStats, type GameLog } from "../src/lib/basketball-lineups.ts";
import { addPoints, makeSub, onCourtIds, settle, startClock, startState, trackStints } from "../src/lib/basketball-live.ts";

const A = ["a", "b", "c", "d", "e"];
const B = ["a", "b", "c", "d", "f"];

// Minutes together, points for/against and +/- per five and per player.
{
  const game: GameLog = {
    gameId: 1,
    gameSec: 600,
    events: [
      { kind: "lineup", at: 0, on: A },
      { team: "us", pts: 2, at: 30, on: A },
      { team: "them", pts: 3, at: 100, on: A },
      { kind: "lineup", at: 240, on: B },
      { team: "us", pts: 2, at: 300, on: B },
      { team: "us", pts: -2, at: 301, on: B }, // a correction
      { team: "us", pts: 3, at: 500, on: B },
    ],
  };
  const { fives, players } = lineupStats([game, { ...game, gameId: 2 }]);
  const a = fives.find((f) => f.key === "a,b,c,d,e")!;
  const b = fives.find((f) => f.key === "a,b,c,d,f")!;
  assert.deepEqual([a.seconds, a.pointsFor, a.pointsAgainst, a.plusMinus, a.games], [480, 4, 6, -2, 2]);
  assert.deepEqual([b.seconds, b.pointsFor, b.pointsAgainst, b.plusMinus], [720, 6, 0, 6]);
  const pm = new Map(players.map((p) => [p.id, p.plusMinus]));
  assert.equal(pm.get("a"), 4, "on for everything: 10 for, 6 against");
  assert.equal(pm.get("e"), -2);
  assert.equal(pm.get("f"), 6);
  const by = new Map(players.map((p) => [p.id, p]));
  assert.deepEqual([by.get("a")!.seconds, by.get("a")!.games], [1200, 2], "on court all of both games");
  assert.deepEqual([by.get("e")!.seconds, by.get("e")!.games], [480, 2]);
  assert.deepEqual([by.get("f")!.seconds, by.get("f")!.games], [720, 2]);
  assert.equal(by.get("a")!.points, 0, "nobody credited");
  assert.equal(by.get("a")!.pointsGames, 0, "points weren't kept in either game");
}

// Points scored come from who was credited, with the minus button and Undo taken off.
{
  const game: GameLog = {
    gameId: 7,
    gameSec: 300,
    events: [
      { kind: "lineup", at: 0, on: A },
      { team: "us", pts: 2, at: 10, on: A, by: "a" },
      { team: "us", pts: 3, at: 20, on: A, by: "b" },
      { team: "us", pts: -1, at: 21, on: A }, // b's 3 was a 2
      { team: "us", pts: 0, at: 30, on: A, by: "c" }, // taken back with Undo
      { team: "them", pts: 2, at: 40, on: A },
      { team: "us", pts: 1, at: 50, on: A }, // nobody credited
      { kind: "lineup", at: 100, on: B },
      { team: "us", pts: 2, at: 150, on: B, by: "f" },
    ],
  };
  const { players } = lineupStats([game]);
  const by = new Map(players.map((p) => [p.id, p]));
  assert.deepEqual(["a", "b", "c", "f"].map((id) => by.get(id)!.points), [2, 2, 0, 2]);
  assert.deepEqual([by.get("e")!.seconds, by.get("e")!.games, by.get("e")!.plusMinus], [100, 1, 3], "e: 2+3-1+1 = 5 for, 2 against");
  assert.deepEqual([by.get("f")!.seconds, by.get("f")!.plusMinus], [200, 2]);
  assert.equal(by.get("a")!.plusMinus, 5, "3 with the first five, 2 with the second");
  assert.equal(players.filter((p) => p.games !== 1).length, 0);
  // One game picked: another game's players don't show up.
  assert.equal(lineupStats([]).players.length, 0);
  // Points per game only counts games where points were kept, and only for who played.
  const uncredited: GameLog = { gameId: 8, gameSec: 300, events: [{ kind: "lineup", at: 0, on: A }, { team: "us", pts: 2, at: 10, on: A }] };
  const undone: GameLog = { gameId: 9, gameSec: 300, events: [{ kind: "lineup", at: 0, on: A }, { team: "us", pts: 0, at: 10, on: A, by: "a" }] };
  const three = new Map(lineupStats([game, uncredited, undone]).players.map((p) => [p.id, p]));
  assert.deepEqual([three.get("a")!.points, three.get("a")!.games, three.get("a")!.pointsGames], [2, 3, 1], "a basket taken back with Undo doesn't make points kept");
  assert.deepEqual([three.get("f")!.games, three.get("f")!.pointsGames], [1, 1]);
  assert.equal(three.get("c")!.pointsGames, 1, "played in the kept game with no points of their own: still a game");
}

// The live engine logs the five as it changes, and points with who was on.
{
  const guards: BasketballPlayer[] = ["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard", position: null }));
  const fronts: BasketballPlayer[] = ["f1", "f2", "f3", "f4", "f5"].map((id) => ({ id, name: id, role: "front" }));
  const input = { players: [...guards, ...fronts], settings: DEFAULT_BASKETBALL_SETTINGS, order: [...guards, ...fronts].map((p) => p.id) };
  let s = trackStints(startClock(startState(input), 0));
  assert.equal(s.lineupLog!.length, 1, "starting five logged at tip-off");
  s = addPoints(s, "us", 2, 60_000);
  s = trackStints(makeSub(settle(s, 150_000), 150_000));
  assert.equal(s.lineupLog!.length, 2);
  assert.equal(s.lineupLog![1].at, 150);
  s = addPoints(s, "them", 3, 200_000);
  const log: GameLog = {
    gameId: 1,
    gameSec: 200,
    events: [...s.lineupLog!.map((l) => ({ kind: "lineup" as const, ...l })), ...s.scoreLog!],
  };
  const { fives } = lineupStats([log]);
  assert.equal(fives.length, 2);
  assert.equal(fives.find((f) => f.key === [...onCourtIds(s)].sort().join(","))!.pointsAgainst, 3);
}

console.log("basketball-lineups: all checks passed");
