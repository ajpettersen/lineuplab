import { Router, type IRouter } from "express";
import { gateWrites } from "../lib/permissions";
import {
  parseIfMatch,
  rejectBadIfMatch,
  sendConflict,
  versionedUpdate,
} from "../lib/concurrency";
import { idempotent } from "../middlewares/idempotency";
import { and, eq, isNull, sql } from "drizzle-orm";
import multer from "multer";
import { z } from "zod";
import {
  db,
  playersTable,
  gamesTable,
  gameBattingLinesTable,
  pitchCountsTable,
} from "@workspace/db";
import { sportPositionCodes, type SportId } from "@workspace/sport-profiles";
import { teamSport } from "../lib/team-sport";
import { parseRosterLine, playerNameParts, rosterKey } from "../lib/playerNames";
import { desc } from "drizzle-orm";
import { AI_MODEL, createChatCompletion } from "../lib/ai";
import { chargeAiCall } from "../lib/ai-usage";
import {
  CreatePlayerBody,
  GetPlayerParams,
  UpdatePlayerParams,
  UpdatePlayerBody,
  DeletePlayerParams,
} from "@workspace/api-zod";

const router: IRouter = Router();
// Scope to /players so the middleware doesn't 403 unrelated routes
// like PUT /coach-profile that just happen to flow through this
// router on their way to the next mounted feature router.
router.use("/players", gateWrites("full"));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// Includes LCF/RCF — a player whose team runs a 10-player field can have
// either left-center or right-center marked as a preferred position.
const ALL_POSITIONS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "LCF", "CF", "RCF", "RF"] as const;

/**
 * Eligibility is no longer a coach-managed concept — every player can play
 * every position. The only hard exclusion left is pitching: kids who don't
 * pitch never get auto-assigned to "P" (a safety/parental concern). We still
 * persist `eligiblePositions` because legacy data + lineup-generator code
 * read from it; we just always recompute it from `canPitch` on every write,
 * so existing rows self-heal as soon as the coach edits them.
 */
function deriveEligible(canPitch: boolean): string[] {
  return canPitch
    ? [...ALL_POSITIONS]
    : ALL_POSITIONS.filter((p) => p !== "P");
}

const ExtractTextBodySchema = z.object({
  text: z.string().min(1).max(10000),
});

// Bulk import accepts firstName/lastName from the new AI extractor and also
// falls back to a single `name` field for backward compatibility with older
// clients (and for the rare roster source that doesn't separate the two —
// the helper splits it on the last whitespace).
const BulkPlayerSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    firstName: z.string().trim().optional(),
    lastName: z.string().trim().optional(),
    number: z.number().int().min(0).max(999).nullable().optional(),
    // Accept any string array; we filter to known positions below so one bad code
    // from the AI doesn't reject the whole batch.
    eligiblePositions: z.array(z.string()).default([]),
    preferredPositions: z.array(z.string()).default([]),
    canPitch: z.boolean().default(false),
    notes: z.string().nullable().optional(),
  })
  .transform((p) => {
    // One typed line (a pasted roster): read a jersey number and
    // "Last, First" out of it. Structured names are taken as given.
    const first = (p.firstName ?? "").trim();
    const last = (p.lastName ?? "").trim();
    if (!first && !last && p.name) {
      const line = parseRosterLine(p.name);
      return {
        ...p,
        firstName: line.firstName,
        lastName: line.lastName,
        name: line.name,
        number: p.number ?? line.number,
      };
    }
    return { ...p, ...playerNameParts(p) };
  })
  .refine((p) => p.firstName.length > 0, {
    message: "Each player needs a first name",
  });
const BulkBodySchema = z.object({ players: z.array(BulkPlayerSchema).min(1).max(100) });

function knownPositions(sport: SportId): Set<string> {
  return new Set<string>(sport === "baseball" ? ALL_POSITIONS : sportPositionCodes(sport));
}

const BASKETBALL_EXTRACT_INSTRUCTIONS = `You are extracting a youth basketball roster.
Return a JSON array ONLY (no markdown, no explanation). For each player return:
{
  "firstName": string,            // given name, trimmed (REQUIRED, never empty)
  "lastName": string,             // family name, trimmed ("" only if the source truly has no last name)
  "number": number | null,        // jersey number if visible, else null
  "preferredPositions": string[], // positions the roster lists for them, from ${sportPositionCodes("basketball").join(", ")}
  "canPitch": false,              // always false (basketball)
  "notes": string | null          // anything notable (captain, left-handed, etc.) or null
}
Name handling:
- If the source shows "Parker Handahl", emit firstName="Parker", lastName="Handahl".
- If the source shows "P. Handahl" (initial + surname), emit firstName="P", lastName="Handahl".
- If the source shows only "Brody" with no surname, emit firstName="Brody", lastName="".
- For multi-word first names like "Mary Beth Smith", treat the LAST token as the lastName.
Position normalization rules:
- "Point guard"/"PG"/"1" -> "PG", "Shooting guard"/"SG"/"2" -> "SG"
- "Small forward"/"SF"/"3" -> "SF", "Power forward"/"PF"/"4" -> "PF", "Center"/"C"/"5" -> "C"
- "Guard"/"G" -> ["PG","SG"], "Forward"/"F" -> ["SF","PF"], "Wing" -> ["SG","SF"], "Post"/"Big" -> ["PF","C"]
- If no positions listed, return empty array [] for preferredPositions.
Output only the raw JSON array.`;

const EXTRACT_INSTRUCTIONS = `You are extracting a youth baseball roster.
Return a JSON array ONLY (no markdown, no explanation). For each player return:
{
  "firstName": string,            // given name, trimmed (REQUIRED, never empty)
  "lastName": string,             // family name, trimmed ("" only if the source truly has no last name)
  "number": number | null,        // jersey number if visible, else null
  "preferredPositions": string[], // positions the roster lists for them, from ${ALL_POSITIONS.join(", ")}
  "canPitch": boolean,            // true if "P" appears in their positions or roster says pitcher
  "notes": string | null          // anything notable (left-handed, captain, etc.) or null
}
Name handling:
- If the source shows "Parker Handahl", emit firstName="Parker", lastName="Handahl".
- If the source shows "P. Handahl" (initial + surname), emit firstName="P", lastName="Handahl".
- If the source shows only "Brody" with no surname, emit firstName="Brody", lastName="".
- For multi-word first names like "Mary Beth Smith", treat the LAST token as the lastName.
Position normalization rules:
- "Pitcher" -> "P", "Catcher" -> "C"
- "First base"/"1st" -> "1B", "Second"/"2nd" -> "2B", "Third"/"3rd" -> "3B"
- "Shortstop"/"SS" -> "SS"
- "Left field"/"LF" -> "LF", "Center"/"CF" -> "CF", "Right"/"RF" -> "RF"
- "Left-center"/"LCF" -> "LCF", "Right-center"/"RCF" -> "RCF"
- "Outfield"/"OF" -> ["LF","CF","RF"]
- "Infield"/"IF" -> ["1B","2B","3B","SS"]
- If no positions listed, return empty array [] for preferredPositions.
Players are not gated by "eligible" positions anymore — only canPitch matters
for whether they'll be auto-assigned to pitch. Output only the raw JSON array.`;

async function callExtractor(content: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>) {
  const response = await createChatCompletion({
    model: AI_MODEL,
    max_completion_tokens: 4096,
    messages: [{ role: "user", content }],
  });
  const raw = response.choices[0]?.message?.content ?? "[]";
  const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  let extracted: unknown;
  try {
    extracted = JSON.parse(cleaned);
  } catch {
    return { error: "Could not parse AI response", raw };
  }
  if (!Array.isArray(extracted)) return { error: "AI did not return an array", raw };
  return { players: extracted };
}

router.post("/players/extract", upload.single("file"), async (req, res): Promise<void> => {
  // Per-team daily AI budget — single call regardless of mode.
  const charge = await chargeAiCall(req, "roster-import");
  if (!charge.ok) { res.status(charge.status).json({ error: charge.error }); return; }
  const instructions =
    (await teamSport(req.ownerUserId!)) === "basketball" ? BASKETBALL_EXTRACT_INSTRUCTIONS : EXTRACT_INSTRUCTIONS;
  // Two modes: file upload (multipart) OR { text } JSON
  if (req.file) {
    const base64 = req.file.buffer.toString("base64");
    const mimeType = req.file.mimetype || "image/png";
    const result = await callExtractor([
      { type: "text", text: instructions },
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } },
    ]);
    if ("error" in result) { res.status(422).json(result); return; }
    res.json({ extracted: result.players });
    return;
  }
  const parsed = ExtractTextBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide either a text body or an uploaded file" });
    return;
  }
  const result = await callExtractor([
    { type: "text", text: `${instructions}\n\nRoster text to parse:\n${parsed.data.text}` },
  ]);
  if ("error" in result) { res.status(422).json(result); return; }
  res.json({ extracted: result.players });
});

router.post("/players/bulk", idempotent("bulkImportPlayers"), async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = BulkBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request body" });
    return;
  }

  // Match against THIS coach's existing roster (other coaches' rosters are
  // invisible) by case-insensitive name + (number if given). Existing players
  // are UPDATED with the new screenshot's positions/canPitch (merged, not
  // overwritten — see merge semantics below) so re-importing an updated
  // roster picks up new preferred positions instead of silently dropping
  // them. New players are inserted as before. The whole batch runs in one
  // transaction so a partial failure doesn't leave the roster half-updated.
  const KNOWN_POSITIONS = knownPositions(await teamSport(userId));
  const { created, updated, skipped } = await db.transaction(async (tx) => {
    // One bulk add per team at a time. Without this, two saves landing at
    // the same instant (a double tap, a retry racing the first try) each
    // read the roster before the other had written, matched nobody, and
    // both inserted: 3 pasted names became 6 players. The lock is held
    // until this transaction ends, so the second save waits, then sees the
    // first one's players and skips them. No table or schema is involved.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`players-bulk:${userId}`}))`);
    const existing = await tx
      .select()
      .from(playersTable)
      .where(
        and(eq(playersTable.userId, userId), isNull(playersTable.deletedAt)),
      );
    type ExistingPlayer = (typeof existing)[number];
    // Match against the existing roster by full name + jersey number
    // (see rosterKey). Legacy rows where only `name` was set still match.
    const existingByKey = new Map<string, ExistingPlayer>(
      existing.map((e) => [rosterKey(e), e]),
    );

    const insertRows: typeof playersTable.$inferInsert[] = [];
    const updatedRows: ExistingPlayer[] = [];
    const skippedRows: { name: string; reason: string }[] = [];
    for (const p of parsed.data.players) {
      // Every line is a player: the same name twice in one batch is two
      // players (two kids called Avery), never merged. Only a line that
      // matches someone ALREADY on the roster is held back, and it is
      // reported by name so the coach is told.
      const key = rosterKey(p);

      // Eligibility is auto-derived from canPitch (see deriveEligible). The AI
      // extractor sometimes still sends `eligiblePositions` in legacy payloads,
      // and the bulk schema also accepts it for back-compat — both are merged
      // into preferredPositions so the coach's intent isn't lost.
      const incomingPositionsRaw = [
        ...(p.preferredPositions ?? []),
        ...(p.eligiblePositions ?? []),
      ];
      const incomingPositions = Array.from(
        new Set(incomingPositionsRaw.map((pp) => pp.trim().toUpperCase()).filter((pp) => KNOWN_POSITIONS.has(pp))),
      );

      const existingPlayer = existingByKey.get(key);
      if (existingPlayer) {
        // Merge semantics for an updated roster screenshot:
        // - preferredPositions: UNION of existing + incoming (additive — the
        //   coach has likely refined positions in-app between screenshots, so
        //   we never silently remove a position; explicit per-player edits
        //   still happen on the player detail page).
        // - canPitch: OR (a new screenshot listing them as a pitcher promotes
        //   them; demotion stays an explicit edit).
        // - notes: NEVER touched on update. The notes field is for coach
        //   commentary edited in the UI; re-importing a roster shouldn't
        //   overwrite it (and historically the client even leaked UI status
        //   strings here, so we hard-ignore incoming notes for existing
        //   players as defense-in-depth).
        const mergedPositions = Array.from(
          new Set([...existingPlayer.preferredPositions, ...incomingPositions]),
        );
        const mergedCanPitch = existingPlayer.canPitch || p.canPitch;

        // Skip the round-trip if nothing actually changed — keeps the
        // `updated` count meaningful for the UI ("we updated 3 players, the
        // other 8 already had everything").
        const positionsChanged =
          mergedPositions.length !== existingPlayer.preferredPositions.length ||
          mergedPositions.some(
            (pos) => !existingPlayer.preferredPositions.includes(pos),
          );
        const canPitchChanged = mergedCanPitch !== existingPlayer.canPitch;
        if (!positionsChanged && !canPitchChanged) {
          // Named as the roster has them, not as typed.
          skippedRows.push({ name: existingPlayer.name, reason: "already on your roster" });
          continue;
        }

        const [row] = await tx
          .update(playersTable)
          .set({
            preferredPositions: mergedPositions,
            canPitch: mergedCanPitch,
            eligiblePositions: deriveEligible(mergedCanPitch),
            rowVersion: sql`${playersTable.rowVersion} + 1`,
          })
          .where(
            and(
              eq(playersTable.id, existingPlayer.id),
              eq(playersTable.userId, userId),
            ),
          )
          .returning();
        if (row) updatedRows.push(row);
        continue;
      }

      insertRows.push({
        userId,
        name: p.name,
        firstName: p.firstName,
        lastName: p.lastName,
        number: p.number ?? null,
        eligiblePositions: deriveEligible(p.canPitch),
        preferredPositions: incomingPositions,
        canPitch: p.canPitch,
        active: true,
        notes: p.notes ?? null,
      });
    }

    const createdRows =
      insertRows.length > 0
        ? await tx.insert(playersTable).values(insertRows).returning()
        : [];
    return { created: createdRows, updated: updatedRows, skipped: skippedRows };
  });

  // `skipped` names the lines that matched a player already on the roster
  // and changed nothing, so the screen can say who wasn't added.
  res.status(201).json({ created, updated, skipped });
});

router.get("/players", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const players = await db
    .select()
    .from(playersTable)
    .where(
      and(eq(playersTable.userId, userId), isNull(playersTable.deletedAt)),
    )
    .orderBy(playersTable.name);
  res.json(players);
});

router.post("/players", idempotent("createPlayer"), async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const parsed = CreatePlayerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const data = parsed.data;
  // Only the first name is required; a last name may be left empty.
  const { firstName, lastName, name: fullName } = playerNameParts({
    firstName: data.firstName,
    lastName: data.lastName,
  });
  if (!firstName) {
    res.status(400).json({ error: "First name is required" });
    return;
  }
  const [player] = await db
    .insert(playersTable)
    .values({
      userId,
      name: fullName,
      firstName,
      lastName,
      number: data.number ?? null,
      // eligiblePositions is now server-derived from canPitch; client values
      // are accepted by the schema for back-compat but always overridden.
      eligiblePositions: deriveEligible(data.canPitch),
      preferredPositions: data.preferredPositions,
      canPitch: data.canPitch,
      active: data.active ?? true,
      notes: data.notes ?? null,
    })
    .returning();
  res.status(201).json(player);
});

router.get("/players/:id", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const params = GetPlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [player] = await db
    .select()
    .from(playersTable)
    .where(
      and(
        eq(playersTable.id, params.data.id),
        eq(playersTable.userId, userId),
        isNull(playersTable.deletedAt),
      ),
    );
  if (!player) {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  res.json(player);
});

router.patch("/players/:id", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const params = UpdatePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const ifm = parseIfMatch(req);
  if (!ifm.ok) {
    rejectBadIfMatch(res);
    return;
  }
  const parsed = UpdatePlayerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const updates: Record<string, unknown> = {};
  const d = parsed.data;
  if (d.firstName !== undefined || d.lastName !== undefined) {
    const { firstName, lastName, name } = playerNameParts({
      firstName: d.firstName,
      lastName: d.lastName,
    });
    if (!firstName) {
      res.status(400).json({ error: "First name is required" });
      return;
    }
    updates.firstName = firstName;
    updates.lastName = lastName;
    updates.name = name;
  }
  if (d.number !== undefined) updates.number = d.number;
  if (d.preferredPositions !== undefined) updates.preferredPositions = d.preferredPositions;
  if (d.canPitch !== undefined) updates.canPitch = d.canPitch;
  if (d.active !== undefined) updates.active = d.active;
  if (d.notes !== undefined) updates.notes = d.notes;
  // Always recompute eligiblePositions from the resulting canPitch so legacy
  // rows self-heal on any edit, not just canPitch toggles. We need the
  // existing row to know canPitch when it isn't part of this PATCH.
  const [existing] = await db
    .select()
    .from(playersTable)
    .where(
      and(
        eq(playersTable.id, params.data.id),
        eq(playersTable.userId, userId),
        isNull(playersTable.deletedAt),
      ),
    );
  if (!existing) {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  const effectiveCanPitch = d.canPitch ?? existing.canPitch;
  updates.eligiblePositions = deriveEligible(effectiveCanPitch);

  const result = await versionedUpdate(db, playersTable, {
    set: updates,
    where: and(
      eq(playersTable.id, params.data.id),
      eq(playersTable.userId, userId),
    ),
    ifMatch: ifm.version,
  });
  if (result.kind === "conflict") {
    sendConflict(res, result.current);
    return;
  }
  if (result.kind === "missing") {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  res.json(result.row);
});

// Soft delete — sets `deletedAt` so the trashed player can be restored
// from the toast Undo button. Reads filter `deletedAt IS NULL` (see
// ownership helpers + read sites) so the player vanishes from the UI
// immediately. The 204 response shape is preserved for backwards
// compat with existing clients.
router.delete("/players/:id", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const params = DeletePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const ifm = parseIfMatch(req);
  if (!ifm.ok) {
    rejectBadIfMatch(res);
    return;
  }
  const result = await versionedUpdate(db, playersTable, {
    set: { deletedAt: new Date() },
    where: and(
      eq(playersTable.id, params.data.id),
      eq(playersTable.userId, userId),
      isNull(playersTable.deletedAt),
    ),
    ifMatch: ifm.version,
  });
  if (result.kind === "conflict") {
    sendConflict(res, result.current);
    return;
  }
  if (result.kind === "missing") {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  res.sendStatus(204);
});

// Restore — clears `deletedAt`. Backs the toast Undo button. Looks up
// the row WITHOUT the deletedAt-IS-NULL filter (otherwise we couldn't
// find the row we just trashed). 404s for unknown ids and for rows
// that aren't currently soft-deleted (no-op, return the live row).
router.post("/players/:id/restore", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const params = DeletePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [player] = await db
    .update(playersTable)
    .set({ deletedAt: null, rowVersion: sql`${playersTable.rowVersion} + 1` })
    .where(
      and(eq(playersTable.id, params.data.id), eq(playersTable.userId, userId)),
    )
    .returning();
  if (!player) {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  res.json(player);
});

// ---------------------------------------------------------------------------
// Per-player game log. Powers the click-through from the season stats
// tables (Batting, Pitching, Rotation Report). Returns one row per
// game the player has either a batting line or a pitch count for, in
// reverse-chronological order. Hand-rolled (not in OpenAPI) — clients
// call with plain fetch, matching the `/api/batting` + `/api/pitching`
// pattern.
// ---------------------------------------------------------------------------
router.get("/players/:id/game-log", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid player id" });
    return;
  }
  // Confirm ownership before exposing any per-game data; without this
  // check a coach could probe another team's player ids.
  const [player] = await db
    .select({
      id: playersTable.id,
      name: playersTable.name,
      number: playersTable.number,
      canPitch: playersTable.canPitch,
    })
    .from(playersTable)
    .where(
      and(
        eq(playersTable.id, id),
        eq(playersTable.userId, userId),
        isNull(playersTable.deletedAt),
      ),
    );
  if (!player) {
    res.status(404).json({ error: "Player not found" });
    return;
  }

  // Two parallel reads: per-game batting lines + per-game pitch counts.
  // Both join `games` so we can include date/opponent/score without a
  // second round-trip and so that soft-deleted games drop out.
  const [battingRows, pitchingRows] = await Promise.all([
    db
      .select({
        gameId: gameBattingLinesTable.gameId,
        gameDate: gamesTable.gameDate,
        opponent: gamesTable.opponent,
        gameType: gamesTable.gameType,
        ourScore: gamesTable.ourScore,
        opponentScore: gamesTable.opponentScore,
        status: gamesTable.status,
        ab: gameBattingLinesTable.ab,
        runs: gameBattingLinesTable.runs,
        hits: gameBattingLinesTable.hits,
        doubles: gameBattingLinesTable.doubles,
        triples: gameBattingLinesTable.triples,
        hr: gameBattingLinesTable.hr,
        rbi: gameBattingLinesTable.rbi,
        bb: gameBattingLinesTable.bb,
        k: gameBattingLinesTable.k,
        hbp: gameBattingLinesTable.hbp,
        sac: gameBattingLinesTable.sac,
        sb: gameBattingLinesTable.sb,
      })
      .from(gameBattingLinesTable)
      .innerJoin(gamesTable, eq(gamesTable.id, gameBattingLinesTable.gameId))
      .where(
        and(
          eq(gameBattingLinesTable.userId, userId),
          eq(gameBattingLinesTable.playerId, id),
          isNull(gamesTable.deletedAt),
        ),
      ),
    db
      .select({
        gameId: pitchCountsTable.gameId,
        gameDate: gamesTable.gameDate,
        opponent: gamesTable.opponent,
        gameType: gamesTable.gameType,
        ourScore: gamesTable.ourScore,
        opponentScore: gamesTable.opponentScore,
        status: gamesTable.status,
        pitches: pitchCountsTable.pitches,
        notes: pitchCountsTable.notes,
      })
      .from(pitchCountsTable)
      .innerJoin(gamesTable, eq(gamesTable.id, pitchCountsTable.gameId))
      .where(
        and(
          eq(pitchCountsTable.userId, userId),
          eq(pitchCountsTable.playerId, id),
          isNull(gamesTable.deletedAt),
        ),
      ),
  ]);

  // Merge by gameId so a game where the kid both batted AND pitched is
  // a single row (the most common case for youth ball). When merging,
  // the game header columns are identical between sources so we just
  // take whichever populated them first.
  type GameLogRow = {
    gameId: number;
    gameDate: string;
    opponent: string;
    gameType: string | null;
    ourScore: number | null;
    opponentScore: number | null;
    status: string;
    batting: {
      ab: number;
      runs: number;
      hits: number;
      doubles: number;
      triples: number;
      hr: number;
      rbi: number;
      bb: number;
      k: number;
      hbp: number;
      sac: number;
      sb: number;
    } | null;
    pitching: { pitches: number; notes: string | null } | null;
  };
  const byGame = new Map<number, GameLogRow>();
  for (const r of battingRows) {
    byGame.set(r.gameId, {
      gameId: r.gameId,
      gameDate: r.gameDate.toISOString(),
      opponent: r.opponent,
      gameType: r.gameType,
      ourScore: r.ourScore,
      opponentScore: r.opponentScore,
      status: r.status,
      batting: {
        ab: r.ab,
        runs: r.runs,
        hits: r.hits,
        doubles: r.doubles,
        triples: r.triples,
        hr: r.hr,
        rbi: r.rbi,
        bb: r.bb,
        k: r.k,
        hbp: r.hbp,
        sac: r.sac,
        sb: r.sb,
      },
      pitching: null,
    });
  }
  for (const r of pitchingRows) {
    const cur = byGame.get(r.gameId);
    if (cur) {
      cur.pitching = { pitches: r.pitches, notes: r.notes };
    } else {
      byGame.set(r.gameId, {
        gameId: r.gameId,
        gameDate: r.gameDate.toISOString(),
        opponent: r.opponent,
        gameType: r.gameType,
        ourScore: r.ourScore,
        opponentScore: r.opponentScore,
        status: r.status,
        batting: null,
        pitching: { pitches: r.pitches, notes: r.notes },
      });
    }
  }
  const games = Array.from(byGame.values()).sort(
    (a, b) => new Date(b.gameDate).getTime() - new Date(a.gameDate).getTime(),
  );
  // `desc` is imported above so future callers can reuse it for any
  // server-side ordering. Keep it referenced so the ESM bundler can't
  // tree-shake the import away mid-edit.
  void desc;
  res.json({ player, games });
});

export default router;
