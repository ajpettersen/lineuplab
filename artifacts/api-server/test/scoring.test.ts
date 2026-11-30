import assert from "node:assert/strict";
import { advance, replay, weAreBatting, type Bases, type GameEvent } from "@workspace/scoring";

const AWAY = { weAreHome: false, innings: 6 };
let seq = 0;
const pitch = (call: GameEvent extends { call: infer C } ? C : never, pitcherId: number | null = 9): GameEvent =>
  ({ seq: ++seq, type: "pitch", call, pitcherId }) as GameEvent;
const play = (over: Partial<Extract<GameEvent, { type: "play" }>>): GameEvent => ({
  seq: ++seq,
  type: "play",
  result: "field_out",
  batterId: null,
  ...over,
} as GameEvent);

// ── counts ────────────────────────────────────────────────────────────
let s = replay([pitch("ball"), pitch("ball"), pitch("called_strike")], AWAY);
assert.equal(s.balls, 2, "balls counted");
assert.equal(s.strikes, 1, "strikes counted");

s = replay([pitch("called_strike"), pitch("swinging_strike"), pitch("foul"), pitch("foul")], AWAY);
assert.equal(s.strikes, 2, "a foul with two strikes is not strike three");

// ── pitch counts feed Arm Watch, so they must count every pitch ───────
s = replay([pitch("ball", 7), pitch("foul", 7), pitch("in_play", 7), pitch("ball", 12)], AWAY);
assert.equal(s.pitchesByPlayer[7], 3, "every pitch counts, fouls and balls in play included");
assert.equal(s.pitchesByPlayer[12], 1, "a relief pitcher keeps a separate count");

// ── a plate appearance clears the count ───────────────────────────────
s = replay([pitch("ball"), pitch("ball"), play({ result: "walk" })], AWAY);
assert.equal(s.balls, 0, "count resets after the at-bat");
assert.deepEqual(s.bases, [true, false, false], "walk puts a runner on first");

// ── three outs flip the half-inning and clear the bases ───────────────
s = replay([play({}), play({}), play({})], AWAY);
assert.equal(s.outs, 0, "outs reset");
assert.equal(s.half, "bottom", "top half ends into the bottom");
assert.equal(s.inning, 1, "still the first inning");
assert.deepEqual(s.bases, [false, false, false], "runners left on base are cleared");

// ── a double play ends the half from one event ────────────────────────
s = replay([play({}), play({}), play({ result: "fielders_choice" })], AWAY);
assert.equal(s.half, "bottom", "the third out ends the half");

// ── runs land in the right team's inning ──────────────────────────────
// Away team: we bat in the top, they bat in the bottom.
s = replay([
  play({ result: "single" }),
  play({ result: "home_run" }),           // scores the runner and the batter
  play({}), play({}), play({}),           // three outs
  play({ result: "home_run" }),           // their half
], AWAY);
assert.equal(s.ourScore, 2, "our runs in the top");
assert.equal(s.theirScore, 1, "their runs in the bottom");
assert.deepEqual(s.ourRuns, [2], "line score by inning");
assert.deepEqual(s.theirRuns, [1], "their line score by inning");

// Same events, but we're the home team: the halves swap owners.
const HOME = { weAreHome: true, innings: 6 };
s = replay([
  play({ result: "home_run" }),
  play({}), play({}), play({}),
  play({ result: "home_run" }),
], HOME);
assert.equal(s.theirScore, 1, "home team bats second, so the top half is theirs");
assert.equal(s.ourScore, 1, "our runs come in the bottom");

// ── undo removes the event it targets, wherever it sits ───────────────
const events: GameEvent[] = [pitch("ball"), pitch("ball"), pitch("ball")];
const undoTarget = events[1]!.seq;
s = replay([...events, { seq: ++seq, type: "undo", targetSeq: undoTarget }], AWAY);
assert.equal(s.balls, 2, "an undone pitch stops counting");

// ── events arriving out of order (a phone that was offline) ───────────
const ordered = replay([play({ result: "home_run" }), play({}), play({ result: "single" })], AWAY);
const shuffled = replay([
  { ...play({ result: "single" }), seq: 3 },
  { ...play({ result: "home_run" }), seq: 1 },
  { ...play({}), seq: 2 },
], AWAY);
assert.equal(shuffled.ourScore, ordered.ourScore, "late events sort by seq, not arrival");
assert.equal(shuffled.theirScore, ordered.theirScore, "…and land in the right half");

// ── the game ends after the scheduled innings ─────────────────────────
let sixth: GameEvent[] = [];
for (let i = 0; i < 6; i++) for (let half = 0; half < 2; half++) sixth.push(play({}), play({}), play({}));
s = replay(sixth, AWAY);
assert.equal(s.complete, true, "six full innings completes the game");

// ── who's batting ─────────────────────────────────────────────────────
assert.equal(weAreBatting({ ...s, half: "top" }, false), true, "away team bats in the top");
assert.equal(weAreBatting({ ...s, half: "top" }, true), false, "home team doesn't");

// ── positions track substitutions ─────────────────────────────────────
s = replay([
  { seq: ++seq, type: "position", playerId: 4, position: "P", inning: 1 },
  { seq: ++seq, type: "position", playerId: 4, position: "1B", inning: 3 },
], AWAY);
assert.equal(s.positions[4], "1B", "the latest position wins");

// ── base running ──────────────────────────────────────────────────────
const E: Bases = [false, false, false];
assert.deepEqual(advance(E, "single"), { bases: [true, false, false], runs: 0, outs: 0 }, "single puts the batter on first");
assert.deepEqual(advance([true, false, false], "single").bases, [true, true, false], "the runner on first takes second");
assert.deepEqual(advance([false, false, true], "single"), { bases: [true, false, false], runs: 1, outs: 0 }, "a runner on third scores");
assert.deepEqual(advance([true, true, true], "home_run"), { bases: E, runs: 4, outs: 0 }, "a grand slam clears the bases");
assert.deepEqual(advance([true, false, true], "double"), { bases: [false, true, true], runs: 1, outs: 0 }, "double: batter on second, first to third, third scores");
assert.deepEqual(advance([true, true, false], "triple"), { bases: [false, false, true], runs: 2, outs: 0 }, "a triple scores everyone on");

// A walk only pushes runners who have nowhere else to stand.
assert.deepEqual(advance([true, false, false], "walk").bases, [true, true, false], "first is forced to second");
assert.deepEqual(advance([false, true, false], "walk").bases, [true, true, false], "a runner on second isn't forced");
assert.deepEqual(advance([true, true, true], "walk"), { bases: [true, true, true], runs: 1, outs: 0 }, "bases loaded: a walk forces in a run");

assert.deepEqual(advance([true, false, false], "strikeout"), { bases: [true, false, false], runs: 0, outs: 1 }, "a strikeout leaves runners alone");
assert.deepEqual(advance([false, true, false], "sacrifice"), { bases: [false, false, true], runs: 0, outs: 1 }, "a sacrifice moves the runner up and costs an out");
assert.deepEqual(advance([true, false, false], "fielders_choice"), { bases: [true, false, false], runs: 0, outs: 1 }, "fielder's choice: lead runner out, batter on");
assert.deepEqual(advance([false, false, true], "sacrifice"), { bases: E, runs: 1, outs: 1 }, "a sacrifice fly scores from third");

// An override beats the worked-out answer: first to third on a single.
s = replay([
  { seq: ++seq, type: "play", result: "single", batterId: null } as GameEvent,
  { seq: ++seq, type: "play", result: "single", batterId: null, override: { bases: [true, false, true], runs: 0 } } as GameEvent,
], AWAY);
assert.deepEqual(s.bases, [true, false, true], "the scorekeeper's correction wins");

console.log("scoring: all assertions passed");
