// The AI caps, token counting and the owner's "usage is high" email against a
// real, local database, with a pretend OpenAI and a pretend Resend. Makes its
// own rows and removes them. Needs DATABASE_URL on this machine with nothing
// in the three usage tables from the last day (it counts the whole app, so
// someone else's rows would change the answers), and the small limits the
// package.json script sets: team 5, coach 8, app 12, alert at 10 requests / $1.
import assert from "node:assert/strict";
import http from "node:http";
import type { Request } from "express";
import { gte, like, sql } from "drizzle-orm";
import { db, pool, aiUsageLogTable, aiTokenUsageTable, ownerAlertsTable, teamSettingsTable } from "@workspace/db";
import { createChatCompletion } from "../src/lib/ai";
import { chargeAiCall, onAiServerCap } from "../src/lib/ai-usage";
import { AI_BUDGETS, ALERT_THRESHOLDS } from "../src/lib/ai-usage-rules";
import {
  alertStatus,
  recordAiTokens,
  runAiUsageCheck,
  sendTestAlert,
  startAiUsageWatch,
  tokenTotalsSince,
  usageSnapshot,
} from "../src/lib/ai-usage-watch";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("ai-usage-watch test only runs against a database on this machine");
assert.deepEqual(AI_BUDGETS, { team: 5, user: 8, server: 12 }, "run it through `pnpm run test:ai-usage-watch`, which sets the small limits");
assert.deepEqual(ALERT_THRESHOLDS, { requests: 10, spendUsd: 1, serverBudget: 12 });

const DAY = 24 * 60 * 60 * 1000;
const started = new Date();
const dayAgo = new Date(started.getTime() - DAY - 60 * 60 * 1000);

const count = async (table: "ai_usage_log" | "ai_token_usage" | "owner_alerts", column: string): Promise<number> => {
  const result = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} >= ${dayAgo}`,
  );
  return Number(result.rows[0]?.n ?? 0);
};
for (const [table, column] of [["ai_usage_log", "created_at"], ["ai_token_usage", "hour"], ["owner_alerts", "sent_at"]] as const) {
  if ((await count(table, column)) > 0) throw new Error(`ai-usage-watch test needs ${table} to be quiet for the last day; use an empty local database`);
}

const tag = `test_aiuse_${Date.now()}`;
const admin = `${tag}_admin`;
process.env.MASTER_ADMIN_USER_IDS = admin;
process.env.OWNER_ALERT_EMAIL = "owner@example.test";
process.env.RESEND_API_KEY = "re_test_key";
// A mail login that could never work: the alert must not try it.
process.env.SMTP_USER = "nobody@example.test";
process.env.SMTP_PASS = "not-a-password";

const as = (userId: string, ownerUserId: string) => ({ userId, ownerUserId }) as unknown as Request;
const charge = (userId: string, team: string, units = 1) => chargeAiCall(as(userId, team), "test", units);

// --- Pretend Resend: every send goes through global fetch.
type Sent = { to: string[]; subject: string; text: string };
const sent: Sent[] = [];
let resendStatus = 200;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith("https://api.resend.com/")) return realFetch(input, init);
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer re_test_key");
  if (resendStatus !== 200) return new Response("no", { status: resendStatus });
  sent.push(JSON.parse(String(init?.body)) as Sent);
  return new Response("{}", { status: 200 });
}) as typeof fetch;

// --- Pretend OpenAI on the port the script's base URL names.
const openaiPort = Number(new URL(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL!).port);
const fakeOpenAi = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 1,
        model: "gpt-5.2-test",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
        usage: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500, prompt_tokens_details: { cached_tokens: 1000 } },
      }),
    );
  });
});
await new Promise<void>((resolve) => fakeOpenAi.listen(openaiPort, "127.0.0.1", resolve));

try {
  // --- Caps. One team: 5.
  const t1 = `${tag}_team1`;
  const t2 = `${tag}_team2`;
  const t3 = `${tag}_team3`;
  const coachA = `${tag}_a`;
  const coachB = `${tag}_b`;
  const coachC = `${tag}_c`;
  await db.insert(teamSettingsTable).values({ userId: t1, teamName: "Sharks 10U", teamShortName: "Sharks" });

  let capNudges = 0;
  onAiServerCap(() => {
    capNudges += 1;
  });

  for (let i = 0; i < 5; i += 1) assert.deepEqual(await charge(coachA, t1), { ok: true });
  const overTeam = await charge(coachA, t1);
  assert.equal(overTeam.ok, false);
  assert.ok(!overTeam.ok && overTeam.status === 429 && /This team has reached its AI usage limit \(5 requests/.test(overTeam.error));

  // A second team doesn't buy the same coach more than 8 in all.
  assert.deepEqual(await charge(coachA, t2, 3), { ok: true });
  const overUser = await charge(coachA, t2);
  assert.ok(!overUser.ok && overUser.status === 429 && /across all your teams/.test(overUser.error));
  // Another coach on that team still can: 9, 10.
  assert.deepEqual(await charge(coachB, t2, 2), { ok: true });
  // A batch is all or nothing: 10 + 3 > 12.
  const overBatch = await charge(coachC, t3, 3);
  assert.ok(!overBatch.ok && /resting/.test(overBatch.error));
  assert.equal(capNudges, 1, "the owner's check is nudged when the app-wide cap turns someone away");
  assert.deepEqual(await charge(coachC, t3, 2), { ok: true }); // 11, 12
  const overServer = await charge(coachB, t3);
  assert.ok(!overServer.ok && overServer.status === 429 && /resting/.test(overServer.error));
  assert.equal(capNudges, 2);

  // Master admins: never stopped, never counted.
  assert.deepEqual(await charge(admin, t3, 4), { ok: true });
  assert.equal(await count("ai_usage_log", "created_at"), 12);

  // --- Tokens: the wrapper reports every answer, the watch adds it to its hour.
  startAiUsageWatch();
  // Starting the watch takes over the cap listener; the nudge it sends would
  // run a real check under this test's feet, so count them again instead.
  onAiServerCap(() => {
    capNudges += 1;
  });
  await createChatCompletion({ messages: [{ role: "user", content: "hi" }], max_completion_tokens: 5 });
  await createChatCompletion({ messages: [{ role: "user", content: "hi" }], max_completion_tokens: 5 });
  let tokens = await tokenTotalsSince(dayAgo);
  for (let i = 0; i < 40 && (tokens?.calls ?? 0) < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    tokens = await tokenTotalsSince(dayAgo);
  }
  assert.deepEqual(tokens, { calls: 2, inputTokens: 2400, cachedInputTokens: 2000, outputTokens: 600 });
  const rows = await db.select().from(aiTokenUsageTable).where(gte(aiTokenUsageTable.hour, dayAgo));
  assert.equal(rows.length, 1, "one row per hour and model");
  assert.equal(rows[0]!.model, "gpt-5.2-test");

  // --- The last day, as the alert sees it.
  const snapshot = await usageSnapshot();
  assert.equal(snapshot.requests24h, 12);
  assert.deepEqual(snapshot.topTeams, [
    { name: "Sharks 10U", requests: 5 },
    { name: "My Team", requests: 5 },
    { name: "My Team", requests: 2 },
  ]);

  // --- The alert. 12 requests: over the alert line (10) and at the cap (12).
  // Spend so far is about half a cent, so no spend alert yet.
  const first = await runAiUsageCheck();
  assert.deepEqual(first, { due: ["ai-cap", "ai-requests"], alerted: ["ai-cap", "ai-requests"], result: "sent" });
  assert.equal(sent.length, 1, "one email covers both, by Resend and not SMTP");
  assert.deepEqual(sent[0]!.to, ["owner@example.test"]);
  assert.equal(sent[0]!.subject, "Lineup Lab: AI features are paused (daily limit reached)");
  assert.match(sent[0]!.text, /- 12 AI requests \(you're told at 10; AI pauses at 12\)/);
  assert.match(sent[0]!.text, /- Sharks 10U: 5/);
  assert.match(sent[0]!.text, /2 answers, 2,400 tokens in, 600 out/);

  // Ten minutes later: same numbers, nothing more is sent.
  assert.deepEqual(await runAiUsageCheck(), { due: ["ai-cap", "ai-requests"], alerted: [], result: "quiet" });
  assert.equal(sent.length, 1);

  // Spend passes $1 (admins' tokens count): only the new kind is sent.
  await recordAiTokens({ model: "gpt-5.2-test", inputTokens: 0, cachedInputTokens: 0, outputTokens: 100_000 });
  const second = await runAiUsageCheck();
  assert.deepEqual(second.alerted, ["ai-spend"]);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.subject, "Lineup Lab: AI usage is high");
  assert.match(sent[1]!.text, /About \$1\.41 at OpenAI's list price \(you're told at \$1\.00\)/);
  assert.equal(await count("owner_alerts", "sent_at"), 3);

  // --- Mail down: nothing is marked sent, so the next look tries again.
  await db.delete(ownerAlertsTable).where(gte(ownerAlertsTable.sentAt, dayAgo));
  resendStatus = 500;
  const failed = await runAiUsageCheck();
  assert.deepEqual({ alerted: failed.alerted, result: failed.result }, { alerted: [], result: "failed" });
  assert.equal(await count("owner_alerts", "sent_at"), 0);
  resendStatus = 200;
  assert.equal((await runAiUsageCheck()).result, "sent");
  assert.equal(sent.length, 3);
  assert.equal(await count("owner_alerts", "sent_at"), 3);

  // --- The admin page's pieces.
  assert.deepEqual(await sendTestAlert(), { result: "sent", recipients: 1 });
  assert.equal(sent[3]!.subject, "Lineup Lab: test alert");
  assert.match(sent[3]!.text, /^This is a test\./);
  const status = await alertStatus();
  assert.equal(status.emailReady, true);
  assert.equal(status.recipients, 1);
  assert.ok(status.lastAlertAt && Date.parse(status.lastAlertAt) >= started.getTime() - 1000);

  // No address and no admin account: skipped, and said so.
  delete process.env.OWNER_ALERT_EMAIL;
  assert.deepEqual(await sendTestAlert(), { result: "skipped", recipients: 0 });
  assert.equal((await alertStatus()).emailReady, false);

  console.log("ai-usage-watch: all checks passed");
} finally {
  globalThis.fetch = realFetch;
  await db.delete(aiUsageLogTable).where(like(aiUsageLogTable.ownerUserId, `${tag}%`));
  await db.delete(teamSettingsTable).where(like(teamSettingsTable.userId, `${tag}%`));
  await db.delete(aiTokenUsageTable).where(gte(aiTokenUsageTable.hour, dayAgo));
  await db.delete(ownerAlertsTable).where(gte(ownerAlertsTable.sentAt, dayAgo));
  await new Promise<void>((resolve) => fakeOpenAi.close(() => resolve()));
  fakeOpenAi.closeAllConnections?.();
  await pool.end();
}
