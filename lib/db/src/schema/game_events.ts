import { index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { gamesTable } from "./games";

/**
 * Append-only log of everything that happens in a live game: each pitch,
 * play, substitution and undo. Score, outs, bases, counts and pitch counts
 * are derived by replaying these (`@workspace/scoring`), never stored.
 *
 * `seq` orders the game; it's assigned server-side so two phones scoring
 * at once can't claim the same slot. `clientEventId` is generated on the
 * device and unique per game, so a retry after a dropped connection — the
 * normal case on dugout wifi — appends nothing the second time.
 *
 * Rows are never updated or deleted: an undo is another row pointing at
 * the event it cancels. Keeping the whole log is what lets a scoring bug
 * be fixed and past games recomputed.
 *
 * Production gets this table from ../../sql/game-events.sql.
 */
export const gameEventsTable = pgTable(
  "game_events",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    seq: integer("seq").notNull(),
    /** "pitch" | "play" | "position" | "inning_end" | "undo" */
    type: text("type").notNull(),
    /** The event body — shape per type, validated against @workspace/scoring. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Who tapped it, for an audit trail when two devices disagree. */
    createdByUserId: text("created_by_user_id"),
    clientEventId: text("client_event_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    gameSeq: uniqueIndex("game_events_game_id_seq_uidx").on(t.gameId, t.seq),
    dedupe: uniqueIndex("game_events_client_event_uidx").on(t.gameId, t.clientEventId),
    byGame: index("game_events_game_id_idx").on(t.gameId),
  }),
);

export type GameEventRow = typeof gameEventsTable.$inferSelect;
