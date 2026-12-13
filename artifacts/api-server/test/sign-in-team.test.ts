import assert from "node:assert/strict";
import { signInTeam } from "../src/lib/signInTeam";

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
console.log("sign-in-team: ok");
