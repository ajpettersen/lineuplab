// Team-foul bonus: the team's own numbers (Settings → Rotation → Bonus), the
// defaults for games saved before the setting, and which side shows it.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import { addFoul, addOppFoul, bonusLabel, bonusOf, bonusRule, DEFAULT_BONUS, onCourt, startState, teamFoulsOf, type LiveState } from "../src/lib/basketball-live.ts";

// The rule: missing or odd numbers fall back to 7 / 10 / 5.
assert.deepEqual(DEFAULT_BONUS, { oneAndOne: 7, double: 10, quarter: 5 });
assert.deepEqual(bonusRule(undefined), DEFAULT_BONUS, "no setting: the defaults");
assert.deepEqual(bonusRule(null), DEFAULT_BONUS);
assert.deepEqual(bonusRule({ oneAndOne: 6, double: 9, quarter: 4 }), { oneAndOne: 6, double: 9, quarter: 4 });
assert.deepEqual(bonusRule({ oneAndOne: 6 }), { oneAndOne: 6, double: 10, quarter: 5 }, "only what's set changes");
assert.deepEqual(bonusRule({ oneAndOne: 0, double: 2.5, quarter: 99 }), DEFAULT_BONUS, "0, fractions and over 30 are ignored");
assert.deepEqual(bonusRule({ oneAndOne: 8, double: 8 }), { oneAndOne: 8, double: 10, quarter: 5 }, "double has to be more than the one-and-one");
assert.deepEqual(bonusRule({ oneAndOne: 12, double: 5 }), { oneAndOne: 12, double: 13, quarter: 5 }, "a high one-and-one pushes the double up");
assert.deepEqual(bonusRule({ oneAndOne: "7" as unknown as number }), DEFAULT_BONUS, "text from a hand-edited state is ignored");

// Labels: halves have a bonus and a double bonus; quarters one bonus.
assert.equal(bonusLabel(6), null);
assert.equal(bonusLabel(7), "Bonus");
assert.equal(bonusLabel(9), "Bonus");
assert.equal(bonusLabel(10), "Double bonus");
assert.equal(bonusLabel(5, 2, { oneAndOne: 5, double: 8 }), "Bonus", "the team's own one-and-one");
assert.equal(bonusLabel(8, 2, { oneAndOne: 5, double: 8 }), "Double bonus", "the team's own double bonus");
assert.equal(bonusLabel(7, 2, { oneAndOne: 8, double: 11 }), null, "under the team's number: no bonus yet");
assert.equal(bonusLabel(4, 4), null);
assert.equal(bonusLabel(5, 4), "Bonus", "quarters: from the 5th by default");
assert.equal(bonusLabel(20, 4), "Bonus", "quarters never say double bonus");
assert.equal(bonusLabel(4, 4, { quarter: 4 }), "Bonus", "the team's own quarter number");

// In a game: a team shoots the bonus from the other team's fouls, by this game's numbers.
const guard = (name: string): BasketballPlayer => ({ id: name, name, role: "guard", position: null });
const front = (name: string): BasketballPlayer => ({ id: name, name, role: "front", big: false });
const guards = [guard("G1"), guard("G2"), guard("G3")];
const fronts = [front("F1"), front("F2"), front("F3"), front("F4")];
const input = { players: [...guards, ...fronts], settings: DEFAULT_BASKETBALL_SETTINGS, guardOrder: guards.map((p) => p.id), frontOrder: fronts.map((p) => p.id) };
const oppFouls = (s: LiveState, n: number) => Array.from({ length: n }).reduce<LiveState>((x) => addOppFoul(x, 1), s);
const ourFouls = (s: LiveState, n: number) => {
  // Spread over the five on court so nobody fouls out.
  const five = onCourt(s).flat();
  return Array.from({ length: n }, (_, i) => five[i % five.length]).reduce((x, id) => addFoul(x, id, 1, 0), s);
};
{
  // A game saved before the setting (no settings.bonus): 7 and 10.
  const old = startState(input);
  assert.equal(old.settings.bonus, undefined);
  assert.equal(bonusOf(oppFouls(old, 6), "us"), null);
  assert.equal(bonusOf(oppFouls(old, 7), "us"), "Bonus", "their 7th foul puts us in the bonus");
  assert.equal(bonusOf(oppFouls(old, 10), "us"), "Double bonus");
  assert.equal(bonusOf(oppFouls(old, 10), "them"), null, "their fouls never put them in the bonus");
  assert.equal(bonusOf(ourFouls(old, 7), "them"), "Bonus", "our 7th team foul puts them in the bonus");
  assert.equal(bonusOf(ourFouls(old, 7), "us"), null);
  // Taking a foul back takes the bonus back.
  const back = addOppFoul(oppFouls(old, 7), -1);
  assert.equal(teamFoulsOf(back, "them"), 6);
  assert.equal(bonusOf(back, "us"), null);
  assert.equal(teamFoulsOf(addOppFoul(old, -1), "them"), 0, "never below zero");
  // A new half starts clean.
  assert.equal(bonusOf({ ...oppFouls(old, 10), half: 2 }, "us"), null);
}
{
  // The team's own numbers, copied into the game when it starts.
  const s = startState({ ...input, settings: { ...DEFAULT_BASKETBALL_SETTINGS, bonus: { oneAndOne: 5, double: 8, quarter: 4 } } });
  assert.equal(bonusOf(oppFouls(s, 4), "us"), null);
  assert.equal(bonusOf(oppFouls(s, 5), "us"), "Bonus");
  assert.equal(bonusOf(oppFouls(s, 8), "us"), "Double bonus");
}
{
  // Quarters: the quarter number, and fouls reset each quarter.
  const q = startState({ ...input, settings: { ...DEFAULT_BASKETBALL_SETTINGS, periods: 4, bonus: { oneAndOne: 7, double: 10, quarter: 4 } } });
  assert.equal(bonusOf(oppFouls(q, 3), "us"), null);
  assert.equal(bonusOf(oppFouls(q, 4), "us"), "Bonus");
  assert.equal(bonusOf(oppFouls(q, 12), "us"), "Bonus", "no double bonus in quarters");
  assert.equal(bonusOf({ ...oppFouls(q, 6), half: 2 }, "us"), null, "a new quarter starts clean");
  const qDefault = startState({ ...input, settings: { ...DEFAULT_BASKETBALL_SETTINGS, periods: 4 } });
  assert.equal(bonusOf(oppFouls(qDefault, 5), "us"), "Bonus", "quarters default: the 5th");
}

console.log("basketball-bonus: ok");
