import assert from "node:assert/strict";
import { replay, weAreBatting, type GameEvent } from "@workspace/scoring";

const AWAY = { weAreHome: false, innings: 6 };
let seq = 0;
const pitch = (call: GameEvent extends { call: infer C } ? C : never, pitcherId: number | null = 9): GameEvent =>
  ({ seq: ++seq, type: "pitch", call, pitcherId }) as GameEvent;
const play = (over: Partial<Extract<GameEvent, { type: "play" }>>): GameEvent => ({
  seq: ++seq,
  type: "play",
  result: "field_out",
  batterId: null,
  runs: 0,
  outs: 0,
  bases: [false, false, false],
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
s = replay([pitch("ball"), pitch("ball"), play({ result: "walk", bases: [true, false, false] })], AWAY);
assert.equal(s.balls, 0, "count resets after the at-bat");
assert.deepEqual(s.bases, [true, false, false], "walk puts a runner on first");

// ── three outs flip the half-inning and clear the bases ───────────────
s = replay([
  play({ outs: 1 }),
  play({ outs: 1, bases: [true, false, false] }),
  play({ outs: 1, bases: [true, true, false] }),
], AWAY);
assert.equal(s.outs, 0, "outs reset");
assert.equal(s.half, "bottom", "top half ends into the bottom");
assert.equal(s.inning, 1, "still the first inning");
assert.deepEqual(s.bases, [false, false, false], "runners left on base are cleared");

// ── a double play ends the half from one event ────────────────────────
s = replay([play({ outs: 2 }), play({ result: "fielders_choice", outs: 2 })], AWAY);
assert.equal(s.half, "bottom", "two outs on one play still ends the half");

// ── runs land in the right team's inning ──────────────────────────────
// Away team: we bat in the top, they bat in the bottom.
s = replay([
  play({ result: "home_run", runs: 2 }),
  play({ outs: 3 }),
  play({ result: "single", runs: 1, bases: [true, false, false] }),
], AWAY);
assert.equal(s.ourScore, 2, "our runs in the top");
assert.equal(s.theirScore, 1, "their runs in the bottom");
assert.deepEqual(s.ourRuns, [2], "line score by inning");
assert.deepEqual(s.theirRuns, [1], "their line score by inning");

// Same events, but we're the home team: the halves swap owners.
const HOME = { weAreHome: true, innings: 6 };
s = replay([play({ result: "home_run", runs: 2 }), play({ outs: 3 }), play({ runs: 1 })], HOME);
assert.equal(s.theirScore, 2, "home team bats second, so the top half is theirs");
assert.equal(s.ourScore, 1, "our runs come in the bottom");

// ── undo removes the event it targets, wherever it sits ───────────────
const events: GameEvent[] = [pitch("ball"), pitch("ball"), pitch("ball")];
const undoTarget = events[1]!.seq;
s = replay([...events, { seq: ++seq, type: "undo", targetSeq: undoTarget }], AWAY);
assert.equal(s.balls, 2, "an undone pitch stops counting");

// ── events arriving out of order (a phone that was offline) ───────────
const ordered = replay([play({ runs: 1 }), play({ outs: 3 }), play({ runs: 2 })], AWAY);
const shuffled = replay([
  { ...play({ runs: 2 }), seq: 3 },
  { ...play({ runs: 1 }), seq: 1 },
  { ...play({ outs: 3 }), seq: 2 },
], AWAY);
assert.equal(shuffled.ourScore, ordered.ourScore, "late events sort by seq, not arrival");
assert.equal(shuffled.theirScore, ordered.theirScore, "…and land in the right half");

// ── the game ends after the scheduled innings ─────────────────────────
let sixth: GameEvent[] = [];
for (let i = 0; i < 6; i++) sixth.push(play({ outs: 3 }), play({ outs: 3 }));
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

console.log("scoring: all assertions passed");
