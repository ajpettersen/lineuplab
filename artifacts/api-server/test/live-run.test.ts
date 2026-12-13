import assert from "node:assert/strict";
import { RUN_KEY, builtOnGoneGame, firstSaveOverGame, notStartedOverStarted, runOf, withoutRun } from "../src/lib/liveRun";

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
// A screen still on "Start game" that never saw the server's game: its tap must not replace a started game.
const blind = { baseVersion: null, claimed: undefined };
for (const storedPhase of ["live", "halftime", "final"]) assert.equal(notStartedOverStarted({ ...blind, incomingPhase: "pregame", storedPhase }), true);
// ...but it may change a game that hasn't started either (bench side, a point logged early).
assert.equal(notStartedOverStarted({ ...blind, incomingPhase: "pregame", storedPhase: "pregame" }), false);
// The first Start of an ordinary game, and a game that exists only on a device (PR 128): not "pregame", let through.
for (const incomingPhase of ["live", "halftime", "final"]) assert.equal(notStartedOverStarted({ ...blind, incomingPhase, storedPhase: "live" }), false);
// A device that followed the game sends it back to before the start (the new-lineup offer): let through.
assert.equal(notStartedOverStarted({ baseVersion: 4, claimed: "r1", incomingPhase: "pregame", storedPhase: "live" }), false);
assert.equal(notStartedOverStarted({ baseVersion: 4, claimed: undefined, incomingPhase: "pregame", storedPhase: "live" }), false);
assert.equal(notStartedOverStarted({ baseVersion: null, claimed: "r1", incomingPhase: "pregame", storedPhase: "live" }), false);
// A stored state with no phase (unreadable): not refused.
assert.equal(notStartedOverStarted({ ...blind, incomingPhase: "pregame", storedPhase: undefined }), false);
// A save with no version over a game under way: refused, whatever it holds and whether or not it names the
// game's run (two Starts at once; a game run only on a device; a stale copy reopened before its first read,
// Auditor 3's FINAL over a paused game). The device is handed the server's game and decides there.
for (const storedPhase of ["live", "halftime", "final"]) assert.equal(firstSaveOverGame({ baseVersion: null, exists: true, storedPhase }), true);
// Not refused: no game yet, a game at "Start game", or a device that has read the game (a version).
assert.equal(firstSaveOverGame({ baseVersion: null, exists: false, storedPhase: undefined }), false);
assert.equal(firstSaveOverGame({ baseVersion: null, exists: true, storedPhase: "pregame" }), false);
assert.equal(firstSaveOverGame({ baseVersion: 3, exists: true, storedPhase: "live" }), false);
assert.equal(firstSaveOverGame({ baseVersion: null, exists: true, storedPhase: undefined }), false);
// The exact request: same run, no version, phase final, over the game paused at 20 s left. The run check lets
// it through (same run), this refuses it.
assert.equal(builtOnGoneGame({ exists: true, stored: "r1", claimed: "r1" }), false);
assert.equal(firstSaveOverGame({ baseVersion: null, exists: true, storedPhase: "live" }), true);
console.log("live-run: ok");
