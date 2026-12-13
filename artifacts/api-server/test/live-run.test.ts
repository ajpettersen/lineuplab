import assert from "node:assert/strict";
import { RUN_KEY, builtOnGoneGame, runOf, withoutRun } from "../src/lib/liveRun";

// A save that follows the game the server has: fine.
assert.equal(builtOnGoneGame({ exists: true, stored: "r1", claimed: "r1" }), false);
// The game was reset (deleted): a save that follows the old one is refused.
assert.equal(builtOnGoneGame({ exists: false, stored: null, claimed: "r1" }), true);
// Reset and started again: the old device's save is refused, whatever the version numbers say.
assert.equal(builtOnGoneGame({ exists: true, stored: "r2", claimed: "r1" }), true);
// A device that never saw a game (first Start, or first Start after its own Reset): let through.
assert.equal(builtOnGoneGame({ exists: false, stored: null, claimed: undefined }), false);
assert.equal(builtOnGoneGame({ exists: false, stored: null, claimed: null }), false);
// An older copy of the app says nothing about runs: as before.
assert.equal(builtOnGoneGame({ exists: true, stored: "r2", claimed: undefined }), false);
// A game saved before run ids existed has none yet: not refused.
assert.equal(builtOnGoneGame({ exists: true, stored: null, claimed: "r1" }), false);

assert.equal(runOf({ [RUN_KEY]: "abc", phase: "live" }), "abc");
assert.equal(runOf({ phase: "live" }), null);
assert.equal(runOf({ [RUN_KEY]: 5 }), null);
assert.equal(runOf(null), null);
assert.deepEqual(withoutRun({ [RUN_KEY]: "abc", phase: "live" }), { phase: "live" });
const plain = { phase: "live" };
assert.equal(withoutRun(plain), plain);
console.log("live-run: ok");
