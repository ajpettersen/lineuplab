import assert from "node:assert/strict";
import { CreatePlayerBody, UpdatePlayerBody } from "@workspace/api-zod";
import { parseRosterLine, playerNameParts, rosterKey } from "../src/lib/playerNames";

// Only a first name is required.
assert.deepEqual(playerNameParts({ firstName: "Avery", lastName: "" }), { firstName: "Avery", lastName: "", name: "Avery" });
assert.deepEqual(playerNameParts({ firstName: " Avery ", lastName: null }), { firstName: "Avery", lastName: "", name: "Avery" });
assert.deepEqual(playerNameParts({ firstName: "Avery" }), { firstName: "Avery", lastName: "", name: "Avery" });
assert.deepEqual(playerNameParts({ firstName: "Blake", lastName: " Stone " }), { firstName: "Blake", lastName: "Stone", name: "Blake Stone" });

// One typed line (a pasted roster).
assert.deepEqual(playerNameParts({ name: "Casey" }), { firstName: "Casey", lastName: "", name: "Casey" });
assert.deepEqual(playerNameParts({ name: "  Drew   Park " }), { firstName: "Drew", lastName: "Park", name: "Drew Park" });
assert.deepEqual(playerNameParts({ name: "Mary Beth Smith" }), { firstName: "Mary Beth", lastName: "Smith", name: "Mary Beth Smith" });
// Given parts win over the typed line.
assert.deepEqual(playerNameParts({ firstName: "Ellis", lastName: "", name: "Someone Else" }), { firstName: "Ellis", lastName: "", name: "Ellis" });

// Nothing usable: the routes turn an empty first name into "First name is required".
assert.equal(playerNameParts({ firstName: "  ", lastName: "" }).firstName, "");
assert.equal(playerNameParts({ name: "   " }).firstName, "");
assert.equal(playerNameParts({}).firstName, "");
// A last name alone is not a player.
assert.equal(playerNameParts({ firstName: "", lastName: "Stone" }).firstName, "");

// What the Add Player and edit forms send is accepted with an empty last name.
const body = { firstName: "Avery", lastName: "", number: null, eligiblePositions: [], preferredPositions: [], canPitch: false, active: true };
assert.equal(CreatePlayerBody.safeParse(body).success, true);
assert.equal(UpdatePlayerBody.safeParse(body).success, true);

// One pasted line: a jersey number in front or behind, and "Last, First".
const line = (text: string) => {
  const p = parseRosterLine(text);
  return [p.firstName, p.lastName, p.number];
};
assert.deepEqual(line("Avery"), ["Avery", "", null]);
assert.deepEqual(line("Blake Stone"), ["Blake", "Stone", null]);
assert.deepEqual(line("12 Casey Jones"), ["Casey", "Jones", 12]);
assert.deepEqual(line("#12 Casey Jones"), ["Casey", "Jones", 12]);
assert.deepEqual(line("12. Casey"), ["Casey", "", 12]);
assert.deepEqual(line("12 - Casey Jones"), ["Casey", "Jones", 12]);
assert.deepEqual(line("0 Casey"), ["Casey", "", 0]);
assert.deepEqual(line("Drew Park #7"), ["Drew", "Park", 7]);
assert.deepEqual(line("Drew Park 7"), ["Drew", "Park", 7]);
assert.deepEqual(line("Drew Park, 7"), ["Drew", "Park", 7]);
assert.deepEqual(line("Drew (7)"), ["Drew", "", 7]);
assert.deepEqual(line("Drew - 7"), ["Drew", "", 7]);
assert.deepEqual(line("Stone, Blake"), ["Blake", "Stone", null]);
assert.deepEqual(line("Stone, Blake #4"), ["Blake", "Stone", 4]);
assert.deepEqual(line("4 Stone, Blake"), ["Blake", "Stone", 4]);
assert.deepEqual(line("Smith, Mary Beth"), ["Mary Beth", "Smith", null]);
assert.deepEqual(line("Mary Beth Smith"), ["Mary Beth", "Smith", null]);
assert.deepEqual(line("  Avery  ,  "), ["Avery", "", null]);
assert.equal(parseRosterLine("Stone, Blake #4").name, "Blake Stone");
// A number alone is not a player (the route answers "First name is required").
assert.equal(parseRosterLine("12").number, null);
assert.equal(parseRosterLine("   ").firstName, "");
// Four digits is not a jersey number; it stays in the name.
assert.deepEqual(line("Casey 2031"), ["Casey", "2031", null]);

// Matching a pasted line to the roster: same name (any capitals) and number.
assert.equal(rosterKey({ firstName: "Avery", lastName: "", number: null }), rosterKey({ name: "avery" }));
assert.equal(rosterKey({ firstName: "Blake", lastName: "Stone", number: 4 }), rosterKey({ firstName: "", lastName: "", name: "blake stone", number: 4 }));
assert.notEqual(rosterKey({ firstName: "Avery", number: 4 }), rosterKey({ firstName: "Avery", number: 12 }));
assert.notEqual(rosterKey({ firstName: "Avery", number: 4 }), rosterKey({ firstName: "Avery" }));
assert.notEqual(rosterKey({ firstName: "Avery", lastName: "Lane" }), rosterKey({ firstName: "Avery" }));

console.log("player-names: ok");
