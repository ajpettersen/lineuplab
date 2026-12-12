/**
 * What GET /api/invites/:token sends back, for each status.
 *
 * Everyone who can open the link gets the team's name and when the invite
 * expires, so the join page can say something useful. Only a caller who is
 * already on that team ("already_member") also gets the team's id
 * (ownerUserId) and their own permission on it, so the page can take them
 * to the team. That is the caller's own membership: never another member's
 * details, and never for any other status.
 */
export type InviteStatus = "ok" | "revoked" | "expired" | "accepted" | "self" | "already_member";

export interface InvitePreviewBody {
  status: InviteStatus;
  teamName: string | null;
  teamShortName: string | null;
  expiresAt: Date;
  /** Only with "already_member". */
  ownerUserId?: string;
  /** Only with "already_member": the caller's own permission on that team. */
  permission?: string;
}

export function invitePreviewBody(args: {
  status: InviteStatus;
  team: { teamName: string | null; teamShortName: string | null };
  expiresAt: Date;
  ownerUserId: string;
  /** The caller's own membership row on that team, when they have one. */
  ownMembership: { permission: string } | null | undefined;
}): InvitePreviewBody {
  const body: InvitePreviewBody = {
    status: args.status,
    teamName: args.team.teamName,
    teamShortName: args.team.teamShortName,
    expiresAt: args.expiresAt,
  };
  if (args.status === "already_member" && args.ownMembership) {
    body.ownerUserId = args.ownerUserId;
    body.permission = args.ownMembership.permission;
  }
  return body;
}
