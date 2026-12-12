/**
 * Words for the page a coach sees right after accepting an invite.
 * Kept apart from the page so the wording can be tested.
 */

export type InviteAccess = "full" | "partial" | "upload" | "view";

/** Teams made before this date never get sent through the setup wizard. */
export const WIZARD_REENABLE_AT = new Date("2026-05-07T00:00:00Z").getTime();

/**
 * True when the app will keep sending this team's coach to the setup
 * wizard: setup isn't finished (or skipped) and the team is new enough
 * to have one. The wizard has no team menu, so such a coach can't
 * switch teams from it.
 */
export function stillInSetup(team: { onboardingCompletedAt: string | null; createdAt: string | null }): boolean {
  const createdAtMs = team.createdAt ? new Date(team.createdAt).getTime() : 0;
  return !team.onboardingCompletedAt && Number.isFinite(createdAtMs) && createdAtMs >= WIZARD_REENABLE_AT;
}

/**
 * What the coach can do on the team they just joined. A new assistant
 * starts view-only, but someone who was already on the team keeps what
 * the head coach gave them, so this is never assumed.
 */
export function accessSentence(access: InviteAccess | undefined, where: "there" | "here"): string {
  switch (access) {
    case "full":
      return `You have full access ${where}.`;
    case "partial":
      return `You can edit lineups and games ${where}.`;
    case "upload":
      return `You can view the team and add box scores ${where}. The head coach can give you more.`;
    case "view":
      return `You have view-only access ${where} until the head coach gives you more.`;
    default:
      // An older server that doesn't say: promise nothing.
      return "The head coach decides what you can change.";
  }
}

/** The notice for a coach who was kept on a team of their own. */
export function teamAddedNotice(input: {
  joined: string;
  own: string;
  inSetup: boolean;
  access: InviteAccess | undefined;
}): string {
  const reach = input.inSetup
    ? `You're still setting up ${input.own}. Once you finish or skip setup, ${input.joined} will be in the team menu (tap the team name at the top of the app).`
    : `You're still on ${input.own}. To see ${input.joined}, switch teams from the team menu (tap the team name at the top of the app).`;
  return `${reach} ${accessSentence(input.access, "there")}`;
}

/**
 * The notice for a coach who opens an invite to a team they're already
 * on. `active`: that team is the one they have open. `canSwitch`: the
 * page knows which team it is and can offer a button to it.
 */
export function alreadyOnTeamNotice(input: {
  team: string;
  active: boolean;
  canSwitch: boolean;
  access: InviteAccess | undefined;
}): string {
  if (input.active) return `This invite is for ${input.team}, the team you have open. ${accessSentence(input.access, "here")}`;
  const reach = input.canSwitch
    ? `You don't need this invite: ${input.team} is already one of your teams.`
    : `You don't need this invite: ${input.team} is already one of your teams. To see it, switch teams from the team menu (tap the team name at the top of the app).`;
  return `${reach} ${accessSentence(input.access, "there")}`;
}
