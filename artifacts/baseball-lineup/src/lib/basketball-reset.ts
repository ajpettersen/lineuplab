// Reset game from outside the court display.
//
// Deleting the shared live game isn't enough: a court display open on another
// device would keep the old one and save it again at its next tap. So the
// game is shared again as not started. Open displays take that as the newest
// version, like any other coach's change, within about a second.
// Tested in test/basketball-reset.test.ts.

import type { LiveState } from "./basketball-live.ts";
import { clearPendingStats, hasPendingStats } from "./basketball-stats-outbox.ts";

const baseUrl = () => (import.meta.env?.BASE_URL ?? "/").replace(/\/$/, "");
// The court display's own keys on this device.
const stateKey = (gameId: number) => `lineuplab:basketball-live:${gameId}`;
const pendingKey = (gameId: number) => `lineuplab:basketball-live-pending:${gameId}`;
/** Long enough for an open display (they look every second) to take the reset before its stats are cleared. */
const TAKE_MS = 2_500;
const TIMEOUT_MS = 10_000;

export interface SharedLive {
  version: number;
  state: LiveState;
  clockDevice: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  lastChange?: string | null;
  updatedAt: string;
}

export async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${baseUrl()}/api${path}`, {
      method,
      signal: abort.signal,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw new Error(`${method} ${path} failed (${r.status})`);
    return (r.status === 204 ? null : await r.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const fetchSharedLive = (gameId: number) => request<{ live: SharedLive | null }>(`/basketball-games/${gameId}/live`).then((r) => r.live);

/**
 * Which copy of the shared game to keep when a look comes back: the one
 * already here if it's newer (a save here landed while an older look was out),
 * otherwise what the server said. A game reset on the court display starts its
 * versions again, so a later save time wins too.
 */
export function newerLive(here: SharedLive | null | undefined, fresh: SharedLive | null): SharedLive | null {
  if (here && fresh && here.version > fresh.version && !(Date.parse(fresh.updatedAt) > Date.parse(here.updatedAt))) return here;
  return fresh;
}

/** The query every game-page piece uses for the shared live game: it never goes back to an older copy. */
type LiveCache = { getQueryData: (key: readonly unknown[]) => unknown };
export const liveQueryKey = (gameId: number) => ["basketball-live", gameId] as const;
export const liveQueryFn = (qc: LiveCache, gameId: number) => async () =>
  newerLive(qc.getQueryData(liveQueryKey(gameId)) as SharedLive | null | undefined, await fetchSharedLive(gameId));
export const fetchGameStatus = (gameId: number) => request<{ status: string }>(`/games/${gameId}`).then((g) => g.status);

/** Started, or scored, fouled or timed before tip-off. */
export function hasPlay(s: LiveState | null | undefined): boolean {
  if (!s) return false;
  const any = (o?: Record<string, number>) => Object.values(o ?? {}).some((n) => n > 0);
  return s.phase !== "pregame" || !!s.score?.us || !!s.score?.them || any(s.fouls) || any(s.teamFouls) || any(s.oppFouls) || any(s.timeouts) || any(s.oppTimeouts);
}

/** Whether this device has the game, or minutes still to send. */
export function playOnThisDevice(gameId: number): boolean {
  if (hasPendingStats(gameId)) return true;
  try {
    return hasPlay(JSON.parse(localStorage.getItem(stateKey(gameId)) ?? "null") as LiveState | null);
  } catch {
    return false;
  }
}

/** Is the clock running, and who else has this game open or had it open? */
export function inUse(live: SharedLive | null, thisDevice: string): { running: boolean; other: string | null } {
  if (!live) return { running: false, other: null };
  const otherDevice = (id: string | null) => !!id && id !== thisDevice;
  return {
    running: live.state.phase === "live" && live.state.runningSince !== null,
    other: otherDevice(live.updatedBy) ? live.updatedByName || "Another coach" : otherDevice(live.clockDevice) ? "Another device" : null,
  };
}

/**
 * done; nothing: it failed before anything changed; stats: the game is back at
 * the start but its saved minutes and points aren't cleared; back: another
 * device put the old game back meanwhile.
 */
export type ResetResult = "done" | "nothing" | "stats" | "back";

export async function resetGame({ gameId, fresh, name, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }: {
  gameId: number;
  /** The game as it starts from this game's lineup. */
  fresh: LiveState;
  name: string | null;
  wait?: (ms: number) => Promise<unknown>;
}): Promise<ResetResult> {
  try {
    const live = await fetchSharedLive(gameId);
    if (live) {
      await request(`/basketball-games/${gameId}/live`, "PUT", {
        baseVersion: live.version,
        state: fresh,
        // Not this device's id, so a court display in another tab here takes it too.
        deviceId: `reset_${Math.random().toString(36).slice(2, 12)}`,
        change: "reset the game",
        name,
      });
    }
  } catch {
    return "nothing";
  }
  try {
    localStorage.removeItem(stateKey(gameId));
    localStorage.removeItem(pendingKey(gameId));
  } catch {
    /* storage unavailable: nothing was kept here */
  }
  clearPendingStats(gameId);
  try {
    await wait(TAKE_MS);
    let tracked = true;
    // A display may have been saving its minutes just as it was reset: look again.
    for (let i = 0; i < 3 && tracked; i++) {
      if (i > 0) await wait(TAKE_MS);
      await request(`/basketball-games/${gameId}/stats`, "DELETE");
      tracked = (await request<{ tracked: boolean }>(`/basketball-games/${gameId}/stats`)).tracked;
    }
    if (hasPlay((await fetchSharedLive(gameId))?.state)) return "back";
    return tracked ? "stats" : "done";
  } catch {
    return "stats";
  }
}
