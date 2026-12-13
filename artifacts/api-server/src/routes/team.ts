import { Router, type IRouter } from "express";
import { canUseTeam, signInTeam } from "../lib/signInTeam";
import { and, desc, eq, inArray, isNull, gt } from "drizzle-orm";
import {
  parseIfMatch,
  rejectBadIfMatch,
  sendConflict,
  versionedUpdate,
} from "../lib/concurrency";
import { z } from "zod";
import crypto from "node:crypto";
import { getAccount, getAccountsLite } from "../lib/accounts";
import {
  db,
  teamMembershipsTable,
  teamInvitesTable,
  teamSettingsTable,
  userActiveTeamTable,
  playersTable,
  gamesTable,
  lineupConstraintsTable,
  practicesTable,
  tournamentsTable,
  aiAssistantQuestionsTable,
  aiUsageLogTable,
  pushSubscriptionsTable,
  ensureOwnerMembership,
  isPermissionTier,
  DEFAULT_TEAM_NAME,
  DEFAULT_TEAM_SHORT_NAME,
  type PermissionTier,
} from "@workspace/db";
import { assertPermission, getUserPermission, isMasterAdmin, isTeamOwnerUser } from "../lib/permissions";
import { landingAfterAccept, type OwnedTeamFacts } from "../lib/inviteLanding";
import { invitePreviewBody, type InviteStatus } from "../lib/invitePreview";

const router: IRouter = Router();

const INVITE_TTL_DAYS = 7;
const TOKEN_BYTES = 24; // → 32 base64url chars

function generateToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString("base64url");
}

/**
 * Look up team_settings rows for a list of owner ids and return a
 * `{ ownerUserId → { teamName, teamShortName, archivedAt } }` map.
 * Owners with no row yet (haven't customized branding) appear with the
 * default labels and `archivedAt: null` so the UI never shows blanks.
 */
async function fetchTeamLabels(
  ownerUserIds: string[],
): Promise<Record<string, { teamName: string; teamShortName: string; archivedAt: Date | null }>> {
  const map: Record<string, { teamName: string; teamShortName: string; archivedAt: Date | null }> = {};
  for (const id of ownerUserIds) {
    map[id] = {
      teamName: DEFAULT_TEAM_NAME,
      teamShortName: DEFAULT_TEAM_SHORT_NAME,
      archivedAt: null,
    };
  }
  if (ownerUserIds.length === 0) return map;
  const rows = await db
    .select({
      userId: teamSettingsTable.userId,
      teamName: teamSettingsTable.teamName,
      teamShortName: teamSettingsTable.teamShortName,
      archivedAt: teamSettingsTable.archivedAt,
    })
    .from(teamSettingsTable)
    .where(inArray(teamSettingsTable.userId, ownerUserIds));
  for (const r of rows) {
    map[r.userId] = { teamName: r.teamName, teamShortName: r.teamShortName, archivedAt: r.archivedAt };
  }
  return map;
}

/**
 * GET /api/team/context — all data the client needs to show the team
 * switcher and the "Coaches" UI on Settings:
 *   - which team the user is currently acting on
 *   - whether they own that team
 *   - the user's own team (always available)
 *   - any other teams they belong to as a coach
 */
router.get("/team/context", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const ownerUserId = req.ownerUserId!;

  // Idempotently make sure the user has an owner-row in their OWN team
  // so subsequent profile reads/writes have something to update. We do
  // this here (vs in resolveTeamContext) because /team/context is loaded
  // once at app start, not on every API request — keeps the hot path
  // free of the extra SELECT/INSERT round trip.
  let ownerEmail: string | null = null;
  try {
    ownerEmail = (await getAccount(userId))?.email ?? null;
  } catch (err) {
    req.log.warn({ err }, "Failed to look up owner email");
  }
  await ensureOwnerMembership(userId, ownerEmail);

  // Look up the calling user's profile row for the ACTIVE team. For
  // owners on their own team this is the just-ensured owner-row; for
  // assistant coaches it's their member-row created at invite-accept.
  // Master admins switched into a foreign team won't have a row at all
  // — synthesize a 'full' tier so the UI doesn't think they're locked
  // out.
  const [profileRow] = await db
    .select()
    .from(teamMembershipsTable)
    .where(
      and(
        eq(teamMembershipsTable.ownerUserId, ownerUserId),
        eq(teamMembershipsTable.memberUserId, userId),
      ),
    );

  const adminBypass = !profileRow && isMasterAdmin(userId);
  const permission: PermissionTier = profileRow
    ? (isPermissionTier(profileRow.permission) ? profileRow.permission : "view")
    : adminBypass
      ? "full"
      : "view";
  const displayName = profileRow?.displayName ?? null;
  const role = profileRow?.role ?? null;
  // Owner-row counts as profile-complete only when displayName is set;
  // master-admin bypass is implicitly complete (they don't get prompted).
  const profileComplete = adminBypass
    ? true
    : !!displayName && displayName.trim().length >= 2;

  // ALL memberships for this user, split into teams they own (their
  // personal team + any additional teams created via POST /api/teams)
  // vs teams they joined as an assistant coach.
  const memberships = await db
    .select({
      ownerUserId: teamMembershipsTable.ownerUserId,
      isOwner: teamMembershipsTable.isOwner,
    })
    .from(teamMembershipsTable)
    .where(eq(teamMembershipsTable.memberUserId, userId));

  const extraOwnedIds = memberships
    .filter((m) => m.isOwner && m.ownerUserId !== userId)
    .map((m) => m.ownerUserId);
  const otherOwnerIds = memberships
    .filter((m) => !m.isOwner)
    .map((m) => m.ownerUserId);
  const allOwnerIds = Array.from(
    new Set([userId, ...extraOwnedIds, ...otherOwnerIds]),
  );
  const labels = await fetchTeamLabels(allOwnerIds);
  const toSummary = (oid: string) => ({
    ownerUserId: oid,
    teamName: labels[oid]!.teamName,
    teamShortName: labels[oid]!.teamShortName,
  });

  // Sticky "land here on sign-in" pointer — separate from the ephemeral
  // active team above. Read alongside the active-team row rather than
  // as its own request since both live on the same user_active_team row.
  const [activeRow] = await db
    .select({ defaultOwnerUserId: userActiveTeamTable.defaultOwnerUserId })
    .from(userActiveTeamTable)
    .where(eq(userActiveTeamTable.userId, userId));
  const defaultOwnerUserId = activeRow?.defaultOwnerUserId ?? null;

  // Archived teams are hidden from the main switcher grid but still
  // listed separately so the coach can find + unarchive them. Personal
  // teams are never archived (enforced at the archive endpoint), so this
  // split only ever pulls extra owned teams out of the main list.
  const ownedIdsInOrder = [userId, ...extraOwnedIds];
  const archivedOwnedIds = ownedIdsInOrder.filter((oid) => labels[oid]!.archivedAt != null);
  const activeOwnedIds = ownedIdsInOrder.filter((oid) => labels[oid]!.archivedAt == null);

  res.json({
    userId,
    activeOwnerUserId: ownerUserId,
    defaultOwnerUserId,
    isOwner: userId === ownerUserId || profileRow?.isOwner === true,
    ownedTeam: toSummary(userId),
    // Personal team first, then additional owned teams by creation
    // order (membership id ascending is close enough — ids are serial).
    ownedTeams: activeOwnedIds.map(toSummary),
    archivedTeams: archivedOwnedIds.map(toSummary),
    memberOf: otherOwnerIds.map(toSummary),
    currentUser: {
      displayName,
      role,
      permission,
      profileComplete,
      isMasterAdmin: isMasterAdmin(userId),
    },
  });
});

/**
 * GET /api/teams/:ownerUserId/players — minimal roster listing for a
 * team the caller OWNS (not necessarily their currently-active team).
 * Powers the "clone roster from…" checklist on the create-team dialog,
 * where a coach needs to see e.g. their Summer team's players while
 * they're mid-flow creating a new Fall team. Any membership tier on the
 * source team is enough — this only reads the roster, it doesn't
 * change anything, and plenty of coaches run their real team as a
 * member (not the owner) of a team someone else's account created.
 */
router.get("/teams/:ownerUserId/players", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const sourceOwnerId = req.params.ownerUserId;

  if (!(await getUserPermission(userId, sourceOwnerId))) {
    res.status(403).json({ error: "Not a member of that team" });
    return;
  }

  const rows = await db
    .select({
      id: playersTable.id,
      name: playersTable.name,
      number: playersTable.number,
    })
    .from(playersTable)
    .where(
      and(
        eq(playersTable.userId, sourceOwnerId),
        isNull(playersTable.deletedAt),
        eq(playersTable.active, true),
      ),
    )
    .orderBy(playersTable.number, playersTable.name);

  res.json(rows);
});

const CreateTeamBody = z.object({
  teamName: z.string().trim().min(2, "Team name is too short").max(60),
  teamShortName: z.string().trim().min(1).max(20).optional(),
  // Optional roster clone: copy team_settings (branding, sport, batting
  // style, pitch defaults, field layout) and a chosen subset of players
  // from another team the caller belongs to (owner OR a regular member
  // — e.g. an assistant coach cloning the roster of a team someone
  // else's account owns) — e.g. a Fall roster that's mostly the same
  // kids as Summer, minus a couple who aren't playing. Depth
  // chart entries for the cloned players carry over too (remapped onto
  // the new player ids); players NOT selected are simply absent from the
  // new roster and the new depth chart, same as any player being removed.
  cloneFromOwnerUserId: z.string().min(1).optional(),
  playerIds: z.array(z.number().int()).optional(),
});

/**
 * POST /api/teams — create an ADDITIONAL team owned by the calling
 * user (e.g. a new season/year, or a second squad). The team gets a
 * synthetic scope key (`team_<uuid>`) that flows through the exact
 * same tenancy plumbing as a personal team:
 *   - team_settings row keyed by the synthetic id (name/branding)
 *   - team_memberships owner-row (isOwner = true, permission 'full')
 *     so resolveTeamContext + permission checks work unchanged
 *   - user_active_team pointer switched to the new team so the very
 *     next request scopes to it
 *
 * The creator's coach profile (displayName/role) is carried over from
 * their personal owner-row so they aren't re-prompted for their name.
 *
 * When `cloneFromOwnerUserId` is given (and the caller belongs to that
 * team, as owner or member), the new team also gets a copy of that
 * team's settings/branding and the selected players (by id) from its
 * roster, with the depth chart
 * remapped onto the newly-created player rows. Games, lineups, and
 * stats are intentionally NOT copied — a cloned team starts a fresh
 * season's history even when most of the roster carries over.
 */
router.post("/teams", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const parsed = CreateTeamBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid body" });
    return;
  }
  const teamName = parsed.data.teamName;
  const teamShortName =
    parsed.data.teamShortName?.trim() ||
    (teamName.split(/\s+/)[0] ?? DEFAULT_TEAM_SHORT_NAME).slice(0, 20);
  const cloneFromOwnerUserId = parsed.data.cloneFromOwnerUserId;

  if (cloneFromOwnerUserId && !(await getUserPermission(userId, cloneFromOwnerUserId))) {
    res.status(403).json({ error: "Not a member of the team you're cloning from" });
    return;
  }

  const teamKey = `team_${crypto.randomUUID()}`;

  // Carry the coach's profile over from their personal owner-row (if
  // they have one) so the new team doesn't re-prompt for display name.
  const [personalRow] = await db
    .select()
    .from(teamMembershipsTable)
    .where(
      and(
        eq(teamMembershipsTable.ownerUserId, userId),
        eq(teamMembershipsTable.memberUserId, userId),
      ),
    );

  // Source team_settings to clone branding/defaults from. Fetched
  // outside the transaction since it's read-only and only feeds the
  // insert below.
  const sourceSettings = cloneFromOwnerUserId
    ? (
        await db
          .select()
          .from(teamSettingsTable)
          .where(eq(teamSettingsTable.userId, cloneFromOwnerUserId))
      )[0]
    : undefined;

  const playerIdsToClone =
    cloneFromOwnerUserId && parsed.data.playerIds && parsed.data.playerIds.length > 0
      ? parsed.data.playerIds
      : [];

  let clonedPlayerCount = 0;

  await db.transaction(async (tx) => {
    // Depth chart is remapped onto the NEW player ids created below, so
    // it's computed after the player insert but written as part of the
    // same team_settings row.
    let depthChart: Record<string, number[]> = {};

    if (cloneFromOwnerUserId && playerIdsToClone.length > 0) {
      const sourcePlayers = await tx
        .select()
        .from(playersTable)
        .where(
          and(
            eq(playersTable.userId, cloneFromOwnerUserId),
            inArray(playersTable.id, playerIdsToClone),
            isNull(playersTable.deletedAt),
          ),
        );

      if (sourcePlayers.length > 0) {
        const inserted = await tx
          .insert(playersTable)
          .values(
            sourcePlayers.map((p) => ({
              userId: teamKey,
              name: p.name,
              firstName: p.firstName,
              lastName: p.lastName,
              number: p.number,
              eligiblePositions: p.eligiblePositions,
              preferredPositions: p.preferredPositions,
              canPitch: p.canPitch,
              active: p.active,
              notes: p.notes,
            })),
          )
          .returning({ id: playersTable.id });
        clonedPlayerCount = inserted.length;

        // sourcePlayers and `inserted` come from the same single
        // multi-row insert built off the same array, so they're in
        // the same order — safe to zip by index for the id map.
        const oldToNew = new Map<number, number>();
        sourcePlayers.forEach((p, i) => {
          const newId = inserted[i]?.id;
          if (newId != null) oldToNew.set(p.id, newId);
        });

        if (sourceSettings?.depthChart) {
          for (const [position, oldIds] of Object.entries(sourceSettings.depthChart)) {
            const remapped = oldIds
              .map((id) => oldToNew.get(id))
              .filter((id): id is number => id != null);
            if (remapped.length > 0) depthChart[position] = remapped;
          }
        }
      }
    }

    await tx.insert(teamSettingsTable).values({
      userId: teamKey,
      teamName,
      teamShortName,
      ...(sourceSettings
        ? {
            sport: sourceSettings.sport,
            battingStyle: sourceSettings.battingStyle,
            defaultDailyPitchMax: sourceSettings.defaultDailyPitchMax,
            defaultTournamentPitchMax: sourceSettings.defaultTournamentPitchMax,
            defaultRestTiers: sourceSettings.defaultRestTiers,
            activeFieldPositions: sourceSettings.activeFieldPositions,
            usesGameChanger: sourceSettings.usesGameChanger,
            usesTournaments: sourceSettings.usesTournaments,
            showSelectPositions: sourceSettings.showSelectPositions,
            primaryColor: sourceSettings.primaryColor,
            secondaryColor: sourceSettings.secondaryColor,
            // Cloning is a returning coach setting up a new season, not
            // a fresh signup — skip the onboarding wizard on the new team.
            onboardingCompletedAt: new Date(),
          }
        : {}),
      depthChart,
    });
    await tx.insert(teamMembershipsTable).values({
      ownerUserId: teamKey,
      memberUserId: userId,
      memberEmail: personalRow?.memberEmail ?? null,
      displayName: personalRow?.displayName ?? null,
      role: personalRow?.role ?? null,
      isOwner: true,
      permission: "full",
    });
    // A freshly created team becomes both the active AND default team —
    // for a coach setting up a new season this is exactly the team they
    // want to land on going forward, not whatever they were on before.
    // They can still explicitly re-default to another team afterward.
    await tx
      .insert(userActiveTeamTable)
      .values({ userId, activeOwnerUserId: teamKey, defaultOwnerUserId: teamKey })
      .onConflictDoUpdate({
        target: userActiveTeamTable.userId,
        set: { activeOwnerUserId: teamKey, defaultOwnerUserId: teamKey, updatedAt: new Date() },
      });
  });

  req.log.info({ teamKey, clonedFrom: cloneFromOwnerUserId, clonedPlayerCount }, "Created additional team");
  res.status(201).json({ ownerUserId: teamKey, teamName, teamShortName, clonedPlayerCount });
});

const ActiveBody = z.object({ ownerUserId: z.string().min(1) });

/**
 * POST /api/team/active — switch which team the user is currently on.
 * Validates that the target team is either the user's own or one they're
 * a member of. Persists to user_active_team so subsequent requests
 * resolve to the same scope.
 */
router.post("/team/active", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const parsed = ActiveBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ownerUserId required" });
    return;
  }
  const target = parsed.data.ownerUserId;

  if (target !== userId) {
    // Master admins can switch into ANY team without being a member
    // — that's the whole point of master admin (debug/support a team
    // without provisioning a coach row first).
    if (!isMasterAdmin(userId)) {
      const [m] = await db
        .select({ id: teamMembershipsTable.id })
        .from(teamMembershipsTable)
        .where(
          and(
            eq(teamMembershipsTable.ownerUserId, target),
            eq(teamMembershipsTable.memberUserId, userId),
          ),
        );
      if (!m) {
        res.status(403).json({ error: "Not a member of that team" });
        return;
      }
    }
  }

  await db
    .insert(userActiveTeamTable)
    .values({ userId, activeOwnerUserId: target })
    .onConflictDoUpdate({
      target: userActiveTeamTable.userId,
      set: { activeOwnerUserId: target, updatedAt: new Date() },
    });

  res.json({ activeOwnerUserId: target });
});

const DefaultTeamBody = z.object({ ownerUserId: z.string().min(1) });

/**
 * POST /api/team/default — mark a team as the one to land on when the
 * coach signs back in, independent of whatever team they're currently
 * viewing. Any team they belong to (owned or assisting) is a valid
 * target — an assistant coach might reasonably want their default to be
 * the head coach's team, not their own empty personal one.
 */
router.post("/team/default", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const parsed = DefaultTeamBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ownerUserId required" });
    return;
  }
  const target = parsed.data.ownerUserId;

  if (target !== userId && !isMasterAdmin(userId)) {
    const tier = await getUserPermission(userId, target);
    if (!tier) {
      res.status(403).json({ error: "Not a member of that team" });
      return;
    }
  }

  await db
    .insert(userActiveTeamTable)
    .values({ userId, activeOwnerUserId: userId, defaultOwnerUserId: target })
    .onConflictDoUpdate({
      target: userActiveTeamTable.userId,
      set: { defaultOwnerUserId: target, updatedAt: new Date() },
    });

  res.json({ defaultOwnerUserId: target });
});

/**
 * POST /api/team/reset-to-default — pick the team a coach lands on at
 * sign-in (lib/signInTeam): the team they were last using while they're
 * still on it; else their saved default if it still resolves; else their
 * personal team. (The name is historical: it used to always go to the
 * default, which sent team members back to their own empty team.) Called
 * by the client exactly once, right after it detects a genuine sign-in
 * (not just an app reload while already signed in) — see
 * `AuthQueryClientCacheInvalidator` in App.tsx.
 */
/** A team exists: it has settings, or someone's membership row on it (every team has its owner's). */
async function teamExists(ownerUserId: string): Promise<boolean> {
  const [settings] = await db
    .select({ userId: teamSettingsTable.userId })
    .from(teamSettingsTable)
    .where(eq(teamSettingsTable.userId, ownerUserId))
    .limit(1);
  if (settings) return true;
  const [member] = await db
    .select({ id: teamMembershipsTable.id })
    .from(teamMembershipsTable)
    .where(eq(teamMembershipsTable.ownerUserId, ownerUserId))
    .limit(1);
  return !!member;
}

router.post("/team/reset-to-default", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const [row] = await db
    .select({
      activeOwnerUserId: userActiveTeamTable.activeOwnerUserId,
      defaultOwnerUserId: userActiveTeamTable.defaultOwnerUserId,
    })
    .from(userActiveTeamTable)
    .where(eq(userActiveTeamTable.userId, userId));

  const target = await signInTeam({
    userId,
    active: row?.activeOwnerUserId,
    defaultTeam: row?.defaultOwnerUserId,
    canUse: (owner) =>
      canUseTeam({
        isMasterAdmin: isMasterAdmin(userId),
        membership: () => getUserPermission(userId, owner),
        exists: () => teamExists(owner),
      }),
  });

  await db
    .insert(userActiveTeamTable)
    .values({ userId, activeOwnerUserId: target })
    .onConflictDoUpdate({
      target: userActiveTeamTable.userId,
      set: { activeOwnerUserId: target, updatedAt: new Date() },
    });

  res.json({ activeOwnerUserId: target });
});

/**
 * POST /api/teams/:ownerUserId/archive — hide an owned team from the
 * "My Teams" grid without deleting anything. Only the owner can archive;
 * a coach's own personal team never can (it's the permanent fallback
 * scope). If the caller's OWN active or default pointer is this team,
 * bump them back to their personal team so they don't land on a hidden
 * team next time — other coaches on the team are left alone (they can
 * still use it if they're actively on it; it's just hidden from the
 * browse grid).
 */
router.post("/teams/:ownerUserId/archive", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const target = req.params.ownerUserId;

  if (target === userId) {
    res.status(400).json({ error: "Your personal team can't be archived" });
    return;
  }
  if (!(await isTeamOwnerUser(userId, target))) {
    res.status(403).json({ error: "Not an owner of that team" });
    return;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(teamSettingsTable)
      .set({ archivedAt: new Date() })
      .where(eq(teamSettingsTable.userId, target));

    const [row] = await tx
      .select()
      .from(userActiveTeamTable)
      .where(eq(userActiveTeamTable.userId, userId));
    if (row && (row.activeOwnerUserId === target || row.defaultOwnerUserId === target)) {
      await tx
        .update(userActiveTeamTable)
        .set({
          activeOwnerUserId: row.activeOwnerUserId === target ? userId : row.activeOwnerUserId,
          defaultOwnerUserId: row.defaultOwnerUserId === target ? null : row.defaultOwnerUserId,
          updatedAt: new Date(),
        })
        .where(eq(userActiveTeamTable.userId, userId));
    }
  });

  res.json({ archived: true });
});

/**
 * POST /api/teams/:ownerUserId/unarchive — bring an archived team back
 * into the "My Teams" grid. Data was never touched, so this is a pure
 * flag flip.
 */
router.post("/teams/:ownerUserId/unarchive", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const target = req.params.ownerUserId;

  if (!(await isTeamOwnerUser(userId, target))) {
    res.status(403).json({ error: "Not an owner of that team" });
    return;
  }

  await db
    .update(teamSettingsTable)
    .set({ archivedAt: null })
    .where(eq(teamSettingsTable.userId, target));

  res.json({ archived: false });
});

const DeleteTeamBody = z.object({ confirm: z.literal("DELETE") });

/**
 * DELETE /api/teams/:ownerUserId — PERMANENTLY erase a team: roster,
 * games, lineups, stats, practices, tournaments, invites, coach
 * memberships — everything scoped to this team's owner key. Gated
 * behind `{ confirm: "DELETE" }` in the body (mirrors the "delete all
 * manual batting stats" confirmation pattern) since there is no undo.
 *
 * Deliberately NOT touched: `user_preferences` and `idempotency_keys`
 * are keyed by the PERSON (raw Clerk userId), not the team scope, so
 * they're unrelated to this team's data. `tournament_networks` rows are
 * shared across coaches and outlive any single team's participation in
 * them — only this team's `tournament_network_members` rows go, via the
 * cascade off `tournaments`.
 *
 * Every table that has a hard FK to `games` or `players` with
 * `onDelete: cascade` (lineup entries/locks, pitch counts, batting
 * lines, batted-ball events, AI pinned assignments, historical
 * fielding, task dismissals, practice attendance) is cleaned up
 * automatically by deleting those two parent tables first — see the
 * schema audit in the PR description for the full dependency map.
 * `lineup_constraints.playerId` is nullable (team-wide constraints
 * aren't tied to one player), so it needs its own explicit delete.
 */
router.delete("/teams/:ownerUserId", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const target = req.params.ownerUserId;

  if (target === userId) {
    res.status(400).json({ error: "Your personal team can't be deleted" });
    return;
  }
  if (!(await isTeamOwnerUser(userId, target))) {
    res.status(403).json({ error: "Not an owner of that team" });
    return;
  }
  const parsed = DeleteTeamBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Confirmation required: send { confirm: "DELETE" }' });
    return;
  }

  await db.transaction(async (tx) => {
    await tx.delete(gamesTable).where(eq(gamesTable.userId, target));
    await tx.delete(playersTable).where(eq(playersTable.userId, target));
    await tx.delete(lineupConstraintsTable).where(eq(lineupConstraintsTable.userId, target));
    await tx.delete(practicesTable).where(eq(practicesTable.userId, target));
    await tx.delete(tournamentsTable).where(eq(tournamentsTable.userId, target));
    await tx.delete(aiAssistantQuestionsTable).where(eq(aiAssistantQuestionsTable.ownerUserId, target));
    await tx.delete(aiUsageLogTable).where(eq(aiUsageLogTable.ownerUserId, target));
    await tx.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.teamOwnerUserId, target));
    await tx.delete(teamInvitesTable).where(eq(teamInvitesTable.ownerUserId, target));
    await tx.delete(teamMembershipsTable).where(eq(teamMembershipsTable.ownerUserId, target));
    await tx.delete(teamSettingsTable).where(eq(teamSettingsTable.userId, target));

    // Courtesy cleanup for the caller's own pointer so their very next
    // request doesn't need to lazily self-heal through resolveTeamContext.
    // Other members pointing at the now-gone team self-heal on their next
    // request (stale-membership fallback) or next reset-to-default call.
    const [row] = await tx
      .select()
      .from(userActiveTeamTable)
      .where(eq(userActiveTeamTable.userId, userId));
    if (row && (row.activeOwnerUserId === target || row.defaultOwnerUserId === target)) {
      await tx
        .update(userActiveTeamTable)
        .set({
          activeOwnerUserId: row.activeOwnerUserId === target ? userId : row.activeOwnerUserId,
          defaultOwnerUserId: row.defaultOwnerUserId === target ? null : row.defaultOwnerUserId,
          updatedAt: new Date(),
        })
        .where(eq(userActiveTeamTable.userId, userId));
    }
  });

  req.log.info({ target }, "Deleted team");
  res.status(204).send();
});

/**
 * GET /api/team/invites — list all invites for the current team. Any
 * active coach on the team can see + manage invites (the user chose
 * "full co-owner access").
 */
router.get("/team/invites", async (req, res): Promise<void> => {
  const ownerUserId = req.ownerUserId!;
  const rows = await db
    .select()
    .from(teamInvitesTable)
    .where(eq(teamInvitesTable.ownerUserId, ownerUserId))
    .orderBy(desc(teamInvitesTable.createdAt));
  res.json(
    rows.map((r) => ({
      id: r.id,
      token: r.token,
      label: r.label,
      invitedEmail: r.invitedEmail,
      sentEmailAt: r.sentEmailAt,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      acceptedAt: r.acceptedAt,
      acceptedByUserId: r.acceptedByUserId,
    })),
  );
});

const CreateInviteBody = z.object({
  label: z.string().trim().max(60).optional(),
  // Optional email the invite is intended for. Stored for future
  // email-delivery; today the coach still copies the link manually.
  email: z.string().trim().email("Enter a valid email").max(120).optional(),
});

router.post("/team/invites", assertPermission("full"), async (req, res): Promise<void> => {
  const ownerUserId = req.ownerUserId!;
  const parsed = CreateInviteBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid body" });
    return;
  }
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(teamInvitesTable)
    .values({
      ownerUserId,
      token: generateToken(),
      label: parsed.data.label?.trim() || null,
      invitedEmail: parsed.data.email?.toLowerCase() || null,
      expiresAt,
    })
    .returning();
  res.status(201).json({
    id: row!.id,
    token: row!.token,
    label: row!.label,
    invitedEmail: row!.invitedEmail,
    sentEmailAt: row!.sentEmailAt,
    createdAt: row!.createdAt,
    expiresAt: row!.expiresAt,
    revokedAt: row!.revokedAt,
    acceptedAt: row!.acceptedAt,
  });
});

router.delete("/team/invites/:id", assertPermission("full"), async (req, res): Promise<void> => {
  const ownerUserId = req.ownerUserId!;
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db
    .update(teamInvitesTable)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(teamInvitesTable.id, id),
        eq(teamInvitesTable.ownerUserId, ownerUserId),
        // Only revoke pending invites — already-accepted ones aren't
        // useful to revoke here (use DELETE /team/members instead).
        isNull(teamInvitesTable.acceptedAt),
        isNull(teamInvitesTable.revokedAt),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: "Invite not found" });
    return;
  }
  res.sendStatus(204);
});

/**
 * GET /api/team/members — list ALL coaches on the current team
 * including the head coach (whose row is `isOwner = true`). Each row is
 * augmented with the member's email/name from their account for fallback
 * display when they haven't set their own `displayName`.
 *
 * Owner-row first (sorted by `isOwner desc`), then assistants by
 * join date so the head coach is always at the top of the list.
 */
router.get("/team/members", async (req, res): Promise<void> => {
  const ownerUserId = req.ownerUserId!;
  const rows = await db
    .select()
    .from(teamMembershipsTable)
    .where(eq(teamMembershipsTable.ownerUserId, ownerUserId))
    .orderBy(desc(teamMembershipsTable.isOwner), desc(teamMembershipsTable.joinedAt));

  const accounts = await getAccountsLite(rows.map((r) => r.memberUserId));
  const enriched = rows.map((r) => {
    const account = accounts.get(r.memberUserId);
    return {
      id: r.id,
      memberUserId: r.memberUserId,
      memberEmail: account?.email ?? r.memberEmail,
      memberName: account?.name ?? null,
      displayName: r.displayName,
      role: r.role,
      permission: isPermissionTier(r.permission) ? r.permission : "view",
      isOwner: r.isOwner,
      joinedAt: r.joinedAt,
    };
  });

  res.json(enriched);
});

const UpdateMemberBody = z.object({
  displayName: z.string().trim().min(2).max(40).nullable().optional(),
  role: z.string().trim().max(40).nullable().optional(),
  permission: z.enum(["full", "partial", "upload", "view"]).optional(),
});

/**
 * PATCH /api/team/members/:memberUserId — update a coach's per-team
 * profile + permission tier.
 *
 * Authorization rules:
 *   - Anyone on the team can edit THEIR OWN displayName/role.
 *   - Only the actual team owner can edit ANYONE'S permission tier.
 *   - The owner-row's permission is locked to 'full' (the head coach
 *     can't demote themselves).
 *   - Master admins acting in another team's context get owner powers.
 */
router.patch("/team/members/:memberUserId", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const ownerUserId = req.ownerUserId!;
  const memberUserId = req.params.memberUserId;
  if (!memberUserId) {
    res.status(400).json({ error: "memberUserId required" });
    return;
  }
  const ifm = parseIfMatch(req);
  if (!ifm.ok) {
    rejectBadIfMatch(res);
    return;
  }
  const parsed = UpdateMemberBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid body" });
    return;
  }
  const body = parsed.data;
  if (body.displayName === undefined && body.role === undefined && body.permission === undefined) {
    res.status(400).json({ error: "Nothing to update" });
    return;
  }

  const isSelf = memberUserId === userId;
  const callerIsOwner =
    (await isTeamOwnerUser(userId, ownerUserId)) || isMasterAdmin(userId);

  // Permission edits require owner-equivalent authority.
  if (body.permission !== undefined && !callerIsOwner) {
    res.status(403).json({ error: "Only the head coach can change permissions" });
    return;
  }

  // Profile edits (displayName/role) require either self OR owner.
  if (
    (body.displayName !== undefined || body.role !== undefined) &&
    !isSelf &&
    !callerIsOwner
  ) {
    res.status(403).json({ error: "You can only edit your own profile" });
    return;
  }

  // Find the existing row.
  const [existing] = await db
    .select()
    .from(teamMembershipsTable)
    .where(
      and(
        eq(teamMembershipsTable.ownerUserId, ownerUserId),
        eq(teamMembershipsTable.memberUserId, memberUserId),
      ),
    );
  if (!existing) {
    res.status(404).json({ error: "Coach not on this team" });
    return;
  }

  // Owner-row's permission is locked to 'full'.
  if (existing.isOwner && body.permission !== undefined && body.permission !== "full") {
    res.status(400).json({ error: "Head coach must keep full access" });
    return;
  }

  const updates: Partial<typeof teamMembershipsTable.$inferInsert> = {};
  if (body.displayName !== undefined) updates.displayName = body.displayName;
  if (body.role !== undefined) updates.role = body.role;
  if (body.permission !== undefined) updates.permission = body.permission;

  const result = await versionedUpdate(db, teamMembershipsTable, {
    set: updates,
    where: eq(teamMembershipsTable.id, existing.id),
    ifMatch: ifm.version,
  });
  if (result.kind === "conflict") {
    sendConflict(res, result.current);
    return;
  }
  if (result.kind === "missing") {
    res.status(404).json({ error: "Coach not on this team" });
    return;
  }

  const updated = result.row;
  res.json({
    id: updated.id,
    memberUserId: updated.memberUserId,
    displayName: updated.displayName,
    role: updated.role,
    permission: isPermissionTier(updated.permission) ? updated.permission : "view",
    isOwner: updated.isOwner,
  });
});

router.delete("/team/members/:memberUserId", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const ownerUserId = req.ownerUserId!;
  const memberUserId = req.params.memberUserId;
  if (!memberUserId) {
    res.status(400).json({ error: "memberUserId required" });
    return;
  }
  // Allow self-removal (a coach leaves the team) without an owner-tier
  // permission check; otherwise require 'full' access (head coach can
  // remove any other coach). Refuse to delete the owner-row entirely
  // — the head coach can't kick themselves off their own team. The
  // owner-row check must look at `isOwner` (not `memberUserId ===
  // ownerUserId`) because on additional teams the scope key is a
  // synthetic id, not the owner's userId.
  const [targetRow] = await db
    .select({ isOwner: teamMembershipsTable.isOwner })
    .from(teamMembershipsTable)
    .where(
      and(
        eq(teamMembershipsTable.ownerUserId, ownerUserId),
        eq(teamMembershipsTable.memberUserId, memberUserId),
      ),
    );
  if (targetRow?.isOwner) {
    res.status(400).json({ error: "Head coach can't be removed from their own team" });
    return;
  }
  if (memberUserId !== userId) {
    // Not self-removal — caller must have full access.
    const callerIsOwner =
      (await isTeamOwnerUser(userId, ownerUserId)) || isMasterAdmin(userId);
    if (!callerIsOwner) {
      const [callerRow] = await db
        .select({ permission: teamMembershipsTable.permission })
        .from(teamMembershipsTable)
        .where(
          and(
            eq(teamMembershipsTable.ownerUserId, ownerUserId),
            eq(teamMembershipsTable.memberUserId, userId),
          ),
        );
      if (!callerRow || callerRow.permission !== "full") {
        res.status(403).json({ error: "Only the head coach can remove other coaches" });
        return;
      }
    }
  }
  await db.transaction(async (tx) => {
    await tx
      .delete(teamMembershipsTable)
      .where(
        and(
          eq(teamMembershipsTable.ownerUserId, ownerUserId),
          eq(teamMembershipsTable.memberUserId, memberUserId),
        ),
      );
    // If the removed coach was actively switched into this team, drop
    // their pointer so their next request falls back to their own team.
    await tx
      .delete(userActiveTeamTable)
      .where(
        and(
          eq(userActiveTeamTable.userId, memberUserId),
          eq(userActiveTeamTable.activeOwnerUserId, ownerUserId),
        ),
      );
  });
  res.sendStatus(204);
});

/**
 * GET /api/invites/:token — preview an invite before accepting. Auth
 * required (the user must sign in first), but the response is benign
 * even for already-consumed tokens so the join page can render an
 * informative error.
 */
router.get("/invites/:token", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const token = req.params.token ?? "";
  const [invite] = await db
    .select()
    .from(teamInvitesTable)
    .where(eq(teamInvitesTable.token, token));
  if (!invite) {
    res.status(404).json({ error: "Invite not found" });
    return;
  }

  const labels = await fetchTeamLabels([invite.ownerUserId]);
  const team = labels[invite.ownerUserId]!;

  let status: InviteStatus = "ok";
  // The caller's own row on that team, read only to tell them they're already on it.
  let ownMembership: { permission: string } | null = null;
  if (invite.revokedAt) status = "revoked";
  else if (invite.acceptedAt) status = "accepted";
  else if (invite.expiresAt.getTime() < Date.now()) status = "expired";
  else if (await isTeamOwnerUser(userId, invite.ownerUserId)) status = "self";
  else {
    const [m] = await db
      .select({ id: teamMembershipsTable.id, permission: teamMembershipsTable.permission })
      .from(teamMembershipsTable)
      .where(
        and(
          eq(teamMembershipsTable.ownerUserId, invite.ownerUserId),
          eq(teamMembershipsTable.memberUserId, userId),
        ),
      );
    if (m) {
      status = "already_member";
      ownMembership = { permission: m.permission };
    }
  }

  res.json(invitePreviewBody({ status, team, expiresAt: invite.expiresAt, ownerUserId: invite.ownerUserId, ownMembership }));
});

/**
 * POST /api/invites/:token/accept — atomically claim the invite,
 * register the membership, and switch the user's active team to the
 * invited one. All checks + writes happen inside a single transaction so
 * a race between two clicks can't double-consume.
 */
router.post("/invites/:token/accept", async (req, res): Promise<void> => {
  const userId = req.userId!;
  const token = req.params.token ?? "";

  // Fetch the invitee's email opportunistically so we can show a label
  // in the Coaches list.
  let memberEmail: string | null = null;
  try {
    memberEmail = (await getAccount(userId))?.email ?? null;
  } catch {
    // Non-fatal — we'll fall back to userId for display.
  }

  // Where the coach lands afterwards (see lib/inviteLanding.ts): a coach
  // with a team of their own, or already working on another team, stays
  // put; someone with only the untouched default team goes to the team
  // they were invited to.
  const activeBefore = req.ownerUserId ?? userId;
  const landing = landingAfterAccept({
    onPersonalTeam: activeBefore === userId,
    owned: await ownedTeamFacts(userId),
    defaultTeamName: DEFAULT_TEAM_NAME,
  });

  const result = await db.transaction(async (tx) => {
    // Re-read inside the transaction so we get a row lock for the update.
    const [invite] = await tx
      .select()
      .from(teamInvitesTable)
      .where(eq(teamInvitesTable.token, token));
    if (!invite) return { ok: false as const, status: 404, error: "Invite not found" };
    if (invite.revokedAt) return { ok: false as const, status: 410, error: "Invite revoked" };
    if (invite.acceptedAt) return { ok: false as const, status: 410, error: "Invite already used" };
    if (invite.expiresAt.getTime() < Date.now())
      return { ok: false as const, status: 410, error: "Invite expired" };
    if (await isTeamOwnerUser(userId, invite.ownerUserId))
      return {
        ok: false as const,
        status: 400,
        error: "You can't invite yourself to your own team",
      };

    // STEP 1 — Consume the invite first with a guarded UPDATE. Critical:
    // we must do this BEFORE inserting the membership row, otherwise two
    // concurrent accepts (different users) would each pass the SELECT
    // check above and each insert a membership (different unique keys),
    // and only the guarded UPDATE would gate. Returning {ok:false} after
    // the membership insert does NOT roll back the transaction — the
    // loser would still end up as a member. Putting the guarded UPDATE
    // first means the losing request performs zero writes before bailing.
    const stamped = await tx
      .update(teamInvitesTable)
      .set({ acceptedAt: new Date(), acceptedByUserId: userId })
      .where(
        and(
          eq(teamInvitesTable.id, invite.id),
          isNull(teamInvitesTable.acceptedAt),
          isNull(teamInvitesTable.revokedAt),
          gt(teamInvitesTable.expiresAt, new Date()),
        ),
      )
      .returning({ id: teamInvitesTable.id });
    if (stamped.length === 0) {
      return { ok: false as const, status: 410, error: "Invite already used" };
    }

    // STEP 2 — Now (and only now) record the membership. New coaches
    // start at 'view' tier so they can browse the team safely; the head
    // coach upgrades them from the Coaches card. No-op if the user was
    // already a member from a previous accepted invite (we explicitly
    // do NOT re-grant tier on re-acceptance).
    await tx
      .insert(teamMembershipsTable)
      .values({
        ownerUserId: invite.ownerUserId,
        memberUserId: userId,
        memberEmail,
        permission: "view",
        isOwner: false,
      })
      .onConflictDoNothing({
        target: [teamMembershipsTable.ownerUserId, teamMembershipsTable.memberUserId],
      });

    // Only someone with no team of their own is switched to the
    // just-joined team. The default ("land here on sign-in") team is
    // never touched.
    if (landing === "switch") {
      await tx
        .insert(userActiveTeamTable)
        .values({ userId, activeOwnerUserId: invite.ownerUserId })
        .onConflictDoUpdate({
          target: userActiveTeamTable.userId,
          set: { activeOwnerUserId: invite.ownerUserId, updatedAt: new Date() },
        });
    }

    return {
      ok: true as const,
      ownerUserId: invite.ownerUserId,
    };
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  const switched = landing === "switch";
  const activeNow = switched ? result.ownerUserId : activeBefore;
  // What they can really do on the joined team. Usually 'view', but a
  // coach who was already a member keeps the tier the head coach gave.
  const [membership] = await db
    .select({ permission: teamMembershipsTable.permission })
    .from(teamMembershipsTable)
    .where(
      and(
        eq(teamMembershipsTable.ownerUserId, result.ownerUserId),
        eq(teamMembershipsTable.memberUserId, userId),
      ),
    );
  const labels = await fetchTeamLabels([result.ownerUserId, activeNow]);
  res.json({
    ownerUserId: result.ownerUserId,
    teamName: labels[result.ownerUserId]!.teamName,
    teamShortName: labels[result.ownerUserId]!.teamShortName,
    permission: isPermissionTier(membership?.permission) ? membership.permission : "view",
    // False when the coach was kept on the team they were already on;
    // `activeTeam` is the team they're on now, so the page can say so.
    switched,
    activeTeam: {
      ownerUserId: activeNow,
      teamName: labels[activeNow]!.teamName,
      teamShortName: labels[activeNow]!.teamShortName,
    },
  });
});

/**
 * What the coach has made of each team they own: their personal team
 * (owner id = their own id) and any extra teams they created.
 */
async function ownedTeamFacts(userId: string): Promise<OwnedTeamFacts[]> {
  const extra = await db
    .select({ ownerUserId: teamMembershipsTable.ownerUserId })
    .from(teamMembershipsTable)
    .where(and(eq(teamMembershipsTable.memberUserId, userId), eq(teamMembershipsTable.isOwner, true)));
  const ownerIds = Array.from(new Set([userId, ...extra.map((m) => m.ownerUserId)]));
  const settings = await db
    .select({
      userId: teamSettingsTable.userId,
      teamName: teamSettingsTable.teamName,
      onboardingCompletedAt: teamSettingsTable.onboardingCompletedAt,
    })
    .from(teamSettingsTable)
    .where(inArray(teamSettingsTable.userId, ownerIds));
  return Promise.all(
    ownerIds.map(async (ownerId) => {
      const row = settings.find((r) => r.userId === ownerId);
      // "Any at all" is all the rule needs, so one row is enough.
      const [player] = await db
        .select({ id: playersTable.id })
        .from(playersTable)
        .where(and(eq(playersTable.userId, ownerId), isNull(playersTable.deletedAt)))
        .limit(1);
      const [game] = await db
        .select({ id: gamesTable.id })
        .from(gamesTable)
        .where(eq(gamesTable.userId, ownerId))
        .limit(1);
      return {
        teamName: row?.teamName ?? null,
        setupFinished: !!row?.onboardingCompletedAt,
        players: player ? 1 : 0,
        games: game ? 1 : 0,
      };
    }),
  );
}

export default router;
