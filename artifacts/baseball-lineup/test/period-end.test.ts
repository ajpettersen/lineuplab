// When the court display records the end of a period (lib/period-end.ts). Auditor 3: a follower reopened
// after the game was paused sent its old copy, run on to 0:00, as FINAL before it had read the server.
import assert from "node:assert/strict";
import { periodEndStep } from "../src/lib/period-end.ts";

const base = { ready: true, asked: false, cantSave: false, clockOwner: true, maySaveStats: true, statePhase: "live", viewPhase: "final", finalStatsSaved: false };

// The repro: before the first read every device counts as the clock device. Neither the final nor halftime
// is recorded, and no playing time is saved.
for (const viewPhase of ["final", "halftime"]) {
  assert.equal(periodEndStep({ ...base, ready: false, viewPhase }), "wait", `${viewPhase}: not before the first read`);
  assert.equal(periodEndStep({ ...base, ready: false, clockOwner: false, viewPhase }), "wait");
}
// After the read the follower knows it isn't the clock device (its copy was replaced by the paused game, so
// usually nothing has run out at all); at a real final it saves the playing time once.
assert.equal(periodEndStep({ ...base, clockOwner: false, viewPhase: "halftime" }), "wait");
assert.equal(periodEndStep({ ...base, clockOwner: false }), "save-final-stats");
assert.equal(periodEndStep({ ...base, clockOwner: false, finalStatsSaved: true }), "wait");
assert.equal(periodEndStep({ ...base, clockOwner: false, maySaveStats: false }), "wait");
// The clock device itself, reopened after its own clock ran out while it was closed: once it has read the
// server it does end the period (the effect runs again when the page is ready).
assert.equal(periodEndStep({ ...base, viewPhase: "final" }), "record");
assert.equal(periodEndStep({ ...base, viewPhase: "halftime" }), "record");
// ...once: after it is recorded the stored phase matches.
assert.equal(periodEndStep({ ...base, statePhase: "final", viewPhase: "final" }), "wait");
// "Which game?" open, or a coach who can't save: nothing.
assert.equal(periodEndStep({ ...base, asked: true }), "wait");
assert.equal(periodEndStep({ ...base, cantSave: true }), "wait");
console.log("period-end: ok");
