import { pgTable, text, timestamp, integer, bigint, primaryKey } from "drizzle-orm/pg-core";

/**
 * What the AI actually cost, by the hour: one row per clock hour (UTC) and
 * model, counting every OpenAI answer the server got back and the tokens
 * OpenAI billed for it. Unlike `ai_usage_log` this includes master admins
 * and the extra calls one "Ask Lineup Lab" question makes, because the
 * bill does too. Numbers only: nothing about who asked or what was said.
 *
 * `input_tokens` is everything sent, cached part included;
 * `cached_input_tokens` is the part OpenAI billed at its cheaper cached
 * rate. Hand-applied SQL: lib/db/sql/ai-usage-alerts.sql.
 */
export const aiTokenUsageTable = pgTable(
  "ai_token_usage",
  {
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    model: text("model").notNull(),
    calls: integer("calls").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    cachedInputTokens: bigint("cached_input_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.hour, t.model] }),
  }),
);

export type AiTokenUsageRow = typeof aiTokenUsageTable.$inferSelect;
