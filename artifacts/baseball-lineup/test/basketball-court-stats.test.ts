// The court display's Stats tab (coaches only): per-player MPG, +/- and PPG, then best fives.
import assert from "node:assert/strict";
import { bestFives, minutesText, signed, statRows, withThisGame } from "../src/lib/basketball-court-stats.ts";
import type { FiveLine, GameLog, PlayerPlusMinus } from "../src/lib/basketball-lineups.ts";

const p = (id: string, x: Partial<PlayerPlusMinus>): PlayerPlusMinus => ({ id, plusMinus: 0, pointsFor: 0, pointsAgainst: 0, seconds: 0, games: 0, points: 0, pointsGames: 0, ...x });

// Rows: per game, nobody who never played or scored, most minutes first.
{
  const rows = statRows([
    p("A", { seconds: 1200, games: 2, plusMinus: 4, points: 10, pointsGames: 2 }),
    p("B", { seconds: 1500, games: 1, plusMinus: -3, points: 0, pointsGames: 1 }),
    p("C", { seconds: 0, games: 0 }),
    p("D", { seconds: 300, games: 1, plusMinus: 6 }),
  ]);
  assert.deepEqual(rows.map((r) => r.id), ["B", "A", "D"], "most minutes per game first; C never played");
  const a = rows.find((r) => r.id === "A")!;
  assert.equal(a.perGameSec, 600);
  assert.equal(a.ppg, 5);
  assert.equal(rows.find((r) => r.id === "D")!.ppg, null, "points never kept for them: no PPG, not 0");
  assert.equal(rows.find((r) => r.id === "B")!.ppg, 0, "kept and scored none: 0");
  assert.deepEqual(statRows([p("A", { seconds: 1200, games: 2, plusMinus: 4 }), p("D", { seconds: 300, games: 1, plusMinus: 6 })], "plusMinus").map((r) => r.id), ["D", "A"]);
  assert.deepEqual(
    statRows([p("A", { seconds: 60, games: 1, points: 2, pointsGames: 1 }), p("B", { seconds: 600, games: 1 }), p("C", { seconds: 60, games: 1, points: 8, pointsGames: 1 })], "ppg").map((r) => r.id),
    ["C", "A", "B"],
    "by PPG, no PPG last",
  );
}

// Best fives: +/- first, then time together; short stints left out.
{
  const f = (key: string, plusMinus: number, seconds: number): FiveLine => ({ key, ids: key.split(","), seconds, pointsFor: 0, pointsAgainst: 0, plusMinus, games: 1 });
  const out = bestFives([f("a", 2, 600), f("b", 5, 120), f("c", 9, 30), f("d", 2, 900)]);
  assert.deepEqual(out.map((x) => x.key), ["b", "d", "a"], "c played under a minute together");
  assert.deepEqual(bestFives([f("c", 9, 30)], 0).map((x) => x.key), ["c"]);
}

// This game's log replaces its saved copy; the others stay.
{
  const g = (gameId: number, gameSec: number): GameLog => ({ gameId, gameSec, events: [] });
  assert.deepEqual(withThisGame([g(1, 10), g(2, 20)], g(2, 99)).map((x) => [x.gameId, x.gameSec]), [[1, 10], [2, 99]]);
  assert.deepEqual(withThisGame([g(1, 10)], null).map((x) => x.gameId), [1]);
  assert.deepEqual(withThisGame([], g(3, 5)).map((x) => x.gameId), [3]);
}

assert.equal(signed(3), "+3");
assert.equal(signed(-2), "−2");
assert.equal(signed(0), "0");
assert.equal(minutesText(720), "12:00");
assert.equal(minutesText(750), "12:30");
assert.equal(minutesText(12), "0:12", "a short stint isn't 0.2");
assert.equal(minutesText(599.6), "10:00");
assert.equal(minutesText(-3), "0:00");

console.log("basketball-court-stats: ok");
