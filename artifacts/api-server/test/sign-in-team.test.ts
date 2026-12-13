import assert from "node:assert/strict";
import { canUseTeam, signInTeam } from "../src/lib/signInTeam";

const me = "usr_me";
const on = (...teams: string[]) => async (t: string) => teams.includes(t);

// A team member signs in again: stays on the team they were using (was: sent to their own team).
assert.equal(await signInTeam({ userId: me, active: "usr_head", defaultTeam: null, canUse: on("usr_head") }), "usr_head");
// ...even when another team is marked default: the last team wins while they're on it.
assert.equal(await signInTeam({ userId: me, active: "usr_head", defaultTeam: "usr_other", canUse: on("usr_head", "usr_other") }), "usr_head");
// Their own team as the last team stays too.
assert.equal(await signInTeam({ userId: me, active: me, defaultTeam: "usr_head", canUse: on("usr_head") }), me);
// Removed from the last team: their default, if they're still on it.
assert.equal(await signInTeam({ userId: me, active: "usr_gone", defaultTeam: "usr_head", canUse: on("usr_head") }), "usr_head");
// Removed from both: their own team.
assert.equal(await signInTeam({ userId: me, active: "usr_gone", defaultTeam: "usr_gone2", canUse: on() }), me);
// No last team (first sign-in): default, else own.
assert.equal(await signInTeam({ userId: me, active: null, defaultTeam: "usr_head", canUse: on("usr_head") }), "usr_head");
assert.equal(await signInTeam({ userId: me, active: undefined, defaultTeam: undefined, canUse: on() }), me);
// Own team never needs a membership lookup.
assert.equal(await signInTeam({ userId: me, active: me, defaultTeam: null, canUse: async () => { throw new Error("not asked"); } }), me);
// Master admin (Auditor 4): any team that exists, but not a team id that doesn't (or was deleted): then the
// default, else their own team, as for a coach removed from a team.
const admin = (existing: string[]) => (t: string) =>
  canUseTeam({ isMasterAdmin: true, membership: async () => null, exists: async () => existing.includes(t) });
assert.equal(await admin(["usr_any"])("usr_any"), true, "no membership needed");
assert.equal(await admin([])("usr_nosuch"), false);
assert.equal(await signInTeam({ userId: me, active: "usr_nosuch", defaultTeam: null, canUse: admin([]) }), me);
assert.equal(await signInTeam({ userId: me, active: "usr_nosuch", defaultTeam: "usr_any", canUse: admin(["usr_any"]) }), "usr_any");
assert.equal(await signInTeam({ userId: me, active: "usr_any", defaultTeam: null, canUse: admin(["usr_any"]) }), "usr_any");
// Not a master admin: a membership, as before (existence isn't asked).
const coach = (member: boolean) => (t: string) =>
  canUseTeam({ isMasterAdmin: false, membership: async () => (member ? "view" : null), exists: async () => { throw new Error("not asked"); } });
assert.equal(await coach(true)("usr_head"), true);
assert.equal(await coach(false)("usr_head"), false);
console.log("sign-in-team: ok");
