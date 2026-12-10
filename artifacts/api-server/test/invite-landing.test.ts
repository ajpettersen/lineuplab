import assert from "node:assert/strict";
import { hasOwnTeam, landingAfterAccept, noAccessMessage, type OwnedTeamFacts } from "../src/lib/inviteLanding";

const D = "My Team";
const untouched: OwnedTeamFacts = { teamName: D, setupFinished: false, players: 0, games: 0 };
const land = (owned: OwnedTeamFacts[], onPersonalTeam = true) => landingAfterAccept({ onPersonalTeam, owned, defaultTeamName: D });

// An invited helper with only the untouched default team goes to the team they were invited to.
assert.equal(land([untouched]), "switch");
assert.equal(land([{ ...untouched, teamName: null }]), "switch");
assert.equal(land([{ ...untouched, teamName: "  " }]), "switch");
assert.equal(land([]), "switch");

// A coach who has made anything of their own team stays on it.
assert.equal(land([{ ...untouched, setupFinished: true }]), "stay");
assert.equal(land([{ ...untouched, players: 1 }]), "stay");
assert.equal(land([{ ...untouched, games: 1 }]), "stay");
assert.equal(land([{ ...untouched, teamName: "Testville Tigers" }]), "stay");
// Partway through setup (team named, nothing else yet) still counts.
assert.equal(land([{ teamName: "Hawks", setupFinished: false, players: 0, games: 0 }]), "stay");
// A second team they created counts too, even with the personal one untouched.
assert.equal(land([untouched, { teamName: "Hawks 4A", setupFinished: false, players: 0, games: 0 }]), "stay");

// Already working on another team: stays there, whatever their own team looks like.
assert.equal(land([untouched], false), "stay");
assert.equal(land([{ ...untouched, players: 9 }], false), "stay");

assert.equal(hasOwnTeam([untouched], D), false);
assert.equal(hasOwnTeam([untouched, { ...untouched, players: 2 }], D), true);

// The view-only message names the team and says how to get back to their own.
assert.equal(
  noAccessMessage({ teamName: "Testville Tigers", needs: "full", has: "view", othersTeam: true }),
  "You're on Testville Tigers with view-only access, and this needs 'full' access. To work on your own team, switch teams from the team menu.",
);
assert.match(noAccessMessage({ teamName: null, needs: "partial", has: "view", othersTeam: true }), /^You're on this team with view-only access/);
assert.match(noAccessMessage({ teamName: "Tigers", needs: "full", has: "partial", othersTeam: true }), /with 'partial' access/);
// On a team they own (shouldn't happen, owners have full access) the old wording stays.
assert.equal(noAccessMessage({ teamName: "Hawks", needs: "full", has: "view", othersTeam: false }), "This action requires 'full' access. You have 'view' access.");

console.log("invite-landing: ok");
