import { randomBytes } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, gamesTable } from "@workspace/db";
import { gateWrites } from "../lib/permissions";
import { hashPassword } from "../lib/passwords";

/**
 * Coach-side controls for a game's public watch link (the page itself is
 * routes/watch.ts, which is deliberately unauthenticated).
 *
 * Sharing a game is off until switched on. This used to be the only way to
 * share, deliberately per game; on 2026-12-19 AJ chose to add a season link
 * for basketball teams too (routes/season-watch.ts): one link for every game
 * on the schedule, still off until a coach turns it on. A game's own link
 * here is separate from it and keeps working either way. Baseball is per
 * game only.
 */
const router: IRouter = Router();
router.use("/games", gateWrites("full"));

const Params = z.object({ id: z.coerce.number().int().positive() });

const Body = z.object({
  /** Off revokes the link: the token is cleared and old links stop working. */
  enabled: z.boolean(),
  /** Blank keeps the current code; null removes it and makes the link open. */
  code: z.string().trim().min(4).max(64).nullish(),
  streamUrl: z.string().trim().max(500).nullish(),
  showNames: z.boolean().optional(),
  streamDelaySeconds: z.number().int().min(0).max(120).optional(),
});

/** Only the two services we embed, so a link can't point the page anywhere. */
function cleanStreamUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  const allowed = ["youtube.com", "youtu.be", "m.youtube.com", "facebook.com", "fb.watch"];
  if (!allowed.includes(host)) return null;
  url.protocol = "https:";
  return url.toString();
}

router.put("/games/:id/watch", async (req, res): Promise<void> => {
  const params = Params.safeParse(req.params);
  const parsed = Body.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Bad game id" : parsed.error.issues[0]?.message });
    return;
  }
  const userId = req.ownerUserId!;
  const [game] = await db
    .select({ id: gamesTable.id, token: gamesTable.watchToken })
    .from(gamesTable)
    .where(and(eq(gamesTable.id, params.data.id), eq(gamesTable.userId, userId), isNull(gamesTable.deletedAt)));
  if (!game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }

  const d = parsed.data;
  if (!d.enabled) {
    await db
      .update(gamesTable)
      .set({ watchToken: null, watchCodeHash: null })
      .where(eq(gamesTable.id, game.id));
    res.json({ enabled: false, token: null });
    return;
  }

  const token = game.token ?? randomBytes(24).toString("base64url");
  const patch: Record<string, unknown> = { watchToken: token };
  // undefined = leave the code alone; null = remove it; a string = replace it.
  if (d.code === null) patch.watchCodeHash = null;
  else if (typeof d.code === "string") patch.watchCodeHash = await hashPassword(d.code);
  if (d.streamUrl !== undefined) patch.streamUrl = cleanStreamUrl(d.streamUrl);
  if (d.showNames !== undefined) patch.watchShowNames = d.showNames;
  if (d.streamDelaySeconds !== undefined) patch.streamDelaySeconds = d.streamDelaySeconds;

  await db.update(gamesTable).set(patch).where(eq(gamesTable.id, game.id));
  const rejected = d.streamUrl ? cleanStreamUrl(d.streamUrl) === null : false;
  res.json({
    enabled: true,
    token,
    // Tell the coach rather than silently dropping what they pasted.
    streamUrlRejected: rejected,
  });
});

export default router;
