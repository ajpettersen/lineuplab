// Points by player: credited after the basket counts, and never changing anything else.
import assert from "node:assert/strict";
import { describeChange } from "../src/lib/basketball-live-sync.ts";
import { addPoints, baskets, makeSub, nudgeClock, playerPoints, setScorer, startClock, startState, stopClock, undoLast, type LiveState } from "../src/lib/basketball-live.ts";
import { lineupStats, type GameLog } from "../src/lib/basketball-lineups.ts";
import type { BasketballPlayer } from "../src/lib/basketball-rotation.ts";

const players: BasketballPlayer[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? "front" : "guard" }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 2, groupLayout: "guards-front" as const };
const start = stopClock(startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0), 0);
const last = (s: LiveState) => baskets(s).filter((b) => b.team === "us").at(-1)!;

// A basket counts at once with nobody credited; then the scorer is set, changed, taken back.
let s = addPoints(start, "us", 2, 0);
assert.deepEqual([s.score, playerPoints(s)], [{ us: 2, them: 0 }, {}]);
s = setScorer(s, last(s).id, "1");
assert.deepEqual(playerPoints(s), { "1": 2 });
assert.deepEqual(playerPoints(setScorer(s, last(s).id, "2")), { "2": 2 });
assert.deepEqual(setScorer(s, last(s).id, null), addPoints(start, "us", 2, 0));
assert.equal(setScorer(s, last(s).id, "1"), s);

// Minus comes off the newest basket still standing, whoever's it is.
const three = addPoints(s, "us", 3, 0);
assert.deepEqual(playerPoints(addPoints(three, "us", -1, 0)), { "1": 2 }, "an uncredited tap costs nobody");
const luke = setScorer(three, last(three).id, "2");
assert.deepEqual(playerPoints(addPoints(luke, "us", -1, 0)), { "1": 2, "2": 2 }, "a 3 that was a 2");
const gone = [1, 1, 1].reduce((x) => addPoints(x, "us", -1, 0), luke);
assert.deepEqual([gone.score!.us, playerPoints(gone), baskets(gone).length], [2, { "1": 2 }, 1]);
assert.equal(setScorer(gone, last(luke).id, "3"), gone, "a basket taken back can't be credited");
assert.deepEqual(playerPoints(addPoints(addPoints(gone, "us", 2, 0), "us", -2, 0)), { "1": 2 });
// Crediting a basket that was corrected gives the corrected points.
const late = addPoints(three, "us", -1, 0);
assert.deepEqual(playerPoints(setScorer(late, last(late).id, "4")), { "1": 2, "4": 2 });
// Theirs is never credited, nor to someone who isn't in the game, nor a basket that isn't there.
const theirs = addPoints(s, "them", 2, 0);
assert.equal(setScorer(theirs, 1, "1"), theirs);
assert.equal(setScorer(s, 0, "99"), s);
assert.equal(setScorer(s, 5, "1"), s);

// Everything else comes out the same with or without it: same game, crediting or not.
const play = (credit: boolean) => {
  let x = start;
  for (let i = 0; i < 12; i++) {
    x = addPoints(nudgeClock(x, 0, -60), i % 3 ? "us" : "them", 1 + (i % 3), 0);
    if (credit && i % 3) x = setScorer(x, last(x).id, String(1 + (i % 5)));
    if (i % 4 === 3) x = makeSub(x, 0);
    if (i === 8) x = undoLast(addPoints(x, "us", -1, 0), 0);
  }
  return x;
};
const without = (x: LiveState) => ({ ...x, scoreLog: x.scoreLog!.map(({ by: _, ...e }) => e) });
const credited = play(true);
assert.ok(Object.keys(playerPoints(credited)).length > 2);
assert.deepEqual(without(credited), play(false));
const plusMinus = (x: LiveState) => lineupStats([{ gameId: 1, date: "2026-01-01", opponent: "X", gameSec: 720, events: [...(x.lineupLog ?? []).map((l) => ({ kind: "lineup" as const, ...l })), ...x.scoreLog!] } as GameLog]);
assert.ok(plusMinus(credited).players.length > 5);
// Who scored never changes plus/minus, minutes, games or the fives (points and pointsGames do change, by design).
const onFloor = (x: LiveState) => {
  const { fives, players } = plusMinus(x);
  return { fives, players: players.map(({ id, plusMinus, pointsFor, pointsAgainst, seconds, games }) => ({ id, plusMinus, pointsFor, pointsAgainst, seconds, games })).sort((a, b) => a.id.localeCompare(b.id)) };
};
assert.deepEqual(onFloor(credited), onFloor(play(false)));
// Survives a reload, and the points add up to the credited baskets.
assert.deepEqual(playerPoints(JSON.parse(JSON.stringify(credited))), playerPoints(credited));
// Older games have no log, or no scorers in it.
assert.deepEqual([playerPoints(start), baskets(start)], [{}, []]);

// What the other coaches' devices say.
const name = (id: string) => `P${id}`;
assert.equal(describeChange(addPoints(start, "us", 2, 0), s, name), "2 for P1");
assert.equal(describeChange(start, addPoints(start, "us", 2, 0), name), "+2 us");
console.log("basketball-points: all checks passed");
