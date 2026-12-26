// Short team names on matchups. Run: node test/team-name.test.ts
import assert from "node:assert/strict";
import { formatOpponentForMatchup, shortenTeamName } from "../src/lib/team-name.ts";

// Towns that start with a color word keep it.
const us = "Minnetonka 3A";
for (const [full, short] of [
  ["White Bear Lake", "White Bear Lake"],
  ["White Bear Lake 3A", "White Bear Lake"],
  ["White Bear Lake White", "White Bear Lake"],
  ["10AA Orange White Bear Lake - Smith", "White Bear Lake"],
  ["Forest Lake 12U", "Forest Lake"],
  ["Red Wing Blue", "Red Wing"],
  ["Blue Earth Area", "Blue Earth Area"],
]) {
  assert.equal(shortenTeamName(full), short);
  assert.equal(formatOpponentForMatchup(full, us), short);
}
// Color teams and age levels are still dropped.
assert.equal(shortenTeamName("10AA Blue Minnetonka - Pettersen"), "Minnetonka");
assert.equal(shortenTeamName("Edina White"), "Edina");
assert.equal(shortenTeamName("White Edina 10A"), "Edina");
assert.equal(shortenTeamName("Lakeville North"), "Lakeville North");
assert.equal(shortenTeamName("10AA Blue"), "10AA Blue");
// So are school-team words, wherever they are.
assert.equal(shortenTeamName("Minnetonka 7th Grade Boys Blue"), "Minnetonka");
assert.equal(shortenTeamName("7th Grade Girls Eden Prairie"), "Eden Prairie");
assert.equal(shortenTeamName("Edina 8th Graders"), "Edina");
assert.equal(shortenTeamName("7th Grade Boys Blue"), "7th Grade Boys Blue");
assert.equal(shortenTeamName("7th Street Hoops"), "7th Street Hoops");
assert.equal(formatOpponentForMatchup("Wayzata 7th Grade Boys", "Minnetonka 7th Grade Boys Blue"), "Wayzata");
assert.equal(formatOpponentForMatchup("10AA Blue - Pettersen at Edina", "Minnetonka Blue"), "Edina");
assert.equal(formatOpponentForMatchup("Westonka 10AA (Westonka)", "Minnetonka Blue"), "Westonka");
console.log("team-name: all checks passed");
