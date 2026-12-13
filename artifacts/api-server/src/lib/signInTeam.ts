/**
 * Which team a coach lands on when they sign in (POST /api/team/reset-to-default).
 *
 * The team they were last using stays, as long as they are still on it: signing in again must not move a
 * coach off a team they belong to (it used to send every team member back to their own, empty team). Only
 * when there is no last team, or they are no longer on it (removed, team deleted), do they go to their saved
 * default, and failing that to their own team.
 */
export async function signInTeam(c: {
  userId: string;
  /** The team they were last using, if any. */
  active: string | null | undefined;
  /** The team they marked as default, if any. */
  defaultTeam: string | null | undefined;
  /** Whether they may still use this team (their own always; else canUseTeam). */
  canUse: (ownerUserId: string) => Promise<boolean>;
}): Promise<string> {
  for (const team of [c.active, c.defaultTeam]) {
    if (!team) continue;
    if (team === c.userId || (await c.canUse(team))) return team;
  }
  return c.userId;
}

/**
 * Whether a coach may land on someone else's team at sign-in: a membership; or, for a master admin, any team
 * that exists. A master admin can switch to any team id, even one that doesn't exist (or was deleted); keeping
 * that at sign-in would land them on an empty, nameless team, so it must exist.
 */
export async function canUseTeam(c: {
  isMasterAdmin: boolean;
  /** Their membership on the team, if any. */
  membership: () => Promise<unknown>;
  /** The team exists (it has settings, or an owner row). */
  exists: () => Promise<boolean>;
}): Promise<boolean> {
  if (c.isMasterAdmin) return c.exists();
  return !!(await c.membership());
}
