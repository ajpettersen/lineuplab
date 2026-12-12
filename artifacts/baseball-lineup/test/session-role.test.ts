import assert from "node:assert/strict";
import { roleTier, offlineBannerNote, type Tier } from "../src/lib/session-role.ts";

const TIERS: Tier[] = ["view", "upload", "partial", "full"];

// Online, confirmed: the role is the team data's.
for (const permission of TIERS) {
  assert.equal(roleTier({ verified: true, userId: "a", saved: { userId: "a", permission }, legacyFallback: false }), permission);
}
// No connection, the saved data is this coach's own: the same role. A view-only member stays view-only.
for (const permission of TIERS) {
  assert.equal(roleTier({ verified: false, userId: "a", saved: { userId: "a", permission }, legacyFallback: false }), permission);
}
// No connection and the saved data is someone else's: no role is taken from it.
for (const permission of TIERS) {
  assert.equal(roleTier({ verified: false, userId: "a", saved: { userId: "b", permission }, legacyFallback: false }), "view");
  assert.equal(roleTier({ verified: false, userId: null, saved: { userId: "b", permission }, legacyFallback: false }), "view");
}
// No saved data, or saved data of an unknown owner: view-only.
assert.equal(roleTier({ verified: false, userId: "a", saved: null, legacyFallback: false }), "view");
assert.equal(roleTier({ verified: true, userId: "a", saved: null, legacyFallback: false }), "view");
assert.equal(roleTier({ verified: false, userId: null, saved: { userId: "a", permission: "full" }, legacyFallback: true }), "view");
// Offline never RAISES a role.
for (const permission of TIERS) {
  for (const verified of [true, false]) {
    for (const legacyFallback of [true, false]) {
      for (const savedUser of ["a", "b"]) {
        const tier = roleTier({ verified, userId: "a", saved: { userId: savedUser, permission }, legacyFallback });
        assert.ok(TIERS.indexOf(tier) <= TIERS.indexOf(permission));
      }
    }
  }
}

// The banner.
const b = (f: Partial<Parameters<typeof offlineBannerNote>[0]>) => offlineBannerNote({ offline: false, signedIn: true, verified: true, legacyFallback: false, tier: "full", ...f });
assert.equal(b({}), null, "online and confirmed: no banner");
assert.deepEqual(b({ offline: true, verified: false }), { lead: "offline", note: "Changes will save when you're back." });
// Went offline without a reload: the same words.
assert.deepEqual(b({ offline: true, verified: true }), { lead: "offline", note: "Changes will save when you're back." });
// A view-only member isn't promised saves.
assert.deepEqual(b({ offline: true, verified: false, tier: "view" }), { lead: "offline", note: "" });
assert.deepEqual(b({ offline: true, signedIn: false, verified: false, legacyFallback: true, tier: "view" }), { lead: "offline", note: "This is view-only until you're back online." });
assert.deepEqual(b({ verified: false }), { lead: "unreachable", note: "Changes may not save until it's back." });
assert.equal(b({ signedIn: false, verified: false }), null);
// It never says the sign-in expired, in any state.
for (const offline of [true, false]) for (const signedIn of [true, false]) for (const verified of [true, false]) for (const legacyFallback of [true, false]) for (const tier of TIERS) {
  const note = offlineBannerNote({ offline, signedIn, verified, legacyFallback, tier });
  assert.doesNotMatch(note?.note ?? "", /expire|sign.?in/i);
}

console.log("session-role: ok");
