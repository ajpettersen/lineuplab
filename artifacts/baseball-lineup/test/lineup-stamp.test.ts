// The stamp a lineup save sends is the one its content was built from, never one read later.
import assert from "node:assert/strict";
import { createStampBook } from "../src/lib/lineup-stamp.ts";

// A window opened on S0; the page re-read S5 meanwhile. The save still says S0 (and the server refuses it).
{
  const b = createStampBook();
  assert.equal(b.toSend(1, "S0"), "S0");
  assert.equal(b.toSend(1, null), null, "built on 'no lineup yet'");
}
// The coach's own quick changes: the 2nd and 3rd were made while the 1st was on its way, so their content
// still carries S0. Each goes out on the stamp the one before came back with.
{
  const b = createStampBook();
  assert.equal(b.toSend(1, "S0"), "S0");
  b.storedWith(1, "S0", "S1");
  assert.equal(b.toSend(1, "S0"), "S1");
  b.storedWith(1, "S1", "S2");
  assert.equal(b.toSend(1, "S0"), "S2");
  b.storedWith(1, "S2", "S3");
  // The next change is made on the page's copy, which now carries S3; and one more while that is on its way.
  assert.equal(b.toSend(1, "S3"), "S3");
  b.storedWith(1, "S3", "S4");
  assert.equal(b.toSend(1, "S3"), "S4");
  // Content carrying any stamp of this run is this device's own: it follows the run.
  assert.equal(b.toSend(1, "S1"), "S4");
  // Content from anywhere else (another device's stamp, an older run) is sent as it is, for the server to judge.
  assert.equal(b.toSend(1, "X9"), "X9");
  assert.equal(b.toSend(1, null), null);
}
// A save stored on a stamp that isn't the run's latest (the page re-read another device's change, then saved): a new run.
{
  const b = createStampBook();
  b.storedWith(1, "S0", "S1");
  b.storedWith(1, "T5", "T6");
  assert.equal(b.toSend(1, "T5"), "T6");
  assert.equal(b.toSend(1, "S0"), "S0", "the old run's content is not helped onto the new stamp");
  assert.equal(b.toSend(1, "S1"), "S1");
}
// After a refusal nothing is helped along: content built on S0 says S0.
{
  const b = createStampBook();
  b.storedWith(1, "S0", "S1");
  b.refused(1);
  assert.equal(b.toSend(1, "S0"), "S0");
}
// First save of a game (built on "no lineup yet"), then a second made while it was on its way.
{
  const b = createStampBook();
  b.storedWith(1, null, "S1");
  assert.equal(b.toSend(1, null), "S1");
}
// Games are apart.
{
  const b = createStampBook();
  b.storedWith(1, "S0", "S1");
  assert.equal(b.toSend(2, "S0"), "S0");
}
console.log("lineup-stamp: ok");
