// When the court display treats a coach as "can watch, can't save".
import assert from "node:assert/strict";
import { CANT_SAVE_NOTE, cantSaveHere, refusedNote, shouldAskAgain } from "../src/lib/court-cant-save.ts";

const readOnly = { canWrite: false, loading: false, ownData: true };

// A read-only coach: yes.
assert.equal(cantSaveHere(readOnly), true);
// A coach who can save: never.
for (const loading of [true, false]) for (const ownData of [true, false]) {
  assert.equal(cantSaveHere({ canWrite: true, loading, ownData }), false);
}
// Still loading (the role reads "view" until the team data arrives): no bar, no refused tap.
assert.equal(cantSaveHere({ ...readOnly, loading: true }), false);
// The team data on the device isn't known to be this coach's: the app doesn't know, so it doesn't say.
assert.equal(cantSaveHere({ ...readOnly, ownData: false }), false);

// The role came from the copy kept on the device: ask the server again (the head coach may have raised them).
assert.equal(shouldAskAgain({ ...readOnly, fresh: false }), true);
// The server has answered since the app loaded: no need.
assert.equal(shouldAskAgain({ ...readOnly, fresh: true }), false);
// Nothing to check for a coach who can save, or while loading.
assert.equal(shouldAskAgain({ canWrite: true, loading: false, ownData: true, fresh: false }), false);
assert.equal(shouldAskAgain({ ...readOnly, loading: true, fresh: false }), false);

assert.equal(CANT_SAVE_NOTE, "You can watch this game but not save it. Ask the head coach for edit access.");
// A refused save is never called "offline" and never promises to sync.
assert.equal(refusedNote({ why: "no-access", change: "Tigers +3" }), "Not saved: Tigers +3. You no longer have edit access.");
assert.match(refusedNote({ why: "signed-out", change: "Tigers +3" }), /sign-in has ended.*kept on this device/);
for (const why of ["no-access", "signed-out"] as const) assert.doesNotMatch(refusedNote({ why, change: "x" }), /offline|sync/i);
console.log("court-cant-save: ok");
