import assert from "node:assert/strict";
import { invitePreviewBody, type InviteStatus } from "../src/lib/invitePreview";

// GET /api/invites/:token: exactly which fields come back for each status.
const team = { teamName: "Testville Tigers", teamShortName: "Tigers" };
const expiresAt = new Date("2027-01-01T00:00:00Z");
const ownerUserId = "user_owner";
const base = { team, expiresAt, ownerUserId };
const plain = (status: InviteStatus) => ({ status, teamName: "Testville Tigers", teamShortName: "Tigers", expiresAt });

// Every status but "already_member": the team's name and the expiry, nothing else,
// even if a membership row were handed in by mistake.
for (const status of ["ok", "revoked", "expired", "accepted", "self"] as const) {
  for (const ownMembership of [null, undefined, { permission: "full" }]) {
    const body = invitePreviewBody({ ...base, status, ownMembership });
    assert.deepEqual(body, plain(status), status);
    assert.deepEqual(Object.keys(body).sort(), ["expiresAt", "status", "teamName", "teamShortName"], status);
    assert.equal("ownerUserId" in body, false, `${status}: someone who isn't on the team never sees ownerUserId`);
    assert.equal("permission" in body, false, status);
  }
}

// Already on the team: the team's id and the caller's own permission as well.
for (const permission of ["full", "partial", "upload", "view"]) {
  const body = invitePreviewBody({ ...base, status: "already_member", ownMembership: { permission } });
  assert.deepEqual(body, { ...plain("already_member"), ownerUserId, permission });
  assert.deepEqual(Object.keys(body).sort(), ["expiresAt", "ownerUserId", "permission", "status", "teamName", "teamShortName"]);
}

// "already_member" without the caller's own row (it can't happen in the route): still nothing extra.
assert.deepEqual(invitePreviewBody({ ...base, status: "already_member", ownMembership: null }), plain("already_member"));

// Only the permission is taken from the row: nothing else on it can leak.
const wide = { permission: "view", memberEmail: "someone@example.com", displayName: "Someone", id: 7 };
assert.deepEqual(invitePreviewBody({ ...base, status: "already_member", ownMembership: wide }), { ...plain("already_member"), ownerUserId, permission: "view" });

// A team with no name yet.
assert.deepEqual(invitePreviewBody({ ...base, team: { teamName: null, teamShortName: null }, status: "ok", ownMembership: null }), { status: "ok", teamName: null, teamShortName: null, expiresAt });

console.log("invite-preview: ok");
