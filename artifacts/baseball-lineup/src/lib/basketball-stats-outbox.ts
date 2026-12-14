import { bumpOfflineQueueCount, releaseWriteKey, tryClaimWriteKey } from "./offline-queue.ts";
import type { LiveState } from "./basketball-live.ts";
import { mayReplay } from "./session-gate.ts";
import { announceSaveRefused } from "./save-refused.ts";
import { pendingKey, runKey } from "./live-sync-engine.ts";

/**
 * Starters, minutes and plus/minus from the court display, waiting to reach
 * the server. Only the newest totals for each game are kept (they include
 * everything before them). They're written to the device before they're sent
 * and stay there until the server answers, so they survive no signal, a
 * reload, or closing the app. Whatever is left is sent when the app opens or
 * gets its connection back, from any page (lib/offline-drain.ts).
 */

export interface GameStatsPayload {
  starterIds: number[];
  playedSec: Record<string, number>;
  log: { kind: "lineup" | "score"; on: string[]; [k: string]: unknown }[];
}

/** A game's starters, minutes and logs as saved for the season stats, or null before tip-off. */
export function gameStatsPayload(s: LiveState): GameStatsPayload | null {
  if (s.phase === "pregame" || !s.starterIds) return null;
  const playedSec = Object.fromEntries(
    Object.entries(s.playedSec).filter(([id]) => /^\d+$/.test(id)).map(([id, sec]) => [id, Math.round(sec)]),
  );
  return {
    starterIds: s.starterIds.filter((id) => /^\d+$/.test(id)).map(Number),
    playedSec,
    // Lineup changes and scoring, for plus/minus by lineup (Statistics → Lineups).
    log: [
      ...(s.lineupLog ?? []).map((l) => ({ kind: "lineup" as const, ...l, on: l.on.slice(0, 5) })),
      ...(s.scoreLog ?? []).map((e) => ({ kind: "score" as const, ...e, on: e.on.slice(0, 5) })),
    ].slice(-2000),
  };
}

/** The server refused: this coach no longer has access to the team. */
class Refused extends Error {}
/** The server refused: these totals are from a game that was reset on another device since. */
class FromResetGame extends Error {}

interface Waiting {
  payload: GameStatsPayload;
  /** When these totals were recorded, by this device's clock. */
  at: number;
  /** Which of the server's live games they were recorded in, when this device knew (lib/live-sync-engine.ts). */
  run?: string;
}

export const PENDING_STATS_RE = /^lineuplab:basketball-stats-pending:(\d+)$/;
export const pendingStatsKey = (gameId: number) => `lineuplab:basketball-stats-pending:${gameId}`;
/** Past this, give up (the game was deleted, or this coach left the team). */
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** Browsers refuse `keepalive` requests over 64 KB. */
const KEEPALIVE_MAX = 50_000;
/** On weak signal a request can hang; give up so the next try can go. */
const TIMEOUT_MS = 10_000;

const baseUrl = () => (import.meta.env?.BASE_URL ?? "/").replace(/\/$/, "");

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
  bumpOfflineQueueCount();
}

async function put(gameId: number, waiting: Waiting): Promise<void> {
  const body = JSON.stringify({ ...waiting.payload, ageSec: Math.max(0, Math.round((Date.now() - waiting.at) / 1000)), ...(waiting.run ? { run: waiting.run } : {}) });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  const r = await fetch(`${baseUrl()}/api/basketball-games/${gameId}/stats`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    keepalive: body.length < KEEPALIVE_MAX,
    body,
    signal: abort.signal,
  }).finally(() => clearTimeout(timer));
  if (r.status === 403) throw new Refused();
  if (r.status === 409 && ((await r.json().catch(() => null)) as { reset?: boolean } | null)?.reset) throw new FromResetGame();
  if (!r.ok) throw new Error(`Saving game stats failed (${r.status})`);
}

export const hasPendingStats = (gameId: number) => read(pendingStatsKey(gameId)) !== null;

/**
 * Held while the court display asks "which game?" for this game: the totals waiting here belong to this
 * device's game, which the coach hasn't chosen yet, so nothing sends them, including the app-wide send on
 * reconnect. Kept on the device, so a reload or a closed page doesn't let them go before the coach answers.
 */
export const statsHoldKey = (gameId: number) => `lineuplab:basketball-stats-hold:${gameId}`;
export const statsHeld = (gameId: number) => read(statsHoldKey(gameId)) !== null;

/**
 * Totals recorded in a game that follows none of the server's (played offline from Start, or before the Start
 * reached the server) wait until that game's own save is accepted. Until then the server may already have
 * another game under way, and this device's game may be refused and given up ("which game?"); its playing
 * time, sent first, would stand as that game's and keep the real one's out (Auditor 3, PR 134). Totals that
 * name a run are checked against it by the server instead.
 */
const waitsForGame = (gameId: number, w: Waiting) => !w.run && read(pendingKey(gameId)) === "1";
export function holdStats(gameId: number, on: boolean) {
  try {
    if (on) localStorage.setItem(statsHoldKey(gameId), "1");
    else localStorage.removeItem(statsHoldKey(gameId));
  } catch {
    /* storage unavailable */
  }
}

/** Forget a game's waiting totals (Reset game). */
export const clearPendingStats = (gameId: number) => remove(pendingStatsKey(gameId));

/**
 * Send a game's waiting totals. Returns true if anything was sent; throws if
 * it couldn't be (they stay on the device for next time).
 */
export async function sendPendingStats(gameId: number): Promise<boolean> {
  const key = pendingStatsKey(gameId);
  if (statsHeld(gameId)) return false;
  if (!tryClaimWriteKey(key)) return false;
  let sent = false;
  try {
    // Only for the coach these totals belong to, once the server has confirmed they're signed in.
    let raw = read(key);
    if (raw !== null && !(await mayReplay())) return false;
    // Newer totals can arrive while a request is out, so go again until it's empty.
    for (; raw !== null; raw = read(key)) {
      let waiting: Waiting | null = null;
      try {
        waiting = JSON.parse(raw) as Waiting;
      } catch {
        /* unreadable: dropped below */
      }
      if (!waiting?.payload || !(Date.now() - waiting.at < KEEP_MS)) {
        remove(key);
        break;
      }
      // Kept for later: the court display tries again every few seconds, and the app on its next reconnect.
      if (waitsForGame(gameId, waiting)) break;
      try {
        await put(gameId, waiting);
      } catch (err) {
        if (err instanceof FromResetGame) {
          // The game they belong to is gone; the court display says so itself.
          remove(key);
          break;
        }
        if (!(err instanceof Refused)) throw err;
        // Trying again can't work: drop them and tell the coach.
        remove(key);
        announceSaveRefused();
        break;
      }
      sent = true;
      if (read(key) === raw) remove(key);
    }
  } finally {
    releaseWriteKey(key);
  }
  return sent;
}

/** Save the newest totals on this device, then try to send them. */
export async function queueStats(gameId: number, payload: GameStatsPayload, now = Date.now()): Promise<void> {
  const run = read(runKey(gameId));
  const waiting: Waiting = { payload, at: now, ...(run ? { run } : {}) };
  let stored = true;
  try {
    localStorage.setItem(pendingStatsKey(gameId), JSON.stringify(waiting));
    bumpOfflineQueueCount();
  } catch {
    stored = false; // storage full or unavailable: one direct try
  }
  if (statsHeld(gameId)) return;
  await (stored ? sendPendingStats(gameId) : put(gameId, waiting)).catch(() => undefined);
}

/** Send every game's waiting totals. Returns true if anything was sent. */
export async function sendAllPendingStats(): Promise<boolean> {
  const ids: number[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const m = PENDING_STATS_RE.exec(localStorage.key(i) ?? "");
      if (m) ids.push(Number(m[1]));
    }
  } catch {
    return false;
  }
  let sent = false;
  for (const id of ids) sent = (await sendPendingStats(id).catch(() => false)) || sent;
  return sent;
}
