import assert from "node:assert/strict";
import { formatPlayerNameFull, formatPlayerNameShort, rosterLines } from "../src/lib/player-name.ts";
import { shortNames } from "../src/lib/short-names.ts";

// A last name is optional. Everything that shows a name has to cope with "".
const avery = { firstName: "Avery", lastName: "", name: "Avery" };
assert.equal(formatPlayerNameFull(avery), "Avery");
assert.equal(formatPlayerNameShort(avery), "Avery");
assert.equal(formatPlayerNameFull({ firstName: " Avery ", lastName: "  " }), "Avery");
assert.equal(formatPlayerNameShort({ firstName: "Blake", lastName: "Stone" }), "Blake S.");
assert.equal(formatPlayerNameFull({ firstName: "Blake", lastName: "Stone" }), "Blake Stone");
// Older rows hold everything in `name`.
assert.equal(formatPlayerNameShort({ firstName: "", lastName: "", name: "Casey Jones" }), "Casey J.");
assert.equal(formatPlayerNameShort({ firstName: "", lastName: "", name: "Casey" }), "Casey");
assert.equal(formatPlayerNameShort(null), "");

// Court names: first name only, with no stray space or "undefined".
const court = shortNames([
  { id: "1", name: "Avery" },
  { id: "2", name: "Blake Stone" },
  { id: "3", name: "Blake Park" },
  { id: "4", name: "Drew" },
]);
assert.equal(court.get("1"), "Avery");
assert.equal(court.get("2"), "Blake S");
assert.equal(court.get("3"), "Blake P");
assert.equal(court.get("4"), "Drew");
// One has a last name, the other doesn't: the last name tells them apart.
const mixed = shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "Avery Lane" }]);
assert.equal(mixed.get("1"), "Avery");
assert.equal(mixed.get("2"), "Avery L");
// Two with the same first name and no last name can't be told apart by name.
const twins = shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "Avery" }]);
assert.equal(twins.get("1"), "Avery");
assert.equal(twins.get("2"), "Avery");

// A typed roster: one player per line, blanks dropped, a first name is enough.
assert.deepEqual(rosterLines("Avery\n\n  Blake   Stone \r\nCasey\n   \n"), ["Avery", "Blake Stone", "Casey"]);
assert.deepEqual(rosterLines("   \n\n"), []);
assert.deepEqual(rosterLines(""), []);

console.log("player-names: ok");
