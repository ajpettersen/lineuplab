import assert from "node:assert/strict";
import { accessSentence, alreadyOnTeamNotice, stillInSetup, teamAddedNotice, WIZARD_REENABLE_AT } from "../src/lib/invite-notice.ts";

const after = new Date(WIZARD_REENABLE_AT + 86_400_000).toISOString();
const before = new Date(WIZARD_REENABLE_AT - 86_400_000).toISOString();

// Who the app still sends to the setup wizard.
assert.equal(stillInSetup({ onboardingCompletedAt: null, createdAt: after }), true);
assert.equal(stillInSetup({ onboardingCompletedAt: after, createdAt: after }), false, "finished or skipped");
assert.equal(stillInSetup({ onboardingCompletedAt: null, createdAt: before }), false, "teams from before the wizard");
assert.equal(stillInSetup({ onboardingCompletedAt: null, createdAt: null }), false, "not known yet");
assert.equal(stillInSetup({ onboardingCompletedAt: null, createdAt: new Date(WIZARD_REENABLE_AT).toISOString() }), true);

// The access line says what the coach really has.
assert.equal(accessSentence("view", "there"), "You have view-only access there until the head coach gives you more.");
assert.equal(accessSentence("full", "there"), "You have full access there.");
assert.equal(accessSentence("partial", "here"), "You can edit lineups and games here.");
assert.match(accessSentence("upload", "there"), /add box scores there/);
for (const a of ["full", "partial", "upload"] as const) {
  assert.doesNotMatch(accessSentence(a, "there"), /view-only|read-only/, `${a} is not called view-only`);
}
assert.doesNotMatch(accessSentence(undefined, "there"), /view-only|read-only|full/, "unknown access promises nothing");

// A coach with a finished team is told to use the team menu now.
const settled = teamAddedNotice({ joined: "Testville Tigers", own: "Lakeside Hawks", inSetup: false, access: "view" });
assert.equal(
  settled,
  "You're still on Lakeside Hawks. To see Testville Tigers, switch teams from the team menu (tap the team name at the top of the app). You have view-only access there until the head coach gives you more.",
);

// A coach still in setup has no team menu yet, and is told when it appears.
const setup = teamAddedNotice({ joined: "Testville Tigers", own: "Northfield Owls", inSetup: true, access: "view" });
assert.match(setup, /^You're still setting up Northfield Owls\. Once you finish or skip setup, Testville Tigers will be in the team menu/);
assert.doesNotMatch(setup, /switch teams from the team menu/);

// Someone already on the team with more access isn't told view-only.
assert.match(teamAddedNotice({ joined: "A", own: "B", inSetup: false, access: "full" }), /You have full access there\.$/);

// Opening an invite to a team you're already on.
assert.equal(
  alreadyOnTeamNotice({ team: "Testville Tigers", active: false, canSwitch: true, access: "partial" }),
  "You don't need this invite: Testville Tigers is already one of your teams. You can edit lineups and games there.",
);
assert.equal(
  alreadyOnTeamNotice({ team: "Testville Tigers", active: true, canSwitch: true, access: "view" }),
  "This invite is for Testville Tigers, the team you have open. You have view-only access here until the head coach gives you more.",
);
// An older server doesn't say which team it is: point at the team menu, promise nothing.
const unknown = alreadyOnTeamNotice({ team: "Testville Tigers", active: false, canSwitch: false, access: undefined });
assert.match(unknown, /switch teams from the team menu \(tap the team name at the top of the app\)/);
assert.doesNotMatch(unknown, /view-only|full access|team switcher|header/);

console.log("invite-notice: ok");
