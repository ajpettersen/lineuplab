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
assert.equal(formatOpponentForMatchup("10AA Blue - Pettersen at Edina", "Minnetonka Blue"), "Edina");
assert.equal(formatOpponentForMatchup("Westonka 10AA (Westonka)", "Minnetonka Blue"), "Westonka");
console.log("team-name: all checks passed");
