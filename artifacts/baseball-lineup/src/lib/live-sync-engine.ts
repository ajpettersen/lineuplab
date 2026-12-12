// The court display's sharing with other devices, without React, so it can be
// tested (test/live-sync-engine.test.ts). lib/use-live-sync.ts wraps it.
import type { LiveState } from "./basketball-live.ts";

export const POLL_MS = 1000;
export const RETRY_MS = 3000;
/** While the game is deleted: how often to try a waiting change again, in case it's restored. */
export const GONE_RETRY_MS = 30_000;

export interface RemoteLive {
  version: number;
  state: LiveState;
  clockDevice: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  lastChange: string | null;
  updatedAt: string;
}

export interface LiveActivity {
  name: string;
  change: string;
  at: number;
  mine: boolean;
}

export interface LiveConflict {
  name: string;
  change: string;
  state: LiveState;
  by: string | null;
}

export const pendingKey = (gameId: number) => `lineuplab:basketball-live-pending:${gameId}`;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface LiveSyncOptions {
  gameId: number;
  me: string;
  base: string;
  name: () => string | null;
  canWrite: () => boolean;
  applyRemote: (state: LiveState) => void;
  /** The game as kept on this device: sent after a reload if a change here never reached the server. */
  localState?: () => LiveState | null;
  on: {
    clockDevice: (id: string | null) => void;
    clockName: (name: string | null) => void;
    activity: (a: LiveActivity) => void;
    online: (online: boolean) => void;
    conflict: (c: LiveConflict) => void;
    ready: () => void;
    gone: (gone: boolean) => void;
  };
  fetch?: typeof fetch;
  storage?: Store | null;
  later?: (fn: () => void, ms: number) => void;
}

export function createLiveSync(o: LiveSyncOptions) {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const later = o.later ?? ((fn, ms) => void setTimeout(fn, ms));
  const store = (): Store | null => {
    if (o.storage !== undefined) return o.storage;
    try { return localStorage; } catch { return null; }
  };
  const url = `${o.base}/api/basketball-games/${o.gameId}/live`;
  let version: number | null = null;
  let pending: { state: LiveState; change: string; takeClock?: boolean } | null = null;
  let sending = false;
  let ready = false;
  let gone = false;
  let goneRetrySet = false;
  const setGone = (v: boolean) => {
    gone = v;
    o.on.gone(v);
  };
  const localPending = () => {
    try { return store()?.getItem(pendingKey(o.gameId)) === "1"; } catch { return false; }
  };
  const clearPendingFlag = () => {
    try { store()?.removeItem(pendingKey(o.gameId)); } catch { /* storage unavailable */ }
  };

  async function flush(): Promise<void> {
    if (!o.canWrite() || sending || !pending) return;
    sending = true;
    const item = pending;
    let retryIn: number | null = null;
    try {
      const r = await doFetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseVersion: version, state: item.state, deviceId: o.me, change: item.change, name: o.name(), takeClock: item.takeClock }),
      });
      if (r.status === 404) {
        // Deleted: keep the change here and try now and then (and as soon as a look finds it back).
        setGone(true);
        o.on.online(true);
        if (!goneRetrySet) retryIn = GONE_RETRY_MS;
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      if (gone) setGone(false);
      const body = (await r.json()) as { live: RemoteLive; replaced: RemoteLive | null };
      version = body.live.version;
      o.on.clockDevice(body.live.clockDevice);
      if (body.live.clockDevice === o.me) o.on.clockName(o.name());
      o.on.online(true);
      if (body.replaced && body.replaced.updatedBy !== o.me) {
        o.on.conflict({ name: body.replaced.updatedByName ?? "Another coach", change: body.replaced.lastChange ?? "a change", state: body.replaced.state, by: body.replaced.updatedBy });
      }
      o.on.activity({ name: o.name() ?? "You", change: item.change, at: Date.now(), mine: true });
      if (pending === item) {
        pending = null;
        clearPendingFlag();
      }
    } catch {
      o.on.online(false);
      retryIn = RETRY_MS;
    } finally {
      sending = false;
      if (retryIn !== null) {
        if (retryIn === GONE_RETRY_MS) goneRetrySet = true;
        later(() => {
          if (retryIn === GONE_RETRY_MS) goneRetrySet = false;
          void flush();
        }, retryIn);
      }
      if (pending && pending !== item) void flush();
    }
  }

  /** Share a local change (the latest one wins if several queue up offline). */
  function push(state: LiveState, change: string, opts: { takeClock?: boolean } = {}) {
    if (!o.canWrite()) return; // view-only coaches follow along but don't change the game
    pending = { state, change, takeClock: opts.takeClock || pending?.takeClock };
    try { store()?.setItem(pendingKey(o.gameId), "1"); } catch { /* storage unavailable */ }
    void flush();
  }

  /** A change made here that never reached the server (before a reload): send it now. */
  function sendLeftover() {
    if (pending || !localPending()) return;
    const local = o.localState?.();
    if (local) push(local, "changes made while offline");
  }

  /** One look for the other devices' changes. While the game is deleted, it looks even with a change waiting. */
  async function tick(visible = true): Promise<void> {
    if (!visible || (pending && !gone)) return;
    try {
      const since = version;
      const r = await doFetch(`${url}${since !== null ? `?since=${since}` : ""}`);
      if (r.status === 404) {
        o.on.online(true);
        if (!gone) setGone(true);
        return;
      }
      const wasGone = gone;
      if (r.status === 204) {
        o.on.online(true);
        if (gone) setGone(false);
      } else if (r.ok) {
        o.on.online(true);
        if (gone) setGone(false);
        const { live } = (await r.json()) as { live: RemoteLive | null };
        const first = !ready;
        if (live && (version === null || live.version > version)) {
          version = live.version;
          o.on.clockDevice(live.clockDevice);
          if (live.clockDevice === live.updatedBy) o.on.clockName(live.updatedByName);
          // On first load, changes made here while offline win; otherwise take theirs.
          if (!(first && localPending()) && !pending) {
            if (live.updatedBy !== o.me) {
              o.applyRemote(live.state);
              o.on.activity({ name: live.updatedByName ?? "Another coach", change: live.lastChange ?? "updated the game", at: Date.parse(live.updatedAt) || Date.now(), mine: false });
            } else if (first && !o.localState?.()) {
              // This device saved the game last, but no longer has its copy (browser data cleared, or another
              // coach signed in here since): take it back. Otherwise the page shows a fresh game with Start,
              // and pressing it would replace the game that was played.
              o.applyRemote(live.state);
            }
          }
        }
        if (first) {
          ready = true;
          o.on.ready();
        }
      } else {
        return;
      }
      // Back (restored, or first look after a reload): send what's waiting here.
      if (wasGone || !pending) sendLeftover();
      if (wasGone && pending) void flush();
    } catch {
      o.on.online(false);
    }
  }

  return {
    flush,
    push,
    tick,
    get version() {
      return version;
    },
    get pending() {
      return pending;
    },
    /** Reset on the court display: clear the shared copy too. */
    async clear() {
      pending = null;
      version = null;
      clearPendingFlag();
      await doFetch(url, { method: "DELETE" }).catch(() => undefined);
    },
  };
}
