import assert from "node:assert/strict";
import { planSessionChange, type SessionChange, type SessionPlan } from "../src/lib/session-change.ts";

const NOTHING: SessionPlan = { remember: false, forgetHint: false, wipe: "none", dropDeviceData: false, resetTeam: false, replay: false };
const plan = (c: Partial<SessionChange> & Pick<SessionChange, "prev" | "next">) =>
  planSessionChange({ nextVerified: c.next !== null, owner: null, explicitSignOut: false, hasQueue: false, ...c });

// --- Opening the app with no connection: the coach is who this device last saw. Nothing is touched.
assert.deepEqual(plan({ prev: undefined, next: "a", nextVerified: false, owner: "a", hasQueue: true }), NOTHING);

// --- The reported bug's second half: the connection comes back for the SAME coach.
// Not a new sign-in: no team switch, nothing wiped, the waiting saves go out.
{
  const p = plan({ prev: "a", prevVerified: false, next: "a", owner: "a", hasQueue: true });
  assert.deepEqual(p, { ...NOTHING, remember: true, replay: true });
  assert.equal(p.resetTeam, false);
  assert.equal(p.wipe, "none");
}
// Already confirmed and confirmed again (an ordinary recheck): nothing to send, nothing changes.
assert.deepEqual(plan({ prev: "a", prevVerified: true, next: "a", owner: "a" }), { ...NOTHING, remember: true });
// The connection drops mid-session: nothing.
assert.deepEqual(plan({ prev: "a", prevVerified: true, next: "a", nextVerified: false, owner: "a" }), NOTHING);

// --- The app opens already signed in.
assert.deepEqual(plan({ prev: undefined, next: "a", owner: "a" }), { ...NOTHING, remember: true });
assert.deepEqual(plan({ prev: undefined, next: "a", owner: null }), { ...NOTHING, remember: true }, "first run of this version");
// ...but as someone other than the coach whose data is here (they signed in from another tab): all of it goes first.
assert.deepEqual(plan({ prev: undefined, next: "b", owner: "a", hasQueue: true }), { ...NOTHING, remember: true, wipe: "all", dropDeviceData: true });

// --- Opened with no connection as A, and the server turns out to say B.
assert.deepEqual(plan({ prev: "a", prevVerified: false, next: "b", owner: "a", hasQueue: true }), { ...NOTHING, remember: true, wipe: "all", dropDeviceData: true });
// One user straight to another who already owns the device data (can't really happen; still a full wipe of the query cache).
assert.deepEqual(plan({ prev: "a", next: "b", owner: "b" }), { ...NOTHING, remember: true, wipe: "all" });

// --- Signing out by hand: saved data and the queue go; the device stops going by this coach.
assert.deepEqual(plan({ prev: "a", next: null, owner: "a", explicitSignOut: true, hasQueue: true }), { ...NOTHING, forgetHint: true, wipe: "all" });

// --- The server says the sign-in is gone (it ran out while offline): saved data goes, waiting saves stay.
{
  const p = plan({ prev: "a", prevVerified: false, next: null, owner: "a", hasQueue: true });
  assert.deepEqual(p, { ...NOTHING, forgetHint: true, wipe: "data" });
  assert.equal(p.replay, false, "nothing is sent while nobody is signed in");
}
// ...then the SAME coach signs in: their saves go out, and they are not moved to their default team first
// (the saves were made on the team they were working on).
assert.deepEqual(plan({ prev: null, next: "a", owner: "a", hasQueue: true }), { ...NOTHING, remember: true, wipe: "data", replay: true });
// ...or a DIFFERENT coach signs in: A's saves and data are dropped, never sent as B.
{
  const p = plan({ prev: null, next: "b", owner: "a", hasQueue: true });
  assert.deepEqual(p, { ...NOTHING, remember: true, wipe: "all", dropDeviceData: true, resetTeam: true });
  assert.equal(p.replay, false);
}

// --- An ordinary sign-in is exactly what it was: default team, everything wiped.
const fresh = { ...NOTHING, remember: true, wipe: "all" as const, resetTeam: true };
assert.deepEqual(plan({ prev: null, next: "a", owner: "a", hasQueue: false }), fresh);
assert.deepEqual(plan({ prev: null, next: "a", owner: null, hasQueue: false }), fresh);
// Whose waiting saves these are isn't known (noted before this version): they are not replayed as part of sign-in.
assert.deepEqual(plan({ prev: null, next: "a", owner: null, hasQueue: true }), fresh);

// --- Opened with no connection and nobody to go by; then the server answers.
// The owner of what's here was signed in all along: not a new sign-in.
assert.deepEqual(plan({ prev: null, prevUnknown: true, next: "a", owner: "a" }), { ...NOTHING, remember: true, replay: true });
// Unknown owner (a device signed in before the app kept that note, first opened with no connection): what's here
// still goes, since it can't be told whose it is, but the coach is NOT sent to their default team. Nobody signed in.
assert.deepEqual(plan({ prev: null, prevUnknown: true, next: "a", owner: null }), { ...fresh, resetTeam: false });
assert.deepEqual(plan({ prev: null, prevUnknown: true, next: "a", owner: null, hasQueue: true }), { ...fresh, resetTeam: false });
// Someone else's: a new sign-in, as it always was.
assert.deepEqual(plan({ prev: null, prevUnknown: true, next: "b", owner: "a" }), { ...fresh, dropDeviceData: true });

// --- Nobody signed in, nothing changes.
assert.deepEqual(plan({ prev: undefined, next: null, owner: "a", hasQueue: true }), NOTHING);
assert.deepEqual(plan({ prev: null, next: null, owner: "a" }), NOTHING);

// --- The shared-device rule, over every combination: whenever the confirmed user is not the owner of what's on the
// device, the plan drops the saved data AND the waiting saves, and never sends them.
for (const prev of [undefined, null, "a", "b", "c"] as const) {
  for (const next of ["a", "b"]) {
    for (const owner of ["a", "b", "c"]) {
      for (const hasQueue of [true, false]) {
        for (const prevUnknown of [true, false]) {
          for (const prevVerified of [true, false]) {
            const p = plan({ prev, next, owner, hasQueue, prevUnknown, prevVerified });
            if (owner !== next) {
              assert.equal(p.wipe, "all", JSON.stringify({ prev, next, owner }));
              assert.equal(p.dropDeviceData, true, JSON.stringify({ prev, next, owner }));
              assert.equal(p.replay, false, JSON.stringify({ prev, next, owner }));
            }
            // And nothing is ever sent as part of a change to a different user.
            if (prev !== next && prev !== null && prev !== undefined) assert.equal(p.replay, false);
            assert.equal(p.remember, true);
          }
        }
      }
    }
  }
}
// Never a team switch except on a sign-in from the sign-in page.
for (const prev of [undefined, "a", "b"] as const) {
  for (const owner of [null, "a", "b"]) assert.equal(plan({ prev, next: "a", owner }).resetTeam, false);
}

console.log("session-change: ok");
