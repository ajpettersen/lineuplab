import assert from "node:assert/strict";
import { planOffNote } from "../src/lib/basketball-plan-off.ts";

const played = planOffNote({ finished: false, noRealPlay: false });
const tapped = planOffNote({ finished: false, noRealPlay: true });
const done = planOffNote({ finished: true, noRealPlay: false });
assert.match(played, /Changes are made on the court display/);
// Started and stopped with nothing played: don't send the coach to the court display; Edit Lineup is the way.
assert.doesNotMatch(tapped, /Changes are made on the court display/);
assert.match(tapped, /Edit Lineup/);
assert.doesNotMatch(done, /court display/);
assert.equal(planOffNote({ finished: true, noRealPlay: true }), done);
assert.equal(new Set([played, tapped, done]).size, 3);
console.log("basketball-plan-off: ok");
