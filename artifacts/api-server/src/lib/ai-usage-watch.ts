import { desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import {
  db,
  aiUsageLogTable,
  aiTokenUsageTable,
  ownerAlertsTable,
  teamSettingsTable,
  DEFAULT_TEAM_NAME,
} from "@workspace/db";
import { logger } from "./logger";
import { onAiUsage, type AiUsageSample } from "./ai";
import { onAiServerCap } from "./ai-usage";
import { getAccountsLite, normalizeEmail } from "./accounts";
import { getMasterAdminUserIds } from "./permissions";
import { appUrl, emailEnabled, sendEmail, type SendResult } from "./email";
import {
  ALERT_REPEAT_MS,
  NO_TOKENS,
  alertEmail,
  alertsDue,
  hourBucket,
  type AlertKind,
  type TokenTotals,
  type UsageSnapshot,
} from "./ai-usage-rules";

/**
 * Watches what the AI costs and tells the owner when it's high.
 *
 *  - Every OpenAI answer's token counts are added to `ai_token_usage`, one
 *    row per hour and model (numbers only).
 *  - Every ten minutes, and at once when the whole-app cap turns a coach
 *    away, the last 24 hours are compared with the limits in
 *    ai-usage-rules.ts. Past one, the owner gets one email of that kind a
 *    day, by Resend (Railway blocks SMTP).
 *
 * Nothing here may break a coach's request: every database and mail step is
 * caught, and before lib/db/sql/ai-usage-alerts.sql is applied it simply
 * records nothing and still alerts on the request count.
 */

const CHECK_EVERY_MS = 10 * 60 * 1000;
const FIRST_CHECK_MS = 60 * 1000;
const NUDGE_GAP_MS = 60 * 1000;
const KEEP_TOKEN_ROWS_MS = 400 * 24 * 60 * 60 * 1000;
const KEEP_ALERT_ROWS_MS = 90 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A broken table would otherwise log on every AI call. */
let lastRecordWarningAt = 0;

/** Adds one answer's tokens to its hour. Never throws. */
export async function recordAiTokens(sample: AiUsageSample, now: Date = new Date()): Promise<void> {
  try {
    await db
      .insert(aiTokenUsageTable)
      .values({
        hour: hourBucket(now),
        model: sample.model.slice(0, 80),
        calls: 1,
        inputTokens: sample.inputTokens,
        cachedInputTokens: sample.cachedInputTokens,
        outputTokens: sample.outputTokens,
      })
      .onConflictDoUpdate({
        target: [aiTokenUsageTable.hour, aiTokenUsageTable.model],
        set: {
          calls: sql`${aiTokenUsageTable.calls} + 1`,
          inputTokens: sql`${aiTokenUsageTable.inputTokens} + ${sample.inputTokens}`,
          cachedInputTokens: sql`${aiTokenUsageTable.cachedInputTokens} + ${sample.cachedInputTokens}`,
          outputTokens: sql`${aiTokenUsageTable.outputTokens} + ${sample.outputTokens}`,
        },
      });
  } catch (err) {
    if (Date.now() - lastRecordWarningAt > 60 * 60 * 1000) {
      lastRecordWarningAt = Date.now();
      logger.warn({ errName: (err as Error)?.name }, "AI token usage not recorded (is lib/db/sql/ai-usage-alerts.sql applied?)");
    }
  }
}

/**
 * Tokens billed since `since` (rounded down to its hour, so up to an hour
 * more than asked). Null when the table can't be read.
 */
export async function tokenTotalsSince(since: Date): Promise<TokenTotals | null> {
  try {
    const [row] = await db
      .select({
        calls: sql<number>`coalesce(sum(${aiTokenUsageTable.calls}), 0)`,
        inputTokens: sql<number>`coalesce(sum(${aiTokenUsageTable.inputTokens}), 0)`,
        cachedInputTokens: sql<number>`coalesce(sum(${aiTokenUsageTable.cachedInputTokens}), 0)`,
        outputTokens: sql<number>`coalesce(sum(${aiTokenUsageTable.outputTokens}), 0)`,
      })
      .from(aiTokenUsageTable)
      .where(gte(aiTokenUsageTable.hour, hourBucket(since)));
    if (!row) return { ...NO_TOKENS };
    return {
      calls: Number(row.calls),
      inputTokens: Number(row.inputTokens),
      cachedInputTokens: Number(row.cachedInputTokens),
      outputTokens: Number(row.outputTokens),
    };
  } catch {
    return null;
  }
}

/** The last 24 hours: counted requests, tokens, and the busiest teams. */
export async function usageSnapshot(now: Date = new Date()): Promise<UsageSnapshot> {
  const since = new Date(now.getTime() - DAY_MS);
  const requests = sql<number>`count(*)`;
  const teams = await db
    .select({ ownerUserId: aiUsageLogTable.ownerUserId, requests })
    .from(aiUsageLogTable)
    .where(gte(aiUsageLogTable.createdAt, since))
    .groupBy(aiUsageLogTable.ownerUserId)
    .orderBy(desc(requests));
  const requests24h = teams.reduce((sum, team) => sum + Number(team.requests), 0);

  const top = teams.slice(0, 3);
  const names = new Map<string, string>();
  if (top.length > 0) {
    const rows = await db
      .select({ userId: teamSettingsTable.userId, teamName: teamSettingsTable.teamName })
      .from(teamSettingsTable)
      .where(inArray(teamSettingsTable.userId, top.map((team) => team.ownerUserId)));
    for (const row of rows) names.set(row.userId, row.teamName ?? DEFAULT_TEAM_NAME);
  }

  return {
    requests24h,
    tokens24h: await tokenTotalsSince(since),
    topTeams: top.map((team) => ({
      name: (names.get(team.ownerUserId) ?? DEFAULT_TEAM_NAME).slice(0, 60),
      requests: Number(team.requests),
    })),
  };
}

/**
 * Where the alert goes: `OWNER_ALERT_EMAIL` (one address, or several with
 * commas) if set, otherwise the master admins' own sign-in emails.
 */
export async function alertRecipients(): Promise<string[]> {
  const typed = (process.env.OWNER_ALERT_EMAIL ?? "")
    .split(",")
    .map((value) => normalizeEmail(value))
    .filter((value): value is string => !!value);
  if (typed.length > 0) return Array.from(new Set(typed)).slice(0, 5);
  try {
    const accounts = await getAccountsLite(Array.from(getMasterAdminUserIds()));
    const emails = Array.from(accounts.values())
      .map((account) => normalizeEmail(account.email))
      .filter((value): value is string => !!value);
    return Array.from(new Set(emails)).slice(0, 5);
  } catch {
    return [];
  }
}

/** Sends one message to every recipient; "sent" if any copy went out. */
async function sendToOwner(subject: string, text: string): Promise<{ result: SendResult; recipients: number }> {
  const recipients = await alertRecipients();
  if (recipients.length === 0 || !emailEnabled()) return { result: "skipped", recipients: recipients.length };
  let result: SendResult = "failed";
  for (const to of recipients) {
    const one = await sendEmail({ to, subject, text, prefer: "resend" });
    if (one === "sent") result = "sent";
    else if (one === "skipped" && result !== "sent") result = "skipped";
  }
  return { result, recipients: recipients.length };
}

/** Used only while `owner_alerts` can't be reached, so an alert still goes out once. */
const sentInMemory = new Map<AlertKind, number>();

type Claim = { kind: AlertKind; id: number | null };

/**
 * Marks `kind` as sent now unless one went out in the last day. The mark
 * comes first so two looks at once can't both send; `release` takes it
 * back when the mail didn't go.
 */
async function claim(kind: AlertKind, now: Date): Promise<Claim | null> {
  const cutoff = new Date(now.getTime() - ALERT_REPEAT_MS);
  try {
    const result = await db.execute<{ id: number }>(sql`
      insert into owner_alerts (kind, sent_at)
      select ${kind}, ${now}
      where not exists (
        select 1 from owner_alerts where kind = ${kind} and sent_at > ${cutoff}
      )
      returning id
    `);
    const id = result.rows[0]?.id;
    return id == null ? null : { kind, id: Number(id) };
  } catch {
    const last = sentInMemory.get(kind) ?? 0;
    if (last > cutoff.getTime()) return null;
    sentInMemory.set(kind, now.getTime());
    return { kind, id: null };
  }
}

async function release(held: Claim): Promise<void> {
  sentInMemory.delete(held.kind);
  if (held.id == null) return;
  try {
    await db.delete(ownerAlertsTable).where(eq(ownerAlertsTable.id, held.id));
  } catch {
    // The row stays; that kind is then quiet for a day.
  }
}

async function prune(now: Date): Promise<void> {
  try {
    await db.delete(aiTokenUsageTable).where(lt(aiTokenUsageTable.hour, new Date(now.getTime() - KEEP_TOKEN_ROWS_MS)));
    await db.delete(ownerAlertsTable).where(lt(ownerAlertsTable.sentAt, new Date(now.getTime() - KEEP_ALERT_ROWS_MS)));
  } catch {
    // Tables not there yet, or the database is busy: try again next time.
  }
}

export type CheckOutcome = { due: AlertKind[]; alerted: AlertKind[]; result: SendResult | "quiet" };

let checking: Promise<CheckOutcome> | null = null;

/**
 * Looks at the last 24 hours and emails the owner about anything newly over
 * a limit. One look at a time; never throws.
 */
export function runAiUsageCheck(now: Date = new Date()): Promise<CheckOutcome> {
  checking ??= check(now).finally(() => {
    checking = null;
  });
  return checking;
}

async function check(now: Date): Promise<CheckOutcome> {
  try {
    const snapshot = await usageSnapshot(now);
    const due = alertsDue(snapshot);
    if (due.length === 0) return { due, alerted: [], result: "quiet" };

    const held: Claim[] = [];
    for (const kind of due) {
      const one = await claim(kind, now);
      if (one) held.push(one);
    }
    if (held.length === 0) return { due, alerted: [], result: "quiet" };

    const kinds = held.map((one) => one.kind);
    const message = alertEmail(kinds, snapshot, `${appUrl()}/admin`);
    const { result, recipients } = await sendToOwner(message.subject, message.text);
    if (result !== "sent") {
      for (const one of held) await release(one);
      logger.error(
        { kinds, result, recipients, requests24h: snapshot.requests24h },
        "AI usage is high but the owner alert did not go out (needs RESEND_API_KEY and a recipient: OWNER_ALERT_EMAIL or a master admin's sign-in email)",
      );
      return { due, alerted: [], result };
    }
    logger.warn({ kinds, recipients, requests24h: snapshot.requests24h }, "AI usage alert sent to the owner");
    return { due, alerted: kinds, result };
  } catch (err) {
    logger.warn({ errName: (err as Error)?.name }, "AI usage check failed");
    return { due: [], alerted: [], result: "failed" };
  } finally {
    await prune(now);
  }
}

/** A test message with the real current numbers, for the admin page's button. */
export async function sendTestAlert(now: Date = new Date()): Promise<{ result: SendResult; recipients: number }> {
  const snapshot = await usageSnapshot(now);
  const message = alertEmail([], snapshot, `${appUrl()}/admin`);
  return sendToOwner(
    "Lineup Lab: test alert",
    `This is a test. If AI usage gets high, an email like the one below comes to this address.\n\n---\n\n${message.text}`,
  );
}

/** For the admin page: can an alert reach anyone, and when did the last one go. */
export async function alertStatus(): Promise<{ emailReady: boolean; recipients: number; lastAlertAt: string | null }> {
  const recipients = (await alertRecipients()).length;
  let lastAlertAt: string | null = null;
  try {
    const [row] = await db
      .select({ sentAt: ownerAlertsTable.sentAt })
      .from(ownerAlertsTable)
      .orderBy(desc(ownerAlertsTable.sentAt))
      .limit(1);
    if (row?.sentAt) lastAlertAt = new Date(row.sentAt).toISOString();
  } catch {
    // Table not there yet.
  }
  return { emailReady: recipients > 0 && !!process.env.RESEND_API_KEY, recipients, lastAlertAt };
}

let started = false;
let lastNudgeAt = 0;

/** Starts counting tokens and the ten-minute look. Call once, at boot. */
export function startAiUsageWatch(): void {
  if (started) return;
  started = true;
  onAiUsage((sample) => {
    void recordAiTokens(sample);
  });
  onAiServerCap(() => {
    if (Date.now() - lastNudgeAt < NUDGE_GAP_MS) return;
    lastNudgeAt = Date.now();
    void runAiUsageCheck();
  });
  setTimeout(() => void runAiUsageCheck(), FIRST_CHECK_MS).unref();
  setInterval(() => void runAiUsageCheck(), CHECK_EVERY_MS).unref();
  logger.info("AI usage watch started");
}
