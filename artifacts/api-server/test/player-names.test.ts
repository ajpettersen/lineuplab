import assert from "node:assert/strict";
import { CreatePlayerBody, UpdatePlayerBody } from "@workspace/api-zod";
import { playerNameParts } from "../src/lib/playerNames";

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

console.log("player-names: ok");
