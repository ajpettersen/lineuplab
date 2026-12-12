/**
 * The coach's role while the server can't be reached, and what the offline
 * banner tells them. Pure, so it can be tested (test/session-role.test.ts).
 */
export type Tier = "view" | "upload" | "partial" | "full";

export interface RoleFacts {
  /** The server has confirmed who is signed in. */
  verified: boolean;
  /** Who the app is going by. */
  userId: string | null;
  /** The saved team data on this device: whose it is, and that user's permission on the team. */
  saved: { userId: string; permission: Tier } | null;
  /** Saved data from before the app noted whose it is (shown view-only). */
  legacyFallback: boolean;
}

/**
 * The role comes from the team data, never from being offline: a view-only
 * member stays view-only. Without a connection it's taken from the saved
 * data only when that data is this coach's own. The server checks every
 * save again when it arrives, so this only decides which buttons show.
 */
export function roleTier(f: RoleFacts): Tier {
  if (f.legacyFallback || !f.saved) return "view";
  if (!f.verified && f.saved.userId !== f.userId) return "view";
  return f.saved.permission;
}

export interface BannerFacts {
  /** The browser says there's no connection. */
  offline: boolean;
  signedIn: boolean;
  verified: boolean;
  legacyFallback: boolean;
  tier: Tier;
}

/**
 * The sentence after "You're offline (showing data from N min ago)." Null: no
 * banner. It never says the sign-in expired: when the server HAS said the
 * sign-in is gone, the coach is on the sign-in page, not looking at a banner.
 */
export function offlineBannerNote(f: BannerFacts): { lead: "offline" | "unreachable"; note: string } | null {
  if (f.offline) {
    if (f.legacyFallback) return { lead: "offline", note: "This is view-only until you're back online." };
    return { lead: "offline", note: f.tier === "view" ? "" : "Changes will save when you're back." };
  }
  // The browser thinks it's connected but the server can't be reached (weak signal, wifi with no internet).
  if (f.signedIn && !f.verified) return { lead: "unreachable", note: f.tier === "view" ? "" : "Changes may not save until it's back." };
  return null;
}
