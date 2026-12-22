import { randomUUID } from "node:crypto";
import { RUN_KEY, builtOnGoneGame, firstSaveOverGame, notStartedOverStarted, runOf, withoutRun } from "../lib/liveRun";
/** Advisory lock namespace for saves of a court display's live game (any fixed number unique in this app). */
const LIVE_SAVE_LOCK = 41_207;
import { Router, type IRouter } from "express";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  basketballGameLineupsTable,
  basketballGameStatsTable,
  basketballRotationSettingsTable,
  basketballLiveGamesTable,
  gamesTable,
  playersTable,
  teamSettingsTable,
  PERMISSION_RANK,
  type BasketballGameDay,
  type BasketballPlayerTags,
} from "@workspace/db";
import { assertPermission, gateWrites, getUserPermission } from "../lib/permissions";
import { filterOwnedPlayerIds, getOwnedGame } from "../lib/ownership";
import { basketsFrom } from "@workspace/scoring/basketball";
import { keepStoredStats } from "../lib/basketballStats";
import { basketballSeason } from "../lib/basketball-season";
import { handMinutesProblem, storedHandMinutes } from "../lib/basketballHandMinutes";
import { idempotent } from "../middlewares/idempotency";

// Basketball bench sheet: per-team rotation setup on top of the team's roster.
// Building the rotation for a game is lineup work, so assistant coaches with
// "partial" access can save it (same tier as game lineups).
const router: IRouter = Router();
router.use("/basketball-rotation", gateWrites("partial"));
router.use("/basketball-games", gateWrites("partial"));

const DEFAULTS = { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1 };

const BASKETBALL_CODES = new Set(["PG", "SG", "SF", "PF", "C"]);

/**
 * First guess at a player's tags from the positions the roster lists for them
 * (`preferredPositions`: PG/SG/SF/PF/C on a basketball team). Not
 * `eligiblePositions`, which the server always fills with baseball positions.
 */
export function defaultTags(preferredPositions: string[]): BasketballPlayerTags {
  const positions = preferredPositions.map((p) => p.toUpperCase()).filter((p) => BASKETBALL_CODES.has(p));
  const guardOnly = positions.length > 0 && positions.every((p) => p === "PG" || p === "SG");
  if (guardOnly) {
    const position = positions.length === 1 ? (positions[0] === "PG" ? "1" : "2") : null;
    return { role: "guard", big: false, position };
  }
  return { role: "front", big: positions.includes("C"), position: null };
}

// Position group keys across all layouts (see GROUP_LAYOUTS on the web side).
const ROLE_KEYS = ["guard", "front", "forward", "center", "perimeter", "big", "all"] as const;
const GROUP_LAYOUTS = ["guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const;

const TagsZ = z.object({
  role: z.enum(ROLE_KEYS),
  big: z.boolean(),
  /** Home spot, 1–5 (guards used to be the only ones with one, 1 or 2). */
  position: z.enum(["1", "2", "3", "4", "5"]).nullable(),
});

/**
 * The court spots each position group plays (GROUP_LAYOUTS on the web side;
 * Guards / Front is sized by the team's spot counts). A home spot outside the
 * player's own group isn't kept: it's what an older page sends for a player
 * who used to be a guard.
 */
function spotsOfRole(role: (typeof ROLE_KEYS)[number], guardSpots: number, frontSpots: number): number[] {
  const g = Math.min(5, Math.max(0, Math.floor(guardSpots)));
  const f = Math.min(5 - g, Math.max(0, Math.floor(frontSpots)));
  const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
  switch (role) {
    case "guard": return range(1, g);
    case "front": return range(g + 1, f);
    case "forward": return [3, 4];
    case "center": return [5];
    case "perimeter": return [1, 2, 3];
    case "big": return [4, 5];
    case "all": return [1, 2, 3, 4, 5];
  }
}

const BodyZ = z.object({
  halfMinutes: z.number().min(1).max(60),
  shiftMinutes: z.number().min(0.5).max(60),
  guardSpots: z.number().int().min(0).max(5),
  frontSpots: z.number().int().min(0).max(5),
  flexShifts: z.number().int().min(0).max(20),
  playerTags: z.record(z.string().regex(/^\d+$/), TagsZ),
  gameDay: z.object({
    absentIds: z.array(z.number().int().positive()).max(100),
    /** Starting order across all position groups. */
    order: z.array(z.number().int().positive()).max(100).optional(),
    // Older clients sent one order per Guards / Front queue.
    guardOrder: z.array(z.number().int().positive()).max(100).optional(),
    frontOrder: z.array(z.number().int().positive()).max(100).optional(),
  }),
})
  .refine((b) => b.shiftMinutes <= b.halfMinutes, { message: "Shift length can't be longer than a half." });

async function rosterFor(userId: string) {
  return db
    .select({
      id: playersTable.id,
      name: playersTable.name,
      number: playersTable.number,
      preferredPositions: playersTable.preferredPositions,
    })
    .from(playersTable)
    .where(and(eq(playersTable.userId, userId), isNull(playersTable.deletedAt), eq(playersTable.active, true)))
    .orderBy(asc(playersTable.name));
}

router.get("/basketball-rotation", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const [tier, roster, [saved]] = await Promise.all([
    getUserPermission(req.userId!, userId),
    rosterFor(userId),
    db.select().from(basketballRotationSettingsTable).where(eq(basketballRotationSettingsTable.userId, userId)),
  ]);
  const tags = saved?.playerTags ?? {};
  const known = new Set(roster.map((p) => p.id));
  const keep = (ids: number[]) => ids.filter((id) => known.has(id));
  const gameDay: BasketballGameDay = saved?.gameDay ?? { absentIds: [], guardOrder: [], frontOrder: [] };
  res.json({
    settings: saved
      ? {
          halfMinutes: saved.halfMinutes,
          shiftMinutes: saved.shiftMinutes,
          guardSpots: saved.guardSpots,
          frontSpots: saved.frontSpots,
          flexShifts: saved.flexShifts,
          groupLayout: saved.groupLayout,
        }
      : { ...DEFAULTS, groupLayout: "guards-front" },
    // Which half a player is in is for coaches, not parents with view access.
    // The hand-entry bookkeeping (which games, how long) is the server's own; the game's stats say "entered by hand".
    rules: {
      ...saved?.rules,
      handMinutes: undefined,
      handGameSec: undefined,
      ...(tier && PERMISSION_RANK[tier] >= PERMISSION_RANK.partial ? {} : { upperHalf: undefined }),
    },
    players: roster.map((p) => ({
      id: p.id,
      name: p.name,
      number: p.number,
      ...(tags[String(p.id)] ?? defaultTags(p.preferredPositions)),
      tagged: tags[String(p.id)] !== undefined,
    })),
    gameDay: {
      absentIds: keep(gameDay.absentIds),
      order: keep(gameDay.order ?? [...gameDay.guardOrder, ...gameDay.frontOrder]),
    },
    // Subs at a time for new game lineups; null = ask each time.
    defaultSubSize: saved ? saved.defaultSubSize : 2,
    saved: !!saved,
  });
});

// Settings → Rotation: how the five spots are grouped.
router.patch("/basketball-rotation/group-layout", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = z.object({ groupLayout: z.enum(GROUP_LAYOUTS) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Unknown position groups." });
    return;
  }
  const { groupLayout } = parsed.data;
  await db
    .insert(basketballRotationSettingsTable)
    .values({ userId, groupLayout, updatedAt: new Date() })
    .onConflictDoUpdate({ target: basketballRotationSettingsTable.userId, set: { groupLayout, updatedAt: new Date() } });
  res.json({ ok: true, groupLayout });
});

// Settings → Rotation: limits for Rebalance, halves or quarters, pairing
// rules. Each key replaces the saved one; null removes it (back to default).
const RulesPatchZ = z.object({
  maxOnSec: z.number().int().min(60).max(2400).nullable().optional(),
  maxBenchSec: z.number().int().min(60).max(2400).nullable().optional(),
  minShareGapSec: z.number().int().min(0).max(2400).nullable().optional(),
  keepGroupBalance: z.boolean().nullable().optional(),
  format: z.object({ periods: z.union([z.literal(2), z.literal(4)]), periodMinutes: z.number().min(1).max(30) }).nullable().optional(),
  // Team fouls for the bonus: one-and-one and double bonus a half, and the bonus a quarter.
  bonus: z
    .object({ oneAndOne: z.number().int().min(1).max(30), double: z.number().int().min(2).max(30), quarter: z.number().int().min(1).max(30) })
    .refine((b) => b.double > b.oneAndOne, { message: "Double bonus has to be more fouls than the one-and-one" })
    .nullable()
    .optional(),
  neverTogether: z.array(z.array(z.string().regex(/^\d+$/)).min(2).max(5)).max(20).nullable().optional(),
  atLeastOne: z
    .array(z.object({ label: z.string().trim().min(1).max(40), ids: z.array(z.string().regex(/^\d+$/)).min(1).max(15) }))
    .max(10)
    .nullable()
    .optional(),
  fairness: z
    .object({ minutes: z.number().int().min(50).max(90).nullable(), starts: z.number().int().min(50).max(90).nullable() })
    .nullable()
    .optional(),
  upperHalf: z.array(z.string().regex(/^\d+$/)).max(40).nullable().optional(),
  // The coach's fives: most shifts in a row on the bench (null = off).
  maxSitShifts: z.number().int().min(1).max(30).nullable().optional(),
});

router.patch("/basketball-rotation/rules", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = RulesPatchZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid rotation rules" });
    return;
  }
  // Read and write under one lock, so two saves at once (or a hand entry of
  // who played) can't undo each other's keys.
  const rules = await db.transaction(async (tx) => {
    await tx.insert(basketballRotationSettingsTable).values({ userId }).onConflictDoNothing();
    const [saved] = await tx
      .select({ rules: basketballRotationSettingsTable.rules })
      .from(basketballRotationSettingsTable)
      .where(eq(basketballRotationSettingsTable.userId, userId))
      .for("update");
    const next: Record<string, unknown> = { ...(saved?.rules ?? {}) };
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value === undefined) continue;
      if (value === null) delete next[key];
      else next[key] = value;
    }
    // Halves or quarters: the period length lives in half_minutes (one source of truth).
    const periodMinutes = parsed.data.format ? parsed.data.format.periodMinutes : undefined;
    await tx
      .update(basketballRotationSettingsTable)
      .set({ rules: next, updatedAt: new Date(), ...(periodMinutes !== undefined ? { halfMinutes: periodMinutes } : {}) })
      .where(eq(basketballRotationSettingsTable.userId, userId));
    return next;
  });
  res.json({ ok: true, rules });
});

// New Game, Edit Game or the court display: timeouts per team. `usual` makes it
// the team's usual rule; otherwise it's for this game only (null = the usual).
const TimeoutRuleZ = z.object({ count: z.number().int().min(1).max(10), per: z.enum(["half", "game"]) });

router.put("/basketball-games/:gameId/timeouts", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const parsed = z.object({ rule: TimeoutRuleZ.nullable(), usual: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Timeouts must be 1 to 10, per half or per game." });
    return;
  }
  const { rule, usual } = parsed.data;
  const rules = await db.transaction(async (tx) => {
    await tx.insert(basketballRotationSettingsTable).values({ userId }).onConflictDoNothing();
    const [saved] = await tx
      .select({ rules: basketballRotationSettingsTable.rules })
      .from(basketballRotationSettingsTable)
      .where(eq(basketballRotationSettingsTable.userId, userId))
      .for("update");
    const { timeouts, gameTimeouts, ...rest } = saved?.rules ?? {};
    const games = { ...gameTimeouts };
    delete games[String(gameId)];
    if (!usual && rule) games[String(gameId)] = rule;
    const nextUsual = usual ? rule : timeouts;
    const next = { ...rest, ...(nextUsual ? { timeouts: nextUsual } : {}), ...(Object.keys(games).length ? { gameTimeouts: games } : {}) };
    await tx
      .update(basketballRotationSettingsTable)
      .set({ rules: next, updatedAt: new Date() })
      .where(eq(basketballRotationSettingsTable.userId, userId));
    return next;
  });
  res.json({ ok: true, rules });
});

// Settings → Rotation: default subs at a time (1–5), or null to ask for each game.
router.patch("/basketball-rotation/default-sub-size", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = z.object({ defaultSubSize: z.number().int().min(1).max(5).nullable() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Subs at a time must be 1 to 5, or ask each time." });
    return;
  }
  const { defaultSubSize } = parsed.data;
  await db
    .insert(basketballRotationSettingsTable)
    .values({ userId, defaultSubSize, updatedAt: new Date() })
    .onConflictDoUpdate({ target: basketballRotationSettingsTable.userId, set: { defaultSubSize, updatedAt: new Date() } });
  res.json({ ok: true, defaultSubSize });
});

router.put("/basketball-rotation", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = BodyZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid bench sheet settings" });
    return;
  }
  const body = parsed.data;
  // Five on court. The two counts only matter (and only show) with Guards /
  // Front; under another layout a bad pair goes back to the usual 2 and 3.
  if (body.guardSpots + body.frontSpots !== 5) {
    const [saved] = await db
      .select({ groupLayout: basketballRotationSettingsTable.groupLayout })
      .from(basketballRotationSettingsTable)
      .where(eq(basketballRotationSettingsTable.userId, userId));
    if (!saved || saved.groupLayout === "guards-front") {
      res.status(400).json({ error: "Guard spots and front spots must add up to 5." });
      return;
    }
    body.guardSpots = DEFAULTS.guardSpots;
    body.frontSpots = DEFAULTS.frontSpots;
  }
  // Only keep ids that are on this team's roster.
  const known = new Set((await rosterFor(userId)).map((p) => p.id));
  const keep = (ids: number[]) => [...new Set(ids.filter((id) => known.has(id)))];
  const playerTags = Object.fromEntries(
    Object.entries(body.playerTags)
      .filter(([id]) => known.has(Number(id)))
      .map(([id, t]): [string, BasketballPlayerTags] => [
        id,
        {
          role: t.role,
          big: t.role === "front" && t.big,
          position: t.position && spotsOfRole(t.role, body.guardSpots, body.frontSpots).includes(Number(t.position)) ? t.position : null,
        },
      ]),
  );
  const values = {
    halfMinutes: body.halfMinutes,
    shiftMinutes: body.shiftMinutes,
    guardSpots: body.guardSpots,
    frontSpots: body.frontSpots,
    flexShifts: body.flexShifts,
    playerTags,
    gameDay: {
      absentIds: keep(body.gameDay.absentIds),
      order: keep(body.gameDay.order ?? [...(body.gameDay.guardOrder ?? []), ...(body.gameDay.frontOrder ?? [])]),
      guardOrder: [],
      frontOrder: [],
    },
    updatedAt: new Date(),
  };
  await db
    .insert(basketballRotationSettingsTable)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: basketballRotationSettingsTable.userId, set: values });
  res.json({ ok: true });
});

// ── Per-game starters and playing time (court display) ───────────────────

const LogEventZ = z.union([
  z.object({ kind: z.literal("lineup"), at: z.number().min(0).max(4 * 60 * 60), on: z.array(z.string().regex(/^\d+$/)).max(5) }),
  z.object({
    kind: z.literal("score").optional(),
    team: z.enum(["us", "them"]),
    pts: z.number().int().min(-10).max(10),
    half: z.number().int().min(1).max(8).optional(),
    at: z.number().min(0).max(4 * 60 * 60),
    on: z.array(z.string().regex(/^\d+$/)).max(5),
    /** Our player who scored, when the scorer said. */
    by: z.string().regex(/^\d+$/).optional(),
  }),
]);
const GameStatsZ = z.object({
  starterIds: z.array(z.number().int().positive()).max(15),
  playedSec: z.record(z.string().regex(/^\d+$/), z.number().min(0).max(4 * 60 * 60)),
  /** Lineup changes and scoring, for plus/minus by lineup. */
  log: z.array(LogEventZ).max(2000).optional(),
  /** Seconds since this was recorded (more than a moment when it's re-sent after a lost connection). */
  ageSec: z.number().min(0).max(60 * 24 * 60 * 60).optional(),
  /** Which live game these totals were recorded in (lib/liveRun.ts). Absent: not known, taken as before. */
  run: z.string().max(64).optional(),
});

function gameIdParam(raw: string | string[] | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// The court display saves as it goes, and re-sends after a lost connection.
// lib/basketballStats.ts decides when what's stored should be kept instead.
router.put("/basketball-games/:gameId/stats", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  const game = gameId ? await getOwnedGame(userId, gameId) : null;
  if (!gameId || !game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const parsed = GameStatsZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid game stats" });
    return;
  }
  const incoming = parsed.data;
  // Playing time from a game that was reset since (a device that hadn't caught up): refused with its live
  // save, so the season's minutes never hold the old game's, even for a moment.
  if (incoming.run) {
    const [liveRow] = await db
      .select({ state: basketballLiveGamesTable.state })
      .from(basketballLiveGamesTable)
      .where(and(eq(basketballLiveGamesTable.gameId, gameId), eq(basketballLiveGamesTable.userId, userId)));
    if (builtOnGoneGame({ exists: !!liveRow, stored: runOf(liveRow?.state), claimed: incoming.run })) {
      res.status(409).json({ error: "This game was reset on another device.", reset: true });
      return;
    }
  }
  const completed = game.status === "completed";
  // Whose players these are is read here, before any lock is taken: nothing inside the transaction
  // below may wait for a second connection from the pool (see lockTimeouts).
  const scorers = (incoming.log ?? []).flatMap((e) => ("by" in e && e.by ? [Number(e.by)] : []));
  const mentioned = [...new Set([...incoming.starterIds, ...Object.keys(incoming.playedSec).map(Number), ...scorers])];
  const owned = new Set(await filterOwnedPlayerIds(userId, mentioned));
  // Every query in here goes through `q`, the caller's own connection.
  const save = async (q: Db): Promise<{ ok: true } | { ok: false; kept: string }> => {
    const [existing] = await q
      .select({
        starterIds: basketballGameStatsTable.starterIds,
        playedSec: basketballGameStatsTable.playedSec,
        updatedAt: basketballGameStatsTable.updatedAt,
      })
      .from(basketballGameStatsTable)
      .where(and(eq(basketballGameStatsTable.gameId, gameId), eq(basketballGameStatsTable.userId, userId)));
    const kept = keepStoredStats({
      completed,
      gameDate: game.gameDate,
      stored: existing ?? null,
      incoming,
      ageSec: incoming.ageSec ?? null,
      now: new Date(),
    });
    if (kept) return { ok: false, kept };
    const values = {
      userId,
      starterIds: incoming.starterIds.filter((id) => owned.has(id)),
      playedSec: Object.fromEntries(
        Object.entries(incoming.playedSec)
          .filter(([id]) => owned.has(Number(id)))
          .map(([id, sec]) => [id, Math.round(sec)]),
      ),
      ...(incoming.log
        ? {
            scoreLog: incoming.log.map((e) => {
              const on = e.on.filter((id) => owned.has(Number(id)));
              if (!("by" in e)) return { ...e, on };
              const { by, ...rest } = e;
              return { ...rest, on, ...(by && owned.has(Number(by)) ? { by } : {}) };
            }) as unknown as (typeof basketballGameStatsTable.$inferInsert)["scoreLog"],
          }
        : {}),
      updatedAt: new Date(),
    };
    await q
      .insert(basketballGameStatsTable)
      .values({ gameId, ...values })
      .onConflictDoUpdate({ target: basketballGameStatsTable.gameId, set: values });
    return { ok: true };
  };
  if (!completed) {
    const result = await save(db);
    // A reopened game played on the court display is tracked from here on, not entered by hand.
    if (result.ok) await clearHandFlag(userId, gameId);
    res.json(result);
    return;
  }
  // A finished game: under the same lock as a hand entry of who played, so the two can't cross.
  // What the coach entered by hand for a finished game is the coach's own last word: a court
  // display's late save never replaces it (it can't be told from a stray run, and it would
  // change the season's minutes with nobody watching). And once a save from a court display
  // has landed, the hand route refuses (below), so tracked minutes are never overwritten.
  try {
    const result = await db.transaction(async (tx) => {
      await lockTimeouts(tx);
      const hand = await handEntry(tx, userId, gameId, true);
      if (hand.byHand) return { ok: false as const, kept: "final" };
      return save(tx);
    });
    res.json(result);
  } catch (err) {
    if (!gaveUpWaiting(err)) throw err;
    res.status(503).json({ error: BUSY });
  }
});

router.get("/basketball-games/:gameId/stats", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const [[row], roster, hand] = await Promise.all([
    db
      .select()
      .from(basketballGameStatsTable)
      .where(and(eq(basketballGameStatsTable.gameId, gameId), eq(basketballGameStatsTable.userId, userId))),
    rosterFor(userId),
    handEntry(db, userId, gameId),
  ]);
  if (!row) {
    res.json({ tracked: false, byHand: false, players: [] });
    return;
  }
  // The log also holds lineup changes, which have no points.
  const points = new Map<string, number>();
  for (const b of basketsFrom((row.scoreLog ?? []).map((e) => (e.pts ? e : { ...e, pts: 0 })))) if (b.by) points.set(b.by, (points.get(b.by) ?? 0) + b.pts);
  const players = roster
    .map((p) => ({
      playerId: p.id,
      name: p.name,
      number: p.number,
      started: row.starterIds.includes(p.id),
      seconds: row.playedSec[String(p.id)] ?? 0,
      points: points.get(String(p.id)) ?? 0,
    }))
    .filter((p) => p.started || p.seconds > 0 || p.points > 0);
  // gameSec: how long that game was when it was entered, so editing it later uses the same length.
  res.json({ tracked: true, byHand: hand.byHand, ...(hand.byHand ? { gameSec: hand.gameSec } : {}), players });
});

router.delete("/basketball-games/:gameId/stats", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  // A game with its final score keeps its playing time (resetting the court display doesn't clear it).
  const game = gameId ? await getOwnedGame(userId, gameId) : null;
  if (game && game.status !== "completed") {
    await db
      .delete(basketballGameStatsTable)
      .where(and(eq(basketballGameStatsTable.gameId, game.id), eq(basketballGameStatsTable.userId, userId)));
    await clearHandFlag(userId, game.id);
  }
  res.status(204).send();
});

// ── Who played, entered by hand (game page → Game stats → Add who played) ──
//
// For a finished game the court display never tracked: the coach ticks who
// played and roughly how long, so the season's minutes stay right. It's saved
// like a tracked game with no scoring log (so no plus/minus or points), and
// the game's id goes in the team's rules (`handMinutes`) so the app can say
// "Entered by hand" and let it be edited. A game tracked on the court display
// is never overwritten.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Db = Tx | typeof db;

/**
 * For a transaction that locks the team's settings row. Two rules keep one
 * stuck save from stopping the server for everyone:
 * - Inside it, every query uses the transaction's own connection. A read
 *   through the shared pool would wait for a free connection while the other
 *   connections wait for this lock, and the database can't see that as a
 *   deadlock.
 * - It gives up instead of waiting for ever, for the lock or for a slow
 *   statement, and hands its connection back. The save is answered "busy,
 *   try again" (503).
 */
async function lockTimeouts(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', '5s', true), set_config('statement_timeout', '10s', true)`);
}
const BUSY = "The team's settings are busy right now. Try again in a moment.";
/** The database gave up on a lock or a statement (lockTimeouts). */
function gaveUpWaiting(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown } | undefined, i = 0; e && i < 5; e = e.cause as typeof e, i++) {
    if (typeof e.code === "string" && ["55P03", "57014"].includes(e.code)) return true;
  }
  return false;
}

/**
 * Whether this game's minutes were entered by hand, and how long the game was
 * when they were (null for an entry saved before lengths were kept).
 * `lock`: inside a transaction, hold the team's settings row until it ends, so
 * a hand entry and a court display's save can't cross.
 */
async function handEntry(q: Db, userId: string, gameId: number, lock = false): Promise<{ byHand: boolean; gameSec: number | null }> {
  if (lock) await q.insert(basketballRotationSettingsTable).values({ userId }).onConflictDoNothing();
  const query = q
    .select({ rules: basketballRotationSettingsTable.rules })
    .from(basketballRotationSettingsTable)
    .where(eq(basketballRotationSettingsTable.userId, userId));
  const [saved] = await (lock ? query.for("update") : query);
  const byHand = (saved?.rules?.handMinutes ?? []).includes(String(gameId));
  const sec = saved?.rules?.handGameSec?.[String(gameId)];
  return { byHand, gameSec: byHand && typeof sec === "number" && sec > 0 ? sec : null };
}

/** Forget that a game was entered by hand (its minutes were reset, or it's now tracked). One statement, a no-op when it isn't flagged. */
async function clearHandFlag(userId: string, gameId: number): Promise<void> {
  const t = basketballRotationSettingsTable;
  const id = String(gameId);
  await db
    .update(t)
    .set({ rules: sql`jsonb_set(${t.rules} #- ARRAY['handGameSec', ${id}::text], '{handMinutes}', (${t.rules}->'handMinutes') - ${id}::text)` })
    .where(and(eq(t.userId, userId), sql`jsonb_exists(${t.rules}->'handMinutes', ${id}::text)`));
}

const HandMinutesZ = z.object({
  starterIds: z.array(z.number().int().positive()).max(15),
  playedSec: z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(4 * 60 * 60)),
});

router.post("/basketball-games/:gameId/hand-minutes", idempotent("basketballHandMinutes"), async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  const game = gameId ? await getOwnedGame(userId, gameId) : null;
  if (!gameId || !game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const [team] = await db.select({ sport: teamSettingsTable.sport }).from(teamSettingsTable).where(eq(teamSettingsTable.userId, userId));
  if (team?.sport !== "basketball") {
    res.status(400).json({ error: "Who played is for basketball games." });
    return;
  }
  if (game.status !== "completed") {
    res.status(409).json({ error: "Log the final score first. Who played can be added once the game is finished." });
    return;
  }
  const parsed = HandMinutesZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid minutes" });
    return;
  }
  const roster = await rosterFor(userId);
  const result = await db.transaction(async (tx): Promise<{ status: number; error?: string }> => {
    // Lock the team's settings row: it holds the game length and the hand-entry list.
    // Everything in here uses `tx` (see lockTimeouts); the roster was read above.
    await lockTimeouts(tx);
    await tx.insert(basketballRotationSettingsTable).values({ userId }).onConflictDoNothing();
    const [settings] = await tx
      .select({ halfMinutes: basketballRotationSettingsTable.halfMinutes, rules: basketballRotationSettingsTable.rules })
      .from(basketballRotationSettingsTable)
      .where(eq(basketballRotationSettingsTable.userId, userId))
      .for("update");
    const rules = settings?.rules ?? {};
    const byHand = (rules.handMinutes ?? []).includes(String(gameId));
    const [[stored], [live]] = await Promise.all([
      tx
        .select({ gameId: basketballGameStatsTable.gameId })
        .from(basketballGameStatsTable)
        .where(and(eq(basketballGameStatsTable.gameId, gameId), eq(basketballGameStatsTable.userId, userId))),
      tx
        .select({ state: basketballLiveGamesTable.state })
        .from(basketballLiveGamesTable)
        .where(and(eq(basketballLiveGamesTable.gameId, gameId), eq(basketballLiveGamesTable.userId, userId))),
    ]);
    if (stored && !byHand) {
      return { status: 409, error: "This game was tracked on the Court Display, so its minutes can't be entered by hand." };
    }
    const phase = (live?.state as { phase?: unknown } | undefined)?.phase;
    if (phase === "live" || phase === "halftime") {
      return { status: 409, error: "This game is being played on the Court Display right now." };
    }
    // The game's real length is kept with the entry (season shares are of this, never of the sum entered),
    // and editing the entry later keeps it, whatever the team's format is by then.
    const periods = rules.format?.periods === 4 ? 4 : 2;
    const kept = byHand ? rules.handGameSec?.[String(gameId)] : undefined;
    const gameSec = typeof kept === "number" && kept > 0 ? kept : Math.round(periods * (settings?.halfMinutes ?? DEFAULTS.halfMinutes) * 60);
    const problem = handMinutesProblem({ gameSec, rosterIds: roster.map((p) => p.id), entry: parsed.data });
    if (problem) return { status: 400, error: problem };
    const values = { userId, ...storedHandMinutes(parsed.data), scoreLog: [], updatedAt: new Date() };
    await tx
      .insert(basketballGameStatsTable)
      .values({ gameId, ...values })
      .onConflictDoUpdate({ target: basketballGameStatsTable.gameId, set: values });
    if (!byHand || kept !== gameSec) {
      await tx
        .update(basketballRotationSettingsTable)
        .set({
          rules: {
            ...rules,
            handMinutes: byHand ? rules.handMinutes : [...(rules.handMinutes ?? []), String(gameId)],
            handGameSec: { ...rules.handGameSec, [String(gameId)]: gameSec },
          },
        })
        .where(eq(basketballRotationSettingsTable.userId, userId));
    }
    return { status: 200 };
  }).catch((err: unknown) => {
    if (!gaveUpWaiting(err)) throw err;
    return { status: 503, error: BUSY };
  });
  if (result.error) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ ok: true });
});

// ── Per-game lineup (game page → Set Lineup) ───────────────────────────────

const GameLineupZ = z.object({
  absentIds: z.array(z.number().int().positive()).max(100),
  /** Starting order across all position groups. */
  order: z.array(z.number().int().positive()).max(100).optional(),
  guardOrder: z.array(z.number().int().positive()).max(100).optional(),
  frontOrder: z.array(z.number().int().positive()).max(100).optional(),
  subSize: z.number().int().min(1).max(5),
  /** This game only; null/absent = the team's Bench Sheet setting. */
  shiftMinutes: z.number().min(0.5).max(60).nullable().optional(),
  flexShifts: z.number().int().min(0).max(20).nullable().optional(),
  /** A custom plan: per planned shift, the player ids at spots 1–5. */
  customShifts: z.array(z.array(z.number().int().positive()).min(1).max(5)).max(120).nullable().optional(),
  /** The flex at the end: length in minutes (null = whole shifts) and who's picked. Left out = unchanged. */
  flex: z
    .object({ minutes: z.number().min(0.25).max(59).nullable(), ids: z.array(z.number().int().positive()).max(5) })
    .nullable()
    .optional(),
  /**
   * The saved lineup this change was made on: the updatedAt the page read (null = it read "no lineup yet").
   * When it's sent and the saved lineup has changed since, nothing is stored and the answer is 409 with the
   * lineup as it stands. Left out = no check (pages from before this existed).
   */
  baseUpdatedAt: z
    .string()
    .max(40)
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid baseUpdatedAt")
    .nullable()
    .optional(),
});

function presentLineup(row: typeof basketballGameLineupsTable.$inferSelect) {
  return {
    absentIds: row.absentIds,
    order: row.startOrder.length ? row.startOrder : [...row.guardOrder, ...row.frontOrder],
    subSize: row.subSize,
    shiftMinutes: row.shiftMinutes,
    flexShifts: row.flexShifts,
    customShifts: row.customShifts ?? null,
    flex: row.flex ?? null,
    updatedAt: row.updatedAt,
  };
}

router.get("/basketball-games/:gameId/lineup", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const [row] = await db
    .select()
    .from(basketballGameLineupsTable)
    .where(and(eq(basketballGameLineupsTable.gameId, gameId), eq(basketballGameLineupsTable.userId, userId)));
  res.json({ lineup: row ? presentLineup(row) : null });
});

router.put("/basketball-games/:gameId/lineup", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const parsed = GameLineupZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid lineup" });
    return;
  }
  const known = new Set((await rosterFor(userId)).map((p) => p.id));
  const keep = (ids: number[]) => [...new Set(ids.filter((id) => known.has(id)))];
  const values = {
    userId,
    absentIds: keep(parsed.data.absentIds),
    startOrder: keep(parsed.data.order ?? [...(parsed.data.guardOrder ?? []), ...(parsed.data.frontOrder ?? [])]),
    guardOrder: [],
    frontOrder: [],
    subSize: parsed.data.subSize,
    shiftMinutes: parsed.data.shiftMinutes ?? null,
    flexShifts: parsed.data.flexShifts ?? null,
    // Only this team's players; a shift can't list someone twice.
    customShifts: parsed.data.customShifts
      ? parsed.data.customShifts.map((shift) => [...new Set(shift.filter((id) => known.has(id)))])
      : null,
    ...(parsed.data.flex === undefined
      ? {}
      : { flex: parsed.data.flex ? { minutes: parsed.data.flex.minutes, ids: keep(parsed.data.flex.ids) } : null }),
    updatedAt: new Date(),
  };
  const base = parsed.data.baseUpdatedAt;
  if (base === undefined) {
    // No check asked for: the last save wins, as it always has.
    await db
      .insert(basketballGameLineupsTable)
      .values({ gameId, ...values })
      .onConflictDoUpdate({ target: basketballGameLineupsTable.gameId, set: values });
    res.json({ ok: true, updatedAt: values.updatedAt });
    return;
  }
  // Saved only if the lineup is still the one this change was made on. Everything in here goes through `tx`:
  // a read from the pool while the row is locked can wait on this very transaction.
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(basketballGameLineupsTable)
      .where(and(eq(basketballGameLineupsTable.gameId, gameId), eq(basketballGameLineupsTable.userId, userId)))
      .for("update");
    if (!row) {
      // The page saw no lineup. Two first saves at once: one is stored, the other finds the row there.
      if (base === null) {
        const [made] = await tx
          .insert(basketballGameLineupsTable)
          .values({ gameId, ...values })
          .onConflictDoNothing({ target: basketballGameLineupsTable.gameId })
          .returning();
        if (made) return { saved: made };
      }
      const [now] = await tx
        .select()
        .from(basketballGameLineupsTable)
        .where(and(eq(basketballGameLineupsTable.gameId, gameId), eq(basketballGameLineupsTable.userId, userId)));
      return { changed: now ?? null };
    }
    if (base === null || Date.parse(base) !== row.updatedAt.getTime()) return { changed: row };
    // Never the same stamp twice, even for two saves in one millisecond: the stamp is what the next save is checked against.
    const updatedAt = new Date(Math.max(values.updatedAt.getTime(), row.updatedAt.getTime() + 1));
    const [saved] = await tx
      .update(basketballGameLineupsTable)
      .set({ ...values, updatedAt })
      .where(eq(basketballGameLineupsTable.gameId, gameId))
      .returning();
    return { saved };
  });
  if ("changed" in result) {
    res.status(409).json({
      error: "This plan changed on another device.",
      lineup: result.changed ? presentLineup(result.changed) : null,
    });
    return;
  }
  res.json({ ok: true, updatedAt: result.saved.updatedAt });
});

router.delete("/basketball-games/:gameId/lineup", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (gameId) {
    await db
      .delete(basketballGameLineupsTable)
      .where(and(eq(basketballGameLineupsTable.gameId, gameId), eq(basketballGameLineupsTable.userId, userId)));
  }
  res.status(204).send();
});

// ── Second-coach mode: one live game shared between devices ────────────────
// Every change to the court display's state is saved here with a version
// number; other devices poll GET ?since=<version> about once a second and
// take the newer state. Last write wins: a save made without seeing the
// latest version still goes through, and the response hands back what it
// replaced so that device can offer Undo. One device runs the clock.

const LiveSaveZ = z.object({
  /** The version this device last saw (null = it never saw one). */
  baseVersion: z.number().int().min(0).nullable(),
  state: z.record(z.string(), z.unknown()),
  deviceId: z.string().min(4).max(64),
  /** Short description of the change, for the "who did this" line. */
  change: z.string().max(160),
  name: z.string().trim().max(60).nullable().optional(),
  /** Claim the clock for this device (start/stop, timeouts). */
  takeClock: z.boolean().optional(),
  /** Which game this device's copy follows (lib/liveRun.ts). Absent: it never saw the server's game. */
  run: z.string().max(64).nullable().optional(),
});

function presentLive(row: typeof basketballLiveGamesTable.$inferSelect) {
  return {
    version: row.version,
    run: runOf(row.state),
    state: withoutRun(row.state),
    clockDevice: row.clockDevice,
    updatedBy: row.updatedBy,
    updatedByName: row.updatedByName,
    lastChange: row.lastChange,
    updatedAt: row.updatedAt,
  };
}

router.get("/basketball-games/:gameId/live", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const [row] = await db
    .select()
    .from(basketballLiveGamesTable)
    .where(and(eq(basketballLiveGamesTable.gameId, gameId), eq(basketballLiveGamesTable.userId, userId)));
  const since = Number(req.query.since);
  // Same version number is only "nothing new" for the same game: after a Reset the numbers start again.
  const askedRun = typeof req.query.run === "string" ? req.query.run : null;
  const sameRun = !askedRun || !runOf(row?.state) || askedRun === runOf(row?.state);
  if (row && Number.isInteger(since) && since === row.version && sameRun) {
    res.status(204).send();
    return;
  }
  res.json({ live: row ? presentLive(row) : null });
});

router.put("/basketball-games/:gameId/live", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (!gameId || !(await getOwnedGame(userId, gameId))) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const parsed = LiveSaveZ.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid live game" });
    return;
  }
  const { baseVersion, deviceId, change, name, takeClock, run: claimedRun } = parsed.data;
  // The run id is the server's: never taken from a device.
  const state = withoutRun(parsed.data.state);
  if (JSON.stringify(state).length > 400_000) {
    res.status(413).json({ error: "Live game state is too large" });
    return;
  }
  const result = await db.transaction(async (tx) => {
    // One save at a time per game, even when there is no row yet to lock: two first saves at the same moment
    // (two devices pressing Start) must not both make the game. The second waits here, then sees the first's.
    await tx.execute(sql`select pg_advisory_xact_lock(${LIVE_SAVE_LOCK}, ${gameId})`);
    const [row] = await tx
      .select()
      .from(basketballLiveGamesTable)
      .where(and(eq(basketballLiveGamesTable.gameId, gameId), eq(basketballLiveGamesTable.userId, userId)))
      .for("update");
    // Built on a game that was reset since (and maybe started again): it must not go in over the new one.
    if (builtOnGoneGame({ exists: !!row, stored: runOf(row?.state), claimed: claimedRun })) return { refused: "reset" as const };
    // A not-started game from a device that never saw this one must not replace it once it has started.
    if (row && notStartedOverStarted({ baseVersion, claimed: claimedRun, incomingPhase: state.phase, storedPhase: (row.state as { phase?: unknown }).phase })) {
      return { refused: "started" as const, live: presentLive(row) };
    }
    if (row && firstSaveOverGame({ baseVersion, exists: true, storedPhase: (row.state as { phase?: unknown }).phase })) {
      return { refused: "exists" as const, live: presentLive(row) };
    }
    const run = runOf(row?.state) ?? randomUUID();
    const replaced = row && baseVersion !== row.version ? presentLive(row) : null;
    const version = (row?.version ?? 0) + 1;
    const clockDevice = takeClock || !row?.clockDevice ? deviceId : row.clockDevice;
    const values = {
      gameId,
      userId,
      version,
      state: { ...state, [RUN_KEY]: run },
      clockDevice,
      updatedBy: deviceId,
      updatedByName: name ?? null,
      lastChange: change,
      updatedAt: new Date(),
    };
    const [saved] = await tx
      .insert(basketballLiveGamesTable)
      .values(values)
      .onConflictDoUpdate({ target: basketballLiveGamesTable.gameId, set: values })
      .returning();
    return { live: presentLive(saved), replaced };
  });
  if ("refused" in result) {
    if (result.refused === "reset") res.status(409).json({ error: "This game was reset on another device.", reset: true });
    else if (result.refused === "exists") res.status(409).json({ error: "This game is already under way on another device.", exists: true, live: result.live });
    else res.status(409).json({ error: "This game was already started on another device.", started: true, live: result.live });
    return;
  }
  res.json(result);
});

// Reset on the court display clears the shared copy too.
router.delete("/basketball-games/:gameId/live", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const gameId = gameIdParam(req.params.gameId);
  if (gameId) {
    await db.delete(basketballLiveGamesTable).where(and(eq(basketballLiveGamesTable.gameId, gameId), eq(basketballLiveGamesTable.userId, userId)));
  }
  res.status(204).send();
});

// Statistics → Lineups (coach-only): each tracked game's lineup and scoring
// log, for plus/minus by five-player group and by player.
router.get("/basketball-lineups", assertPermission("partial"), async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const rows = await db
    .select({
      gameId: basketballGameStatsTable.gameId,
      playedSec: basketballGameStatsTable.playedSec,
      log: basketballGameStatsTable.scoreLog,
      date: gamesTable.gameDate,
      opponent: gamesTable.opponent,
    })
    .from(basketballGameStatsTable)
    .innerJoin(gamesTable, and(eq(gamesTable.id, basketballGameStatsTable.gameId), eq(gamesTable.userId, userId), isNull(gamesTable.deletedAt)))
    .where(eq(basketballGameStatsTable.userId, userId));
  const roster = await rosterFor(userId);
  res.json({
    games: rows
      .filter((r) => Array.isArray(r.log) && r.log.length > 0)
      .map((r) => ({
        gameId: r.gameId,
        date: new Date(r.date).toISOString(),
        opponent: r.opponent,
        gameSec: Math.round(Object.values(r.playedSec).reduce((a, b) => a + (Number(b) || 0), 0) / 5),
        events: r.log,
      }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    players: roster.map((p) => ({ id: String(p.id), name: p.name })),
  });
});

router.get("/basketball-season", async (req, res): Promise<void> => {
  // ?gameIds=1,2,3 limits it to those games (a tournament's).
  const raw = typeof req.query.gameIds === "string" ? req.query.gameIds : null;
  const gameIds = raw === null ? null : raw.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
  res.json(await basketballSeason(req.ownerUserId!, gameIds));
});

export default router;
