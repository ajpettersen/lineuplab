import { Router, type IRouter } from "express";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, gameEventsTable, gamesTable, lineupEntriesTable, pitchCountsTable } from "@workspace/db";
import { replay, type GameEvent } from "@workspace/scoring";
import { gateWrites } from "../lib/permissions";

/**
 * Live scoring events (see lib/db/src/schema/game_events.ts). Append-only:
 * the score is never stored, it's replayed from these by
 * @workspace/scoring on both the server and the browser.
 *
 * Scoring is a write, but the kind an assistant coach does in the dugout,
 * so 'partial' — same bar as editing a lineup during a game.
 */
const router: IRouter = Router();
router.use("/games", gateWrites("partial"));

const EVENT_TYPES = ["pitch", "play", "position", "inning_end", "undo"] as const;

const AppendBody = z.object({
  events: z
    .array(
      z.object({
        // Generated on the device so a retry after a dropped connection
        // appends nothing the second time (unique per game).
        clientEventId: z.string().min(8).max(64),
        type: z.enum(EVENT_TYPES),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1)
    .max(50),
});

const GameIdParams = z.object({ id: z.coerce.number().int().positive() });

async function ensureGameOwned(userId: string, gameId: number): Promise<number | null> {
  const [game] = await db
    .select({ id: gamesTable.id })
    .from(gamesTable)
    .where(and(eq(gamesTable.id, gameId), eq(gamesTable.userId, userId), isNull(gamesTable.deletedAt)));
  return game?.id ?? null;
}

/**
 * GET /api/games/:id/events?since=<seq> — the log, oldest first.
 *
 * `since` lets a device poll for just what it hasn't seen, which is what
 * keeps the dugout iPad and a phone in the stands in step without
 * re-sending the whole game every few seconds.
 */
router.get("/games/:id/events", async (req, res): Promise<void> => {
  const params = GameIdParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Bad game id" });
    return;
  }
  const gameId = await ensureGameOwned(req.ownerUserId!, params.data.id);
  if (gameId === null) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const since = Number(req.query.since ?? 0);
  const rows = await db
    .select({
      seq: gameEventsTable.seq,
      type: gameEventsTable.type,
      payload: gameEventsTable.payload,
      createdAt: gameEventsTable.createdAt,
    })
    .from(gameEventsTable)
    .where(
      and(
        eq(gameEventsTable.gameId, gameId),
        Number.isFinite(since) && since > 0 ? gt(gameEventsTable.seq, since) : undefined,
      ),
    )
    .orderBy(asc(gameEventsTable.seq));
  // `type` lives in its own column, so it has to be put back: without it
  // the browser gets {seq, call, …} with no discriminant, the replay's
  // switch matches nothing, and every synced tap silently disappears.
  res.json({
    events: rows.map((r) => ({ seq: r.seq, type: r.type, ...(r.payload as object) })),
  });
});

/**
 * POST /api/games/:id/events — append one or more events.
 *
 * Sequence numbers are assigned here, not by the device: two phones
 * scoring the same game would otherwise both think they're on seq 41.
 * The insert takes `max(seq) + 1` inside the statement, and the unique
 * index on (game_id, seq) settles any race — the loser retries.
 *
 * Re-posting an event the server already has is a no-op (unique
 * (game_id, client_event_id)), so a device that didn't hear the reply
 * can safely send again. The response always returns the appended rows'
 * sequence numbers so the caller can reconcile.
 */
router.post("/games/:id/events", async (req, res): Promise<void> => {
  const params = GameIdParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Bad game id" });
    return;
  }
  const parsed = AppendBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid events" });
    return;
  }
  const userId = req.ownerUserId!;
  const gameId = await ensureGameOwned(userId, params.data.id);
  if (gameId === null) {
    res.status(404).json({ error: "Game not found" });
    return;
  }

  try {
    const appended: Array<{ clientEventId: string; seq: number }> = [];
    await db.transaction(async (tx) => {
      for (const e of parsed.data.events) {
        const [row] = await tx
          .insert(gameEventsTable)
          .values({
            gameId,
            userId,
            // Next free slot, computed in the statement so concurrent
            // appends can't read the same max and collide silently.
            seq: sql`(select coalesce(max(seq), 0) + 1 from ${gameEventsTable} where ${gameEventsTable.gameId} = ${gameId})`,
            type: e.type,
            payload: e.payload,
            createdByUserId: req.signedInUserId ?? null,
            clientEventId: e.clientEventId,
          })
          .onConflictDoNothing({
            target: [gameEventsTable.gameId, gameEventsTable.clientEventId],
          })
          .returning({ seq: gameEventsTable.seq });
        if (row) appended.push({ clientEventId: e.clientEventId, seq: row.seq });
      }
    });

    // Duplicates return their existing seq so the device can reconcile
    // rather than treating the append as lost.
    const missing = parsed.data.events
      .map((e) => e.clientEventId)
      .filter((id) => !appended.some((a) => a.clientEventId === id));
    if (missing.length > 0) {
      const existing = await db
        .select({ seq: gameEventsTable.seq, clientEventId: gameEventsTable.clientEventId })
        .from(gameEventsTable)
        .where(eq(gameEventsTable.gameId, gameId));
      for (const id of missing) {
        const hit = existing.find((row) => row.clientEventId === id);
        if (hit) appended.push({ clientEventId: id, seq: hit.seq });
      }
    }
    res.status(201).json({ appended });

    // After the response: Arm Watch reads a derived table, and keeping it
    // current is what lets a coach see live pitch counts and rest days
    // without entering anything by hand.
    void rollUpPitchCounts(userId, gameId).catch((err) =>
      req.log.warn({ err, gameId }, "pitch-count roll-up failed"),
    );
  } catch (err) {
    req.log.error({ err, gameId }, "Failed to append game events");
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * Roll the scored pitches up into `pitch_counts`, the table Arm Watch,
 * the rest-day maths and the tapped-out-pitcher warning all read.
 *
 * Without this a coach scoring a game still has to type the counts in
 * afterwards, which is most of the reason to score it at all. Counts are
 * replaced rather than added to, so re-running after a correction
 * converges instead of doubling.
 *
 * Best-effort on purpose: a failure here must not reject the tap that
 * triggered it — the event log is the record, this is a derived view.
 */
async function rollUpPitchCounts(userId: string, gameId: number): Promise<void> {
  const rows = await db
    .select({ seq: gameEventsTable.seq, type: gameEventsTable.type, payload: gameEventsTable.payload })
    .from(gameEventsTable)
    .where(eq(gameEventsTable.gameId, gameId))
    .orderBy(asc(gameEventsTable.seq));
  const events = rows.map((r) => ({ seq: r.seq, type: r.type, ...(r.payload as object) })) as GameEvent[];
  if (events.length === 0) return;

  const [game] = await db
    .select({ innings: gamesTable.innings, homeAway: gamesTable.homeAway })
    .from(gamesTable)
    .where(eq(gamesTable.id, gameId));
  const state = replay(events, { weAreHome: game?.homeAway !== "away", innings: game?.innings ?? 6 });

  // Only our own players: pitch limits don't apply to the other team,
  // and a lineup id is the only way we know a pitcher is ours.
  const ours = new Set(
    (
      await db
        .select({ playerId: lineupEntriesTable.playerId })
        .from(lineupEntriesTable)
        .where(eq(lineupEntriesTable.gameId, gameId))
    ).map((r) => r.playerId),
  );

  for (const [playerId, pitches] of Object.entries(state.pitchesByPlayer)) {
    const id = Number(playerId);
    if (!ours.has(id) || pitches <= 0) continue;
    await db
      .insert(pitchCountsTable)
      .values({ userId, gameId, playerId: id, pitches, notes: "Counted while scoring" })
      .onConflictDoUpdate({
        target: [pitchCountsTable.gameId, pitchCountsTable.playerId],
        set: { pitches, recordedAt: new Date(), rowVersion: sql`${pitchCountsTable.rowVersion} + 1` },
      });
  }
}

/**
 * PUT /api/games/:id/home-away — { homeAway: "home" | "away" }
 *
 * Its own endpoint rather than a field on the generated game update
 * schema: this is a scoring concern, and the calendar sync sets it
 * automatically for feeds that use the "away @ home" form. The override
 * is for everything else.
 */
router.put("/games/:id/home-away", async (req, res): Promise<void> => {
  const params = GameIdParams.safeParse(req.params);
  const value = z.object({ homeAway: z.enum(["home", "away"]) }).safeParse(req.body);
  if (!params.success || !value.success) {
    res.status(400).json({ error: "Expected home or away" });
    return;
  }
  const gameId = await ensureGameOwned(req.ownerUserId!, params.data.id);
  if (gameId === null) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  await db.update(gamesTable).set({ homeAway: value.data.homeAway }).where(eq(gamesTable.id, gameId));
  res.json({ homeAway: value.data.homeAway });
});

export default router;
