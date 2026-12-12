// When the court display treats a coach as "can watch, can't save".
import assert from "node:assert/strict";
import { CANT_SAVE_NOTE, cantSaveHere, shouldAskAgain } from "../src/lib/court-cant-save.ts";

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
console.log("court-cant-save: ok");
