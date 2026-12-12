// The rotation table's Sub column for a shift nobody comes in for (Auditor 3: it said "Starters" mid-half
// when hand trades left a shift with the same five as the one before).
import assert from "node:assert/strict";
import { noSubLabel } from "../src/lib/basketball-sub-label.ts";

const five = ["a", "b", "c", "d", "e"];
// The start of the game, whatever is passed.
assert.equal(noSubLabel(0, five, null), "Starters");
assert.equal(noSubLabel(0, five, five), "Starters");
// A later shift with the same five at the same spots.
assert.equal(noSubLabel(1, five, [...five]), "Same five");
assert.equal(noSubLabel(7, five, [...five]), "Same five");
// The same five, two of them traded between spots.
assert.equal(noSubLabel(3, ["b", "a", "c", "d", "e"], five), "Same five, new spots");
// Short-handed: four on the floor both times, then one moved to an empty spot.
assert.equal(noSubLabel(2, ["a", "b", "c", "d", undefined], ["a", "b", "c", "d", undefined]), "Same players");
assert.equal(noSubLabel(2, ["a", "b", "c", undefined, "d"], ["a", "b", "c", "d", undefined]), "Same players, new spots");
// Spots not known: still not "Starters".
assert.equal(noSubLabel(4, null, five), "Same five");
assert.equal(noSubLabel(4, five, null), "Same five");
// Never "Starters" after the first shift.
for (let k = 1; k < 40; k++) assert.notEqual(noSubLabel(k, five, five), "Starters");

console.log("basketball-sub-label: ok");
