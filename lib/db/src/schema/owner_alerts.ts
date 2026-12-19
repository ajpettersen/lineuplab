import { pgTable, serial, text, timestamp, index } from "drizzle-orm/pg-core";

/**
 * Alerts already sent to the app's owner (today: "AI usage is high"), so
 * a restart or a second look ten minutes later doesn't send the same one
 * again. `kind` is a short fixed word, e.g. `ai-requests`, `ai-spend`,
 * `ai-cap`. Hand-applied SQL: lib/db/sql/ai-usage-alerts.sql.
 */
export const ownerAlertsTable = pgTable(
  "owner_alerts",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    kindSentIdx: index("owner_alerts_kind_sent_idx").on(t.kind, t.sentAt),
  }),
);

export type OwnerAlertRow = typeof ownerAlertsTable.$inferSelect;
