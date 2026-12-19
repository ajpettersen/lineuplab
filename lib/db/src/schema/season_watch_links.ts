import { pgTable, text, timestamp, integer, boolean } from "drizzle-orm/pg-core";

/**
 * A basketball team's season follow link: one link for every game on the
 * team's schedule, so a coach shares once instead of game by game. The page
 * it opens (routes/watch.ts, `/watch/team/:token`) shows the live game when
 * there is one, otherwise the next game, otherwise the last one.
 *
 * One row per team, and only while the link is on: turning it off deletes
 * the row, so the old token stops working at once. Off by default (no row).
 *
 * Its own table rather than columns on `games`/`team_settings`, so a deploy
 * that runs ahead of this migration only breaks the season link itself,
 * never the queries every page makes.
 */
export const seasonWatchLinksTable = pgTable("season_watch_links", {
  /** The team's owner id (the same data scope as `games.user_id`). */
  userId: text("user_id").primaryKey(),
  /** 24 random bytes, base64url: the only key to the public page. */
  token: text("token").notNull().unique(),
  /**
   * First names of players who score. Off by default: then players are
   * shown by number. A last name never goes out either way.
   */
  showNames: boolean("show_names").notNull().default(false),
  /** Games the coach took off the season page. Per-game links are unaffected. */
  hiddenGameIds: integer("hidden_game_ids").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type SeasonWatchLink = typeof seasonWatchLinksTable.$inferSelect;
