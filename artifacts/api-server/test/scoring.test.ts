import assert from "node:assert/strict";
import { advance, advanceRunners, replay, weAreBatting, type Bases, type GameEvent } from "@workspace/scoring";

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

// ── who is on base, and whose turn it is ──────────────────────────────
const ORDER = [11, 22, 33, 44];
const withOrder = { weAreHome: false, innings: 6, ourOrder: ORDER };

s = replay([play({ result: "single" })], withOrder);
assert.deepEqual(s.runners, [11, undefined, undefined], "the batter who singled is the runner on first");
assert.equal(s.atBat, 22, "the order moves on");

s = replay([play({ result: "single" }), play({ result: "single" })], withOrder);
assert.deepEqual(s.runners, [22, 11, undefined], "the first runner takes second, the new batter is on first");
assert.equal(s.atBat, 33, "third hitter due up");

// A home run clears the bases and nobody is left standing on them.
s = replay([play({ result: "single" }), play({ result: "home_run" })], withOrder);
assert.deepEqual(s.runners, [undefined, undefined, undefined], "a two-run homer empties the bases");
assert.equal(s.ourScore, 2, "both runs score");

// The order wraps, and three outs clear the bases and the batter.
s = replay([play({}), play({}), play({}), play({})], withOrder);
assert.equal(s.half, "bottom", "we're in the field now");
assert.equal(s.atBat, null, "nobody of ours is due up while they bat");
assert.deepEqual(s.runners, [undefined, undefined, undefined], "runners cleared between halves");

// Our order resumes where it left off, not back at the top.
const fourOuts = [play({ result: "single" }), play({}), play({}), play({}), play({}), play({}), play({})];
s = replay(fourOuts, withOrder);
assert.equal(s.inning, 2, "second inning");
// Four of ours batted (11, 22, 33, 44), so the order wraps to 11.
assert.equal(s.atBat, 11, "the order carries over between innings rather than restarting");

// Opponent runners are tracked as occupied bases without an identity.
s = replay([play({}), play({}), play({}), play({ result: "single" })], withOrder);
assert.deepEqual(s.runners, [null, undefined, undefined], "their runner occupies first anonymously");
assert.deepEqual(s.bases, [true, false, false], "bases still read as occupied");

// advanceRunners carries identity; advance() stays the bases-only view.
assert.deepEqual(
  advanceRunners([7, undefined, undefined], "single", 9),
  { runners: [9, 7, undefined], runs: 0, outs: 0, scored: [] },
  "runner 7 to second, batter 9 to first",
);
assert.deepEqual(
  advanceRunners([undefined, undefined, 7], "sacrifice", 9).scored,
  [7],
  "a sacrifice fly scores the runner from third, by name",
);

// ── the broadcast parts ───────────────────────────────────────────────
const NAMES: Record<number, string> = { 11: "Holden", 22: "Walter", 33: "Mav", 44: "Eli", 55: "Sully" };
const broadcast = { weAreHome: false, innings: 6, ourOrder: ORDER, nameOf: (id: number) => NAMES[id] ?? `#${id}` };
const lines = (st: ReturnType<typeof replay>) => st.playByPlay.map((l) => l.text);

// A stolen base moves the runner without ending the at-bat.
s = replay([
  play({ result: "single" }),
  { seq: ++seq, type: "runner", action: "steal", from: 1, to: 2 } as GameEvent,
], broadcast);
assert.deepEqual(s.runners, [undefined, 11, undefined], "the runner is on second");
assert.equal(s.atBat, 22, "the steal didn't move the order on");
assert.deepEqual(lines(s), ["Holden singles.", "Holden steals to second."], "play-by-play reads like a broadcast");

// Caught stealing is an out, and the third one ends the half.
s = replay([
  play({}),
  play({ result: "single" }),
  { seq: ++seq, type: "runner", action: "caught_stealing", from: 1, to: 2 } as GameEvent,
  play({}),
], broadcast);
assert.equal(s.half, "bottom", "caught stealing counted toward the three outs");

// A runner scoring on a wild pitch.
s = replay([
  play({ result: "triple" }),
  { seq: ++seq, type: "runner", action: "wild_pitch", from: 3, to: 4 } as GameEvent,
], broadcast);
assert.equal(s.ourScore, 1, "the run counts");
assert.deepEqual(s.runners, [undefined, undefined, undefined], "third is empty again");
assert.ok(lines(s)[1]?.includes("scores"), `expected a scoring line, got ${lines(s)[1]}`);

// A pinch hitter takes the same spot in the order.
s = replay([
  { seq: ++seq, type: "sub", playerIn: 55, playerOut: 22, position: "LF", batting: 2 } as GameEvent,
  play({ result: "single" }),
  play({ result: "single" }),
], broadcast);
assert.deepEqual(s.order, [11, 55, 33, 44], "the substitute inherits the slot");
assert.deepEqual(s.runners, [55, 11, undefined], "and bats in it");
assert.deepEqual(s.substituted, [22], "the player who came out is recorded");
assert.equal(s.positions[55], "LF", "and the replacement's position is known");
assert.ok(lines(s)[0] === "Sully comes in for Walter at LF.", `got ${lines(s)[0]}`);

// A pitching change.
s = replay([{ seq: ++seq, type: "pitcher_change", playerId: 44 } as GameEvent], broadcast);
assert.equal(s.pitcherId, 44, "the new pitcher is current");
assert.equal(s.positions[44], "P", "and is on the mound");
assert.deepEqual(lines(s), ["Eli takes the mound."], "announced");

// Outcomes a viewer would otherwise not understand.
assert.deepEqual(advance([false, false, false], "intentional_walk").bases, [true, false, false], "an intentional walk puts the batter on");
// 6-4-3: the runner is forced at second and the batter is out at first.
assert.deepEqual(advance([true, false, false], "double_play"), { bases: [false, false, false], runs: 0, outs: 2 }, "a double play clears the runner and the batter");
assert.deepEqual(advance([true, false, false], "infield_fly"), { bases: [true, false, false], runs: 0, outs: 1 }, "infield fly: batter out, runner holds");
assert.deepEqual(advance([true, false, false], "dropped_third_strike").bases, [true, true, false], "dropped third strike: batter reaches, runner forced");

// Every play line carries the inning it happened in, for a scrolling feed.
s = replay([play({}), play({}), play({}), play({ result: "single" })], broadcast);
const last = s.playByPlay[s.playByPlay.length - 1]!;
assert.equal(last.half, "bottom", "their half is labelled");
assert.equal(last.ours, false, "and marked as not ours");

// ── the failure that looked like nothing happening ───────────────────
// A stored event whose `type` column wasn't merged back on read arrives
// as {seq, call, …}. The switch matched nothing and the tap vanished.
const typeless = [{ seq: 1, call: "ball", pitcherId: 9 } as unknown as GameEvent];
s = replay(typeless, AWAY);
assert.equal(s.balls, 0, "a typeless event still can't be scored");
assert.deepEqual(s.problems, [{ seq: 1, reason: "event arrived with no type" }], "but it's reported rather than ignored");

s = replay([{ seq: 2, type: "gibberish" } as unknown as GameEvent], AWAY);
assert.equal(s.problems[0]?.reason, 'unknown event "gibberish"', "so is an unrecognised type");

s = replay([pitch("ball")], AWAY);
assert.deepEqual(s.problems, [], "normal play reports nothing");

// ── the count knows the rules ─────────────────────────────────────────
s = replay([pitch("called_strike"), pitch("swinging_strike"), pitch("called_strike")], broadcast);
assert.equal(s.outs, 1, "three strikes is an out without anyone tapping Strikeout");
assert.equal(s.strikes, 0, "and the count resets for the next batter");
assert.equal(s.atBat, 22, "the order moves on");
assert.ok(s.playByPlay.some((l) => l.text.includes("strikes out")), "the strikeout is announced");

// Fouls can't run the count past two strikes, however many there are.
s = replay([pitch("called_strike"), pitch("called_strike"), ...Array.from({ length: 8 }, () => pitch("foul"))], broadcast);
assert.equal(s.strikes, 2, "eight fouls with two strikes is still two strikes");
assert.equal(s.outs, 0, "and nobody is out");

s = replay([pitch("ball"), pitch("ball"), pitch("ball"), pitch("ball")], broadcast);
assert.equal(s.balls, 0, "four balls clears the count");
assert.deepEqual(s.runners, [11, undefined, undefined], "and puts the batter on first");
assert.ok(s.playByPlay.some((l) => l.text.includes("walks")), "the walk is announced");

s = replay([pitch("hit_by_pitch")], broadcast);
assert.deepEqual(s.runners, [11, undefined, undefined], "hit by pitch puts the batter on");

// A strikeout for the third out ends the half, from pitches alone.
s = replay([
  play({}), play({}),
  pitch("called_strike"), pitch("called_strike"), pitch("swinging_strike"),
], broadcast);
assert.equal(s.half, "bottom", "the strikeout was the third out");
assert.equal(s.outs, 0, "outs reset for the new half");

// The count can't outlive the at-bat: a new batter starts 0-0.
s = replay([pitch("ball"), pitch("called_strike"), play({ result: "single" }), pitch("ball")], broadcast);
assert.equal(s.balls, 1, "one ball on the new batter");
assert.equal(s.strikes, 0, "no strikes carried over");

// ── fixing a play recorded earlier ────────────────────────────────────
// Third-inning single, discovered in the fifth to have been a double.
// The fix has to land in the third, not at the end of the game.
const firstInning = [
  { seq: 1, type: "play", result: "single", batterId: null } as GameEvent,
  { seq: 2, type: "play", result: "field_out", batterId: null } as GameEvent,
  { seq: 3, type: "play", result: "field_out", batterId: null } as GameEvent,
];
let fixed = replay(
  [...firstInning, { seq: 9, type: "play", result: "home_run", batterId: null, replaceSeq: 1 } as GameEvent],
  AWAY,
);
assert.equal(fixed.ourScore, 1, "the corrected play scores where it happened");
assert.equal(fixed.outs, 2, "the two outs after it are untouched");

// Deleting a play that never happened.
fixed = replay([...firstInning, { seq: 9, type: "undo", targetSeq: 2 } as GameEvent], AWAY);
assert.equal(fixed.outs, 1, "the deleted out is gone");
assert.deepEqual(fixed.bases, [true, false, false], "and the single before it still stands");

// Correcting a correction keeps the latest version.
fixed = replay(
  [
    { seq: 1, type: "play", result: "single", batterId: null } as GameEvent,
    { seq: 2, type: "play", result: "double", batterId: null, replaceSeq: 1 } as GameEvent,
    { seq: 3, type: "play", result: "triple", batterId: null, replaceSeq: 2 } as GameEvent,
  ],
  AWAY,
);
assert.deepEqual(fixed.bases, [false, false, true], "the last correction wins");

// ── batting lines come out of the same events ─────────────────────────
s = replay([
  play({ result: "single" }),          // 11 on first
  play({ result: "double" }),          // 22 doubles, 11 to third
  play({ result: "single" }),          // 33 singles, 11 scores
  play({ result: "walk" }),            // 44 walks
  play({ result: "strikeout" }),       // 11 strikes out
], broadcast);

assert.equal(s.batting[11]?.hits, 1, "the single counts as a hit");
assert.equal(s.batting[11]?.atBats, 2, "two official at-bats for the leadoff hitter");
assert.equal(s.batting[11]?.strikeouts, 1, "and one strikeout");
assert.equal(s.batting[11]?.runs, 1, "he scored");
assert.equal(s.batting[22]?.doubles, 1, "the double is recorded as such");
assert.equal(s.batting[33]?.rbi, 1, "the single that scored him gets the RBI");
assert.equal(s.batting[44]?.walks, 1, "the walk is a walk");
assert.equal(s.batting[44]?.atBats, 0, "a walk is not an official at-bat");
assert.equal(s.batting[44]?.plateAppearances, 1, "but it is a plate appearance");

// A sacrifice costs an out and an RBI but not an at-bat.
s = replay([play({ result: "triple" }), play({ result: "sacrifice" })], broadcast);
assert.equal(s.batting[22]?.atBats, 0, "a sacrifice isn't charged as an at-bat");
assert.equal(s.batting[22]?.rbi, 1, "but the run counts for the batter");
assert.equal(s.batting[11]?.runs, 1, "and the runner is credited with scoring");

// A grand slam: four RBI for the batter, a run each for everyone.
s = replay([
  play({ result: "single" }), play({ result: "single" }), play({ result: "single" }),
  play({ result: "home_run" }),
], broadcast);
assert.equal(s.batting[44]?.rbi, 4, "a grand slam is four runs batted in");
assert.equal(s.batting[44]?.homeRuns, 1, "and a home run");
assert.equal(s.batting[11]?.runs, 1, "the runner on third scored");

// Fielders show up in the play-by-play the way a scorebook writes them.
s = replay([
  { seq: ++seq, type: "play", result: "field_out", batterId: null, fielders: ["6", "3"] } as GameEvent,
], broadcast);
assert.ok(s.playByPlay[0]?.text.includes("(6-3)"), `expected the fielders, got ${s.playByPlay[0]?.text}`);

// ── a double play through the whole replay, not just the rule ────────
s = replay([play({ result: "single" }), play({ result: "double_play" })], broadcast);
assert.equal(s.outs, 2, "a double play adds two outs");
assert.deepEqual(s.runners, [undefined, undefined, undefined], "both the runner and the batter are gone");
assert.ok(s.playByPlay.some((l) => l.text.includes("double play")), "and it's announced");

// With one out already, a double play ends the half.
s = replay([play({}), play({ result: "single" }), play({ result: "double_play" })], broadcast);
assert.equal(s.half, "bottom", "one out plus two ends the inning");

// Tapping it with the bases empty still records the batter's out.
s = replay([play({ result: "double_play" })], broadcast);
assert.equal(s.outs, 2, "scored as two even with nobody on — the scorekeeper said double play");

console.log("scoring: all assertions passed");
