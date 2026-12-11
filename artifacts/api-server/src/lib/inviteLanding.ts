/**
 * Which team a coach lands on after accepting an invite.
 *
 * Accepting used to always switch the coach to the team they were invited
 * to. A head coach with a team of their own then found their roster "gone"
 * (it was still there, on the team they'd been switched away from), could
 * no longer add players (view access on the other team), and never saw
 * their own setup again.
 *
 * Now:
 *  - a coach already working on some other team stays there;
 *  - a coach who has made something of their own team stays on it;
 *  - someone with only the untouched default team (an assistant or a
 *    parent helper who signed up through the invite link) is switched to
 *    the team they were invited to, as before.
 */

/** What we know about a team the coach owns. */
export interface OwnedTeamFacts {
  /** The team's name, or null when it was never saved. */
  teamName: string | null;
  /** True once the coach finished (or skipped out of) setup. */
  setupFinished: boolean;
  players: number;
  games: number;
}

/** True when the coach has done anything at all with a team they own. */
export function hasOwnTeam(owned: OwnedTeamFacts[], defaultTeamName: string): boolean {
  return owned.some((t) => {
    const name = (t.teamName ?? "").trim();
    const renamed = name !== "" && name !== defaultTeamName;
    return t.setupFinished || t.players > 0 || t.games > 0 || renamed;
  });
}

export function landingAfterAccept(input: {
  /** True when the coach's active team is their own personal team. */
  onPersonalTeam: boolean;
  /** Every team the coach owns: the personal one and any they created. */
  owned: OwnedTeamFacts[];
  defaultTeamName: string;
}): "stay" | "switch" {
  // Already on another team (one they created, or one they joined earlier):
  // nobody's current team changes under them.
  if (!input.onPersonalTeam) return "stay";
  return hasOwnTeam(input.owned, input.defaultTeamName) ? "stay" : "switch";
}

/** What a view-only coach is told when they try to change something. */
export function noAccessMessage(input: {
  teamName: string | null;
  needs: string;
  has: string;
  /** True when the team belongs to someone else. */
  othersTeam: boolean;
}): string {
  const team = (input.teamName ?? "").trim() || "this team";
  if (!input.othersTeam) return `This action requires '${input.needs}' access. You have '${input.has}' access.`;
  const access = input.has === "view" ? "view-only" : `'${input.has}'`;
  return `You're on ${team} with ${access} access, and this needs '${input.needs}' access. To work on your own team, switch teams from the team menu.`;
}
