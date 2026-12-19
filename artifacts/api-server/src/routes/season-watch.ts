import { randomBytes } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, gamesTable, seasonWatchLinksTable, type SeasonWatchLink } from "@workspace/db";
import { assertPermission } from "../lib/permissions";
import { teamSport } from "../lib/team-sport";

/**
 * Coach-side controls for a basketball team's season follow link: one link
 * for every game on the schedule (the page is routes/watch.ts,
 * `/watch/team/:token`). Off until a coach turns it on. Per-game links
 * (routes/game-watch.ts) are separate and keep working either way.
 *
 * The token is only ever sent to coaches who can change it, so even reading
 * the settings needs full access.
 */
const router: IRouter = Router();
router.use("/season-watch", assertPermission("full"));

const newToken = () => randomBytes(24).toString("base64url");

const Body = z.object({
  /** Off deletes the link: the token stops working at once. */
  enabled: z.boolean(),
  /** Replace the token: the old link stops working at once. */
  newLink: z.boolean().optional(),
  showNames: z.boolean().optional(),
});

const HideParams = z.object({ id: z.coerce.number().int().positive() });
const HideBody = z.object({ hidden: z.boolean() });

async function current(userId: string) {
  const [link] = await db.select().from(seasonWatchLinksTable).where(eq(seasonWatchLinksTable.userId, userId));
  return link ?? null;
}

const view = (link: SeasonWatchLink | null) => ({
  enabled: !!link,
  token: link?.token ?? null,
  showNames: link?.showNames ?? false,
  hiddenGameIds: link?.hiddenGameIds ?? [],
});

router.get("/season-watch", async (req, res): Promise<void> => {
  const userId = req.ownerUserId!;
  res.json({ sport: await teamSport(userId), ...view(await current(userId)) });
});

router.put("/season-watch", async (req, res): Promise<void> => {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message });
    return;
  }
  const userId = req.ownerUserId!;
  const d = parsed.data;
  if (!d.enabled) {
    await db.delete(seasonWatchLinksTable).where(eq(seasonWatchLinksTable.userId, userId));
    res.json(view(null));
    return;
  }
  if ((await teamSport(userId)) !== "basketball") {
    res.status(400).json({ error: "Season links are for basketball teams. Share baseball games one at a time." });
    return;
  }
  const now = new Date();
  const set: Partial<typeof seasonWatchLinksTable.$inferInsert> = { updatedAt: now };
  if (d.newLink) set.token = newToken();
  if (d.showNames !== undefined) set.showNames = d.showNames;
  const [link] = await db
    .insert(seasonWatchLinksTable)
    .values({ userId, token: newToken(), showNames: d.showNames ?? false })
    .onConflictDoUpdate({ target: seasonWatchLinksTable.userId, set })
    .returning();
  res.json(view(link));
});

/** Take one game off the season page, or put it back. */
router.put("/season-watch/games/:id", async (req, res): Promise<void> => {
  const params = HideParams.safeParse(req.params);
  const parsed = HideBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Bad game id" : parsed.error.issues[0]?.message });
    return;
  }
  const userId = req.ownerUserId!;
  const id = params.data.id;
  const [game] = await db
    .select({ id: gamesTable.id })
    .from(gamesTable)
    .where(and(eq(gamesTable.id, id), eq(gamesTable.userId, userId), isNull(gamesTable.deletedAt)));
  if (!game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  // In one statement, so two coaches hiding games at once don't undo each other.
  const hiddenGameIds = parsed.data.hidden
    ? sql`array_append(array_remove(${seasonWatchLinksTable.hiddenGameIds}, ${id}::integer), ${id}::integer)`
    : sql`array_remove(${seasonWatchLinksTable.hiddenGameIds}, ${id}::integer)`;
  const [link] = await db
    .update(seasonWatchLinksTable)
    .set({ hiddenGameIds, updatedAt: new Date() })
    .where(eq(seasonWatchLinksTable.userId, userId))
    .returning();
  if (!link) {
    res.status(404).json({ error: "The season link is off" });
    return;
  }
  res.json(view(link));
});

export default router;
