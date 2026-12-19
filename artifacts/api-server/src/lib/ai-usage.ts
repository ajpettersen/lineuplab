import type { Request } from "express";
import { gte, sql } from "drizzle-orm";
import { db, aiUsageLogTable } from "@workspace/db";
import { isMasterAdmin } from "./permissions";
import { capMessage, capReached } from "./ai-usage-rules";

/**
 * Called when the whole-app cap turns a request away, so the owner's alert
 * doesn't wait for the next ten-minute look. Set at server start
 * (`startAiUsageWatch`); null in tests.
 */
let onServerCap: (() => void) | null = null;
export function onAiServerCap(listener: (() => void) | null): void {
  onServerCap = listener;
}

// The caps themselves (per team, per coach, whole app) and their wording
// live in ai-usage-rules.ts, which has no database so it can be tested.
export { AI_DAILY_TEAM_BUDGET, AI_DAILY_USER_BUDGET, AI_DAILY_SERVER_BUDGET } from "./ai-usage-rules";

export type AiChargeResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Reserve `units` AI requests for the current team and log them. Returns
 * `{ ok: false, status: 429 }` when the last 24 hours are already full for
 * this team, for this coach across all their teams (so making more teams
 * doesn't buy more), or for the whole app. Master admins are exempt
 * (they're debugging the system) and intentionally NOT recorded — their
 * calls would inflate the usage dashboard with noise that doesn't reflect
 * actual customer load. What they cost is still counted, in
 * `ai_token_usage` (see ai-usage-watch.ts).
 *
 * Mount AFTER `requireAuth` + `resolveTeamContext` so both
 * `req.userId` and `req.ownerUserId` are populated.
 *
 * Pass `units` > 1 for routes that fan out into multiple OpenAI calls
 * for a single user action (e.g. box-score import sends one request
 * per uploaded screenshot). The whole batch is checked against the cap
 * up-front and either fully charged or fully rejected — partial
 * fulfilment would be confusing and produce a half-result anyway.
 */
export async function chargeAiCall(
  req: Request,
  feature: string,
  units: number = 1,
): Promise<AiChargeResult> {
  const ownerUserId = req.ownerUserId;
  const callerUserId = req.userId;
  if (!ownerUserId || !callerUserId) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  if (units <= 0) return { ok: true };

  if (isMasterAdmin(callerUserId)) {
    // Exempt + unlogged. Skip both the budget read and the insert.
    return { ok: true };
  }

  // One pass over the last 24 hours (a small table, indexed on created_at)
  // gives all three counts.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [usedRow] = await db
    .select({
      team: sql<number>`count(*) filter (where ${aiUsageLogTable.ownerUserId} = ${ownerUserId})`,
      user: sql<number>`count(*) filter (where ${aiUsageLogTable.callerUserId} = ${callerUserId})`,
      server: sql<number>`count(*)`,
    })
    .from(aiUsageLogTable)
    .where(gte(aiUsageLogTable.createdAt, since));
  const cap = capReached(
    {
      team: Number(usedRow?.team ?? 0),
      user: Number(usedRow?.user ?? 0),
      server: Number(usedRow?.server ?? 0),
    },
    units,
  );
  if (cap) {
    if (cap === "server") {
      try {
        onServerCap?.();
      } catch {
        // Telling the owner must never change what the coach is told.
      }
    }
    return { ok: false, status: 429, error: capMessage(cap) };
  }

  await db.insert(aiUsageLogTable).values(
    Array.from({ length: units }, () => ({
      ownerUserId,
      callerUserId,
      feature,
    })),
  );
  return { ok: true };
}
