/**
 * The numbers and decisions behind "is AI usage too high?": the daily caps,
 * what a batch of tokens costs, when the owner hears about it, and what the
 * email says. No database and no network in here, so it can be tested alone;
 * `ai-usage.ts` applies the caps and `ai-usage-watch.ts` does the counting
 * and sending.
 *
 * The defaults sit well above any day the app had seen by December 2026,
 * so ordinary coaching never meets them. Each can be changed in Railway
 * without a deploy.
 */

function envNumber(name: string, fallback: number, whole: boolean): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = whole ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Requests one team may make in a rolling 24 hours. */
export const AI_DAILY_TEAM_BUDGET = envNumber("AI_DAILY_TEAM_BUDGET", 150, true);
/**
 * Requests one signed-in coach may make in a rolling 24 hours, across every
 * team they're on. Without it the team cap could be multiplied by making
 * more teams, which anyone can do.
 */
export const AI_DAILY_USER_BUDGET = envNumber("AI_DAILY_USER_BUDGET", 200, true);
/**
 * Requests the whole app may make in a rolling 24 hours. Past it, AI
 * features rest for everyone but master admins until older requests age
 * out.
 */
export const AI_DAILY_SERVER_BUDGET = envNumber("AI_DAILY_SERVER_BUDGET", 600, true);
/** The owner is told once the app has made this many requests in 24 hours. */
export const AI_ALERT_REQUESTS = envNumber("AI_ALERT_REQUESTS", 100, true);
/** …or once the estimated OpenAI cost of the last 24 hours reaches this. */
export const AI_ALERT_SPEND_USD = envNumber("AI_ALERT_SPEND_USD", 5, false);

export type AiBudgets = { team: number; user: number; server: number };
export const AI_BUDGETS: AiBudgets = {
  team: AI_DAILY_TEAM_BUDGET,
  user: AI_DAILY_USER_BUDGET,
  server: AI_DAILY_SERVER_BUDGET,
};

export type AiCap = "team" | "user" | "server";

/**
 * Which cap, if any, `units` more requests would break. `used` is what the
 * last 24 hours already hold for this team, this coach and the whole app.
 */
export function capReached(
  used: { team: number; user: number; server: number },
  units: number,
  budgets: AiBudgets = AI_BUDGETS,
): AiCap | null {
  if (used.team + units > budgets.team) return "team";
  if (used.user + units > budgets.user) return "user";
  if (used.server + units > budgets.server) return "server";
  return null;
}

/** What a coach is told when a cap stops their request. */
export function capMessage(cap: AiCap, budgets: AiBudgets = AI_BUDGETS): string {
  if (cap === "team") {
    return `This team has reached its AI usage limit (${budgets.team} requests in the last 24 hours). Try again later, or contact the app owner if you need more.`;
  }
  if (cap === "user") {
    return `You've reached your AI usage limit (${budgets.user} requests in the last 24 hours, across all your teams). Try again later, or contact the app owner if you need more.`;
  }
  return "Lineup Lab's AI features are resting after an unusually busy day. Everything else still works. Try again in a few hours.";
}

/** Dollars per million tokens. */
export type AiPrices = { input: number; cachedInput: number; output: number };

/**
 * OpenAI's list price for gpt-5.2 (checked December 2026): $1.75 in,
 * $0.175 cached in, $14 out, per million tokens. If the model in `ai.ts`
 * changes, set the three env vars or update these; the estimate is only as
 * right as these numbers.
 */
export function aiPrices(): AiPrices {
  return {
    input: envNumber("AI_PRICE_INPUT_PER_MTOK", 1.75, false),
    cachedInput: envNumber("AI_PRICE_CACHED_INPUT_PER_MTOK", 0.175, false),
    output: envNumber("AI_PRICE_OUTPUT_PER_MTOK", 14, false),
  };
}

export type TokenTotals = {
  calls: number;
  /** Everything sent, cached part included. */
  inputTokens: number;
  /** The part of `inputTokens` billed at the cached rate. */
  cachedInputTokens: number;
  outputTokens: number;
};

export const NO_TOKENS: TokenTotals = { calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

/** Estimated dollars for a batch of tokens, at list price. */
export function estimateUsd(tokens: TokenTotals, prices: AiPrices = aiPrices()): number {
  const cached = Math.min(Math.max(tokens.cachedInputTokens, 0), Math.max(tokens.inputTokens, 0));
  const fresh = Math.max(tokens.inputTokens, 0) - cached;
  return (
    (fresh * prices.input + cached * prices.cachedInput + Math.max(tokens.outputTokens, 0) * prices.output) /
    1_000_000
  );
}

/**
 * The token counts in one OpenAI answer's `usage`, or null when it has
 * none. Read defensively: the shape is OpenAI's, not ours.
 */
export function tokensFromUsage(usage: unknown): Omit<TokenTotals, "calls"> | null {
  if (typeof usage !== "object" || usage === null) return null;
  const u = usage as {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown } | null;
  };
  const whole = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 100_000_000) : 0;
  const inputTokens = whole(u.prompt_tokens);
  const outputTokens = whole(u.completion_tokens);
  if (inputTokens === 0 && outputTokens === 0) return null;
  return {
    inputTokens,
    cachedInputTokens: Math.min(whole(u.prompt_tokens_details?.cached_tokens), inputTokens),
    outputTokens,
  };
}

/** The start of the clock hour (UTC) a moment falls in: the usage table's key. */
export function hourBucket(at: Date): Date {
  const HOUR = 60 * 60 * 1000;
  return new Date(Math.floor(at.getTime() / HOUR) * HOUR);
}

/** One alert of each kind per this long. */
export const ALERT_REPEAT_MS = 24 * 60 * 60 * 1000;

export type AlertKind = "ai-requests" | "ai-spend" | "ai-cap";

export type AlertThresholds = { requests: number; spendUsd: number; serverBudget: number };
export const ALERT_THRESHOLDS: AlertThresholds = {
  requests: AI_ALERT_REQUESTS,
  spendUsd: AI_ALERT_SPEND_USD,
  serverBudget: AI_DAILY_SERVER_BUDGET,
};

export type UsageSnapshot = {
  /** Counted requests in the last 24 hours (master admins aren't counted). */
  requests24h: number;
  /** Tokens billed in the last 24 hours, admins included; null when unknown. */
  tokens24h: TokenTotals | null;
  /** Busiest teams of the last 24 hours, most first. */
  topTeams: Array<{ name: string; requests: number }>;
};

/** Which alerts the last 24 hours call for, most serious first. */
export function alertsDue(
  snapshot: UsageSnapshot,
  thresholds: AlertThresholds = ALERT_THRESHOLDS,
  prices: AiPrices = aiPrices(),
): AlertKind[] {
  const due: AlertKind[] = [];
  if (snapshot.requests24h >= thresholds.serverBudget) due.push("ai-cap");
  if (snapshot.tokens24h && estimateUsd(snapshot.tokens24h, prices) >= thresholds.spendUsd) due.push("ai-spend");
  if (snapshot.requests24h >= thresholds.requests) due.push("ai-requests");
  return due;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/**
 * The email the owner gets. Plain text, counts and team names only: never
 * what anyone asked the AI or what it answered.
 */
export function alertEmail(
  kinds: readonly AlertKind[],
  snapshot: UsageSnapshot,
  adminUrl: string,
  thresholds: AlertThresholds = ALERT_THRESHOLDS,
  prices: AiPrices = aiPrices(),
): { subject: string; text: string } {
  const paused = kinds.includes("ai-cap");
  const subject = paused
    ? "Lineup Lab: AI features are paused (daily limit reached)"
    : "Lineup Lab: AI usage is high";

  const lines: string[] = [];
  if (paused) {
    lines.push(
      `Lineup Lab reached its limit of ${thresholds.serverBudget} AI requests in 24 hours, so AI features are paused for coaches until older requests age out. Everything else in the app still works.`,
    );
  } else {
    lines.push("Lineup Lab's AI features are being used more than usual.");
  }
  lines.push("");
  lines.push("Last 24 hours:");
  lines.push(`- ${snapshot.requests24h} AI requests (you're told at ${thresholds.requests}; AI pauses at ${thresholds.serverBudget})`);
  if (snapshot.tokens24h) {
    const t = snapshot.tokens24h;
    lines.push(
      `- About ${formatUsd(estimateUsd(t, prices))} at OpenAI's list price (you're told at ${formatUsd(thresholds.spendUsd)}): ${t.calls} answers, ${t.inputTokens.toLocaleString("en-US")} tokens in, ${t.outputTokens.toLocaleString("en-US")} out`,
    );
  } else {
    lines.push("- Cost estimate not available (token counts aren't being recorded)");
  }
  if (snapshot.topTeams.length > 0) {
    lines.push("");
    lines.push("Busiest teams:");
    for (const team of snapshot.topTeams) lines.push(`- ${team.name}: ${team.requests}`);
  }
  lines.push("");
  lines.push(`Per-team numbers: ${adminUrl}`);
  lines.push("");
  lines.push(
    "The request count leaves out master admins; the dollar estimate includes them. You get each kind of alert at most once a day. To change the limits, set AI_ALERT_REQUESTS, AI_ALERT_SPEND_USD or AI_DAILY_SERVER_BUDGET in Railway.",
  );
  return { subject, text: lines.join("\n") };
}
