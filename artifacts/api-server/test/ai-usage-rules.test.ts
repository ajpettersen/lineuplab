import assert from "node:assert/strict";
import {
  AI_BUDGETS,
  ALERT_THRESHOLDS,
  alertEmail,
  alertsDue,
  capMessage,
  capReached,
  estimateUsd,
  hourBucket,
  tokensFromUsage,
  type AiPrices,
  type UsageSnapshot,
} from "../src/lib/ai-usage-rules";

// Defaults.
assert.deepEqual(AI_BUDGETS, { team: 150, user: 200, server: 600 });
assert.deepEqual(ALERT_THRESHOLDS, { requests: 100, spendUsd: 5, serverBudget: 600 });

// --- Caps: team, then the coach across teams, then the whole app.
const budgets = { team: 150, user: 200, server: 600 };
assert.equal(capReached({ team: 0, user: 0, server: 0 }, 1, budgets), null);
assert.equal(capReached({ team: 149, user: 149, server: 149 }, 1, budgets), null, "the 150th request is allowed");
assert.equal(capReached({ team: 150, user: 150, server: 150 }, 1, budgets), "team");
assert.equal(capReached({ team: 148, user: 148, server: 148 }, 4, budgets), "team", "a batch is all or nothing");
// A coach who made a second team: that team is fresh, the coach isn't.
assert.equal(capReached({ team: 50, user: 200, server: 200 }, 1, budgets), "user");
assert.equal(capReached({ team: 50, user: 199, server: 250 }, 1, budgets), null);
// Many coaches, none over their own limits, but the app is full.
assert.equal(capReached({ team: 10, user: 10, server: 600 }, 1, budgets), "server");
assert.equal(capReached({ team: 10, user: 10, server: 598 }, 3, budgets), "server");
assert.match(capMessage("team", budgets), /This team has reached its AI usage limit \(150 requests/);
assert.match(capMessage("user", budgets), /200 requests in the last 24 hours, across all your teams/);
assert.match(capMessage("server", budgets), /resting/);
assert.doesNotMatch(capMessage("server", budgets), /\d/, "the app-wide message gives no number to aim at");

// --- Price: fresh input, cached input and output each at their own rate.
const prices: AiPrices = { input: 1.75, cachedInput: 0.175, output: 14 };
const usd = (inputTokens: number, cachedInputTokens: number, outputTokens: number) =>
  estimateUsd({ calls: 1, inputTokens, cachedInputTokens, outputTokens }, prices);
assert.equal(usd(1_000_000, 0, 0), 1.75);
assert.equal(usd(0, 0, 1_000_000), 14);
assert.equal(usd(1_000_000, 1_000_000, 0), 0.175);
assert.ok(Math.abs(usd(2_000, 1_000, 500) - (1_000 * 1.75 + 1_000 * 0.175 + 500 * 14) / 1e6) < 1e-12);
assert.equal(usd(100, 5_000, 0), usd(100, 100, 0), "cached can't be more than was sent");
assert.equal(usd(-5, -5, -5), 0);

// --- Reading OpenAI's usage block.
assert.deepEqual(
  tokensFromUsage({ prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 1000 } }),
  { inputTokens: 1200, cachedInputTokens: 1000, outputTokens: 300 },
);
assert.deepEqual(tokensFromUsage({ prompt_tokens: 10, completion_tokens: 2 }), {
  inputTokens: 10,
  cachedInputTokens: 0,
  outputTokens: 2,
});
assert.equal(tokensFromUsage(undefined), null);
assert.equal(tokensFromUsage(null), null);
assert.equal(tokensFromUsage({}), null);
assert.equal(tokensFromUsage({ prompt_tokens: "12", completion_tokens: NaN }), null);
assert.deepEqual(
  tokensFromUsage({ prompt_tokens: 5, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 99 } }),
  { inputTokens: 5, cachedInputTokens: 5, outputTokens: 1 },
);

// --- Hours.
assert.equal(hourBucket(new Date("2026-12-18T23:59:59.999Z")).toISOString(), "2026-12-18T23:00:00.000Z");
assert.equal(hourBucket(new Date("2026-12-19T00:00:00.000Z")).toISOString(), "2026-12-19T00:00:00.000Z");

// --- When the owner hears about it.
const thresholds = { requests: 100, spendUsd: 5, serverBudget: 600 };
const snap = (requests24h: number, outputTokens: number | null): UsageSnapshot => ({
  requests24h,
  tokens24h: outputTokens == null ? null : { calls: 3, inputTokens: 0, cachedInputTokens: 0, outputTokens },
  topTeams: [
    { name: "Sharks 10U", requests: 80 },
    { name: "My Team", requests: 12 },
  ],
});
assert.deepEqual(alertsDue(snap(57, 0), thresholds, prices), [], "an ordinary busy day stays quiet");
assert.deepEqual(alertsDue(snap(99, 0), thresholds, prices), []);
assert.deepEqual(alertsDue(snap(100, 0), thresholds, prices), ["ai-requests"]);
// $14 per million out: 357,143 tokens is $5.
assert.deepEqual(alertsDue(snap(3, 357_142), thresholds, prices), []);
assert.deepEqual(alertsDue(snap(3, 357_143), thresholds, prices), ["ai-spend"], "admin-only spend still alerts");
assert.deepEqual(alertsDue(snap(600, 400_000), thresholds, prices), ["ai-cap", "ai-spend", "ai-requests"]);
assert.deepEqual(alertsDue(snap(100, null), thresholds, prices), ["ai-requests"], "no token table: requests still alert");

// --- The email.
const high = alertEmail(["ai-requests"], snap(120, 100_000), "https://example.test/admin", thresholds, prices);
assert.equal(high.subject, "Lineup Lab: AI usage is high");
assert.match(high.text, /- 120 AI requests \(you're told at 100; AI pauses at 600\)/);
assert.match(high.text, /About \$1\.40 at OpenAI's list price \(you're told at \$5\.00\)/);
assert.match(high.text, /- Sharks 10U: 80\n- My Team: 12/);
assert.match(high.text, /https:\/\/example\.test\/admin/);
const paused = alertEmail(["ai-cap", "ai-requests"], snap(600, null), "https://example.test/admin", thresholds, prices);
assert.equal(paused.subject, "Lineup Lab: AI features are paused (daily limit reached)");
assert.match(paused.text, /limit of 600 AI requests in 24 hours/);
assert.match(paused.text, /Cost estimate not available/);

console.log("ai-usage-rules: all checks passed");
