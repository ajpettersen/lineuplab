// Fairness targets, upper/lower half, and the notices built from them.
import assert from "node:assert/strict";
import { liveAlerts, planAlerts, seasonAlerts } from "../src/lib/basketball-alerts.ts";
import { bestFive, halvesSplit, noUpperOn } from "../src/lib/basketball-best-five.ts";
import { afterGame, DEFAULT_FAIRNESS, fairnessLines, gameFairness, minutesFairness, startsFairness, type FairnessLine } from "../src/lib/basketball-fairness.ts";
import { makeSub, nudgeClock, projectMinutes, setFlexIds, settle, startClock, startState, takeOut, type LiveState } from "../src/lib/basketball-live.ts";
import { buildRotation, type BasketballPlayer, type RotationInput } from "../src/lib/basketball-rotation.ts";

const rule = DEFAULT_FAIRNESS;
const GAME = 2400;
const line = (id: string, min: number, games: number, starts = 0): FairnessLine => ({ id, seconds: min * 60, availableSec: games * GAME, availableGames: games, starts });

// 60/40: the least-played gets at least two thirds of the most-played.
{
  const ok = minutesFairness([line("a", 48, 2), line("b", 34, 2)], rule)!;
  assert.deepEqual(ok.split, [59, 41]);
  assert.deepEqual(ok.short, []);
  const bad = minutesFairness([line("a", 60, 2), line("b", 30, 2)], rule)!;
  assert.deepEqual(bad.split, [67, 33]);
  assert.deepEqual(bad.short, [{ id: "b", by: 300 }]); // 40 min needed, 30 played, over 2 games
  // Looser target, or not watched.
  assert.deepEqual(minutesFairness([line("a", 60, 2), line("b", 30, 2)], { ...rule, minutes: 70 })!.short, []);
  assert.equal(minutesFairness([line("a", 60, 2)], { ...rule, minutes: null }), null);
  // Missed games don't count against anyone, and one big game doesn't set the bar.
  assert.deepEqual(minutesFairness([line("a", 100, 4), line("b", 25, 1), line("c", 40, 1)], rule)!.short, []);
  // Nothing played yet.
  assert.equal(minutesFairness([line("a", 0, 0), line("b", 0, 0)], rule)!.split, null);
}
// Starts only count whole ones.
assert.deepEqual(startsFairness([line("a", 0, 3, 2), line("b", 0, 3, 1)], rule)!.short, []);
assert.deepEqual(startsFairness([line("a", 0, 3, 3), line("b", 0, 3, 0)], rule)!.short, [{ id: "b", by: 2 }]);
assert.equal(seasonAlerts([line("a", 60, 3, 3), line("b", 60, 3, 0)], rule, (x) => x)[0].kind, "season-starts");

// Season lines leave out this game and games they missed.
{
  const games = [{ gameId: 1, gameSec: GAME }, { gameId: 2, gameSec: GAME }, { gameId: 3, gameSec: GAME }];
  const perGame = [{ gameId: 1, seconds: 600, started: true, available: true }, { gameId: 2, seconds: 0, started: false, available: false }, { gameId: 3, seconds: 900, started: true, available: true }];
  const [l] = fairnessLines([{ playerId: 7, perGame }], games, 3);
  assert.deepEqual(l, { id: "7", seconds: 600, availableSec: GAME, availableGames: 1, starts: 1 });
  const after = afterGame([l], { 7: 1200, 8: 300 }, ["7", "8"], ["8"], GAME);
  assert.deepEqual(after[0], { id: "7", seconds: 1800, availableSec: 2 * GAME, availableGames: 2, starts: 1 });
  assert.deepEqual(after[1], { id: "8", seconds: 300, availableSec: GAME, availableGames: 1, starts: 1 });
}

const players: BasketballPlayer[] = "abcdefghij".split("").map((id, i) => ({ id, name: id.toUpperCase(), role: i % 2 ? "front" : "guard", big: i % 4 === 3 }));
const input: RotationInput = {
  players,
  settings: { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 1, flexMinutes: 2, subSize: 5, groupLayout: "guards-front" },
  order: players.map((p) => p.id),
};
const ids = players.map((p) => p.id);
const best = (over: Partial<Parameters<typeof bestFive>[0]>) => bestFive({ ids, players, settings: input.settings, upperHalf: ["a", "b", "c", "d", "f"], ...over });

// Best five: all the upper half, then a cover for whoever's missing by group, then who's owed.
assert.equal(best({ upperHalf: [] }), null);
assert.deepEqual(best({})!.ids.sort(), ["a", "b", "c", "d", "f"]);
assert.equal(best({})!.balanced, true);
const without = best({ ids: ids.filter((id) => id !== "a"), owedSec: new Map([["g", 300], ["h", 900]]) })!;
assert.deepEqual([...without.ids].sort(), ["b", "c", "d", "f", "g"]); // a guard for a guard, though h is owed more
assert.equal(without.upper, 4);
assert.ok(!(best({ pairing: { neverTogether: [["a", "b"]], atLeastOne: [] } })!.ids.join("").match(/a.*b|b.*a/)));
assert.equal(best({ ids: ["a", "e", "g"] })!.ids.length, 3);

assert.deepEqual(halvesSplit({ a: 60, b: 40 }, ["a", "b"], ["a"]), [60, 40]);
assert.equal(halvesSplit({ a: 60, b: 40 }, ["a", "b"], []), null);
assert.equal(noUpperOn(["e"], ["a", "e"], ["a"]), true);
assert.equal(noUpperOn(["e"], ["e"], ["a"]), false); // none of them is here

// The projection matches the printed plan, from the start and from mid game.
{
  const plan = buildRotation(input);
  const planned = Object.fromEntries(plan.minutes.map((m) => [m.id, m.minutes * 60]));
  let s: LiveState = startState(input);
  const p0 = projectMinutes(s);
  for (const id of ids) assert.ok(Math.abs(p0.sec[id] - planned[id]) < 1, `${id} ${p0.sec[id]} ${planned[id]}`);
  assert.equal(Math.round(p0.openSec), 120);
  assert.equal(p0.flexAtSec, GAME - 120);
  s = nudgeClock(startClock(s, 0), 0, -320); // 5:20 in, the first sub is waiting
  const p1 = projectMinutes(s);
  const total = Object.values(p1.sec).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(total), (GAME - 120) * 5);
  // With a closing five picked nothing is open.
  const p2 = projectMinutes(setFlexIds(s, ["a", "b", "c", "d", "f"]));
  assert.equal(p2.openSec, 0);
  assert.equal(Math.round(Object.values(p2.sec).reduce((a, b) => a + b, 0)), GAME * 5);
  assert.deepEqual(s.undo.length, 0); // and the game itself isn't touched
}

const nameOf = (id: string) => id.toUpperCase();
// Plan notices: quiet for an even plan; a lopsided one, a weak stretch and the best five are said.
{
  const quiet = planAlerts({ plan: buildRotation(input), players, settings: input.settings, season: null, rule, nameOf });
  assert.deepEqual(quiet, []);
  const same = Array.from({ length: 8 }, () => ["a", "b", "c", "d", "f"]);
  const lopsided = planAlerts({ plan: buildRotation({ ...input, customShifts: same }), players, settings: input.settings, season: null, rule, upperHalf: ["g"], nameOf });
  assert.deepEqual(lopsided.map((a) => a.kind), ["game-minutes", "no-upper", "best-five"]);
  // Behind on starts and not starting; not repeated for someone who does start.
  const season = ids.map((id) => line(id, 80, 4, "abcdf".includes(id) ? 4 : 0));
  const starts = planAlerts({ plan: buildRotation(input), players, settings: input.settings, season, rule, nameOf });
  assert.ok(starts.some((a) => a.kind === "season-starts" && a.ids.includes("j")));
}

// Live notices.
{
  const upperHalf = ["a", "b", "c", "d", "f"];
  assert.deepEqual(liveAlerts(startState(input), { rule, upperHalf, nameOf }), []);
  let s = startClock(startState(input), 0);
  assert.deepEqual(liveAlerts(settle(s, 0), { rule, nameOf }), []);
  // Two minutes before the flex with nobody picked: the best five.
  s = { ...s, half: 2, clockSec: 230, subsMade: 7, runningSince: null };
  for (const id of ids) s.playedSec[id] = 1090;
  const tip = liveAlerts(s, { rule, upperHalf, nameOf }).find((a) => a.kind === "best-five")!;
  assert.deepEqual([...tip.ids].sort(), [...upperHalf].sort());
  // Someone in the best five leaves: a new one, without them.
  const hurt = liveAlerts(takeOut(s, 0, "a"), { rule, upperHalf, nameOf }).find((a) => a.kind === "best-five")!;
  assert.ok(!hurt.ids.includes("a") && hurt.ids.length === 5 && hurt.key !== tip.key);
  // Picked already: quiet.
  assert.ok(!liveAlerts(setFlexIds(s, upperHalf), { rule, upperHalf, nameOf }).some((a) => a.kind === "best-five"));
  // Too late to catch up.
  s = { ...s, playedSec: { ...s.playedSec, a: 2000, j: 100 } };
  assert.ok(liveAlerts(s, { rule, nameOf }).some((a) => a.kind === "game-minutes" && a.ids.includes("j")));
  // No player is named as upper or lower on the court display.
  for (const a of liveAlerts(makeSub(s, 0), { rule, upperHalf: ["g"], nameOf })) assert.ok(!/half|upper|lower/i.test(a.text));
}
assert.equal(gameFairness({ a: 10, b: 10 }, ["a", "b"], GAME, rule)!.short.length, 0);
console.log("basketball-fairness: all checks passed");
