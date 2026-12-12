import { useTeamContext, type PermissionTier } from "./use-team-context";
import { useOfflineFallback } from "@/lib/offline-session";
import { useAuth } from "@/lib/auth";
import { roleTier } from "@/lib/session-role";

const RANK: Record<PermissionTier, number> = {
  view: 0,
  upload: 1,
  partial: 2,
  full: 3,
};

export interface PermissionState {
  /** Caller's tier on the active team. Defaults to 'view' while loading. */
  tier: PermissionTier;
  /** True if the caller is the actual head coach of the active team. */
  isOwner: boolean;
  /** True if the caller is in the master-admin allow-list. */
  isMasterAdmin: boolean;
  /** True while the team context query is still in-flight. */
  isLoading: boolean;
  /**
   * Tier-rank check — `can('partial')` returns true for partial AND
   * full. Use this to gate write controls.
   */
  can: (level: PermissionTier) => boolean;
}

/**
 * Single read-only view of "what is this user allowed to do on the
 * currently active team?" Hide write controls based on `can(level)`;
 * the server enforces the same contract independently so a stale UI
 * isn't a security risk — it just avoids dead clicks.
 */
export function usePermission(): PermissionState {
  const { data: ctx, isLoading } = useTeamContext();
  const offlineFallback = useOfflineFallback();
  const { userId, isVerified } = useAuth();
  // The role comes from the team data. With no connection that's the saved data, and only if it's this
  // coach's own (lib/session-role.ts): a view-only member stays view-only offline.
  const tier = roleTier({
    verified: isVerified,
    userId,
    saved: ctx ? { userId: ctx.userId, permission: ctx.currentUser?.permission ?? "view" } : null,
    legacyFallback: offlineFallback,
  });
  // Owner and admin extras follow the same rule: not from data that isn't this coach's own.
  const readOnly = offlineFallback || (!isVerified && !!ctx && ctx.userId !== userId);
  const required = RANK[tier];
  return {
    tier,
    isOwner: !readOnly && !!ctx?.isOwner,
    isMasterAdmin: !readOnly && !!ctx?.currentUser?.isMasterAdmin,
    isLoading,
    can: (level) => required >= RANK[level],
  };
}
