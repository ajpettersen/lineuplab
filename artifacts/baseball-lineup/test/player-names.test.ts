import assert from "node:assert/strict";
import { alreadyOnRoster, formatPlayerNameFull, formatPlayerNameShort, rosterLines } from "../src/lib/player-name.ts";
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
// Two with the same first name and no last name: the jersey number tells them apart.
const jersey = (numbers: Record<string, number | null>) => (id: string) => numbers[id];
const twins = shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "Avery" }, { id: "3", name: "Drew" }], jersey({ "1": 4, "2": 12, "3": 9 }));
assert.equal(twins.get("1"), "Avery 4");
assert.equal(twins.get("2"), "Avery 12");
// Nobody else gets a number.
assert.equal(twins.get("3"), "Drew");
// Jersey 0 counts as a number.
assert.equal(shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "avery" }], jersey({ "1": 0, "2": 1 })).get("1"), "Avery 0");
// Only one of them has a number: that one gets it, the other stays plain.
const half = shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "Avery" }], jersey({ "1": 4, "2": null }));
assert.equal(half.get("1"), "Avery 4");
assert.equal(half.get("2"), "Avery");
// No numbers known: they can't be told apart by name, and nothing odd is printed.
const plain = shortNames([{ id: "1", name: "Avery" }, { id: "2", name: "Avery" }]);
assert.equal(plain.get("1"), "Avery");
assert.equal(plain.get("2"), "Avery");
// Same full name: the number goes after the full name.
const same = shortNames([{ id: "1", name: "Sam Hill" }, { id: "2", name: "Sam Hill" }], jersey({ "1": 3, "2": 5 }));
assert.equal(same.get("1"), "Sam Hill 3");
// A last initial already tells them apart: no number needed.
assert.equal(shortNames([{ id: "1", name: "Avery Lane" }, { id: "2", name: "Avery Moss" }], jersey({ "1": 4, "2": 12 })).get("1"), "Avery L");

// Who a pasted roster left out.
assert.equal(alreadyOnRoster([]), "");
assert.equal(alreadyOnRoster(undefined), "");
assert.equal(alreadyOnRoster([{ name: "Avery" }]), "Avery is already on your roster");
assert.equal(alreadyOnRoster([{ name: "Avery" }, { name: "Blake Stone" }]), "Avery and Blake Stone are already on your roster");
assert.equal(alreadyOnRoster([{ name: "A" }, { name: "B" }, { name: "C" }]), "A, B and C are already on your roster");
assert.equal(alreadyOnRoster([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }, { name: "E" }]), "A, B and 3 more are already on your roster");

// A typed roster: one player per line, blanks dropped, a first name is enough.
assert.deepEqual(rosterLines("Avery\n\n  Blake   Stone \r\nCasey\n   \n"), ["Avery", "Blake Stone", "Casey"]);
assert.deepEqual(rosterLines("   \n\n"), []);
assert.deepEqual(rosterLines(""), []);

console.log("player-names: ok");
