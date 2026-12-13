// The court display's sharing with other devices, without React, so it can be
// tested (test/live-sync-engine.test.ts). lib/use-live-sync.ts wraps it.
import type { LiveState } from "./basketball-live.ts";
import { holdsMore } from "./basketball-unsent.ts";

export const POLL_MS = 1000;
export const RETRY_MS = 3000;
/** While the game is deleted: how often to try a waiting change again, in case it's restored. */
export const GONE_RETRY_MS = 30_000;

export interface RemoteLive {
  version: number;
  /** Which game this is: made by the server at the first save, new after a Reset. */
  run?: string | null;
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
/** Noted when the game kept on this device is known to match the server: it came from there, or its save was accepted. */
export const seenKey = (gameId: number) => `lineuplab:basketball-live-seen:${gameId}`;
/** The game the coach didn't keep, when they were asked to choose between this device's and the server's. */
export const keptKey = (gameId: number) => `lineuplab:basketball-live-kept:${gameId}`;

/** The server's game would replace one on this device that holds play it doesn't: the coach chooses. */
export interface LiveChoice {
  /** This device's game. */
  mine: LiveState;
  /** The game the other devices have. */
  theirs: LiveState;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Which of the server's games the copy on this device follows (kept across reloads). */
export const runKey = (gameId: number) => `lineuplab:basketball-live-run:${gameId}`;

/** Why the copy on this device was dropped. */
export interface LiveResetInfo {
  /** Changes made here were waiting to be sent, and now won't be. */
  unsent: boolean;
  /** Not a reset: this device hadn't started, and the game was already started on another device. */
  started?: boolean;
}

export interface LiveSyncOptions {
  gameId: number;
  me: string;
  base: string;
  name: () => string | null;
  canWrite: () => boolean;
  applyRemote: (state: LiveState) => void;
  /** The game as kept on this device: sent after a reload if a change here never reached the server. */
  localState?: () => LiveState | null;
  /**
   * The game was reset on another device (and maybe started again): the copy here is of a game that no longer
   * exists. Put the page back to before the start; if there is a new game it is applied right after.
   */
  reset?: (info: LiveResetInfo) => void;
  on: {
    clockDevice: (id: string | null) => void;
    clockName: (name: string | null) => void;
    activity: (a: LiveActivity) => void;
    online: (online: boolean) => void;
    conflict: (c: LiveConflict) => void;
    /** Ask the coach which game to keep (null: answered, or no longer a question). */
    choice?: (c: LiveChoice | null) => void;
    ready: () => void;
    gone: (gone: boolean) => void;
  };
  fetch?: typeof fetch;
  storage?: Store | null;
  later?: (fn: () => void, ms: number) => void;
  now?: () => number;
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
  const now = o.now ?? (() => Date.now());

  // The game on this device is replaced by the server's all the time (that is how a second device follows).
  // That is right only for a copy known to match the server: one that came from it, or whose save it accepted.
  // Such a copy carries the "seen" note. A copy without it (a game run by a coach who couldn't save, or from
  // before the note existed) is compared first, and if it holds play the server's game doesn't, it stays and
  // the coach is asked (lib/basketball-unsent.ts).
  const seen = () => {
    try { return store()?.getItem(seenKey(o.gameId)) === "1"; } catch { return true; }
  };
  const setSeen = (v: boolean) => {
    try {
      if (v) store()?.setItem(seenKey(o.gameId), "1");
      else store()?.removeItem(seenKey(o.gameId));
    } catch { /* storage unavailable */ }
  };
  /** The server's game, while the coach hasn't said which to keep. */
  let held: RemoteLive | null = null;
  /** A coach who can't save chose to keep looking at their own game: don't ask again on every change elsewhere. */
  let keepingMine = false;
  /** The server's latest game while `keepingMine`, to ask again with if this coach is given access. */
  let aside: RemoteLive | null = null;
  const putAside = (which: "device" | "server", state: LiveState) => {
    try { store()?.setItem(keptKey(o.gameId), JSON.stringify({ which, at: now(), state })); } catch { /* storage full: the choice still stands */ }
  };
  /** Take the server's game, unless this device's copy holds play it doesn't. Returns whether it was taken. */
  function takeRemote(live: RemoteLive): boolean {
    const mine = o.localState?.() ?? null;
    if (held || keepingMine || (mine && !seen() && holdsMore(mine, live.state, now()))) {
      if (keepingMine) {
        aside = live;
        return false;
      }
      held = live;
      if (mine) o.on.choice?.({ mine, theirs: live.state });
      return false;
    }
    o.applyRemote(live.state);
    setSeen(true);
    return true;
  }
  /** The coach keeps this device's game: the other devices get it (if this coach can save), theirs is put aside here. */
  function keepMine() {
    const theirs = held;
    if (!theirs) return;
    held = null;
    o.on.choice?.(null);
    putAside("server", theirs.state);
    // Sent over the game the coach was shown (its version and run): a choice made, not a first save.
    version = theirs.version;
    setRun(theirs.run ?? null);
    const mine = o.localState?.() ?? null;
    if (o.canWrite() && mine) push(mine, "kept the game on this device");
    else {
      keepingMine = true;
      aside = theirs;
    }
  }
  /** A coach who kept their game without being able to save it has been given access: ask again, so it can be sent. */
  function askAgainIfNowAllowed() {
    if (!keepingMine || !aside || !o.canWrite()) return;
    const mine = o.localState?.() ?? null;
    keepingMine = false;
    held = aside;
    aside = null;
    if (mine) o.on.choice?.({ mine, theirs: held.state });
  }
  /** The coach takes the other devices' game: this device's is put aside here. */
  function useTheirs() {
    const theirs = held;
    if (!theirs) return;
    const mine = o.localState?.() ?? null;
    if (mine) putAside("device", mine);
    held = null;
    keepingMine = false;
    aside = null;
    // A change waiting here belonged to this device's game, which is put aside: it is not sent.
    pending = null;
    clearPendingFlag();
    version = theirs.version;
    setRun(theirs.run ?? null);
    o.on.choice?.(null);
    o.applyRemote(theirs.state);
    setSeen(true);
  }

  // Which of the server's games this device follows. Version numbers start again after a Reset, so they
  // can't tell an old game from a new one; this can.
  let run: string | null = null;
  try { run = store()?.getItem(runKey(o.gameId)) || null; } catch { /* storage unavailable */ }
  const setRun = (next: string | null) => {
    if (next === run) return;
    run = next;
    try {
      if (next) store()?.setItem(runKey(o.gameId), next);
      else store()?.removeItem(runKey(o.gameId));
    } catch { /* storage unavailable */ }
  };
  /** Ask which game to keep: this device's, or the one the server has. Nothing is sent or taken until then. */
  const ask = (live: RemoteLive) => {
    const mine = pending?.state ?? o.localState?.() ?? null;
    if (!mine) return false;
    held = live;
    o.on.choice?.({ mine, theirs: live.state });
    return true;
  };
  /**
   * The game this device followed is gone from the server (reset elsewhere); `live` is what the server has now.
   * - A copy of the server's game (marked as seen: taken from or saved to it; a Reset clears the mark) with
   *   nothing waiting: dropped, as before.
   * - Changes made here that never reached it: with a new game on the server, the coach is asked which to keep
   *   (before, they were dropped). With none, the Reset stands: dropped, and the coach is told they weren't
   *   saved (sending them would bring back the game that was reset).
   * - A game only this device has (no seen mark), or one with "which game?" open: kept.
   * A kept copy follows nothing until the coach chooses.
   */
  const followedGameGone = (live: RemoteLive | null) => {
    const waiting = pending !== null || localPending();
    if (!held && seen() && (!waiting || !live)) return void wasReset();
    version = null;
    setRun(null);
    if (!held && live && waiting) ask(live);
  };
  /** The game this device held was reset elsewhere: drop it (and anything waiting to be sent for it). */
  const wasReset = () => {
    const unsent = pending !== null || localPending();
    pending = null;
    version = null;
    setRun(null);
    setSeen(false);
    try { store()?.removeItem(pendingKey(o.gameId)); } catch { /* storage unavailable */ }
    o.reset?.({ unsent });
  };
  /** This device hadn't started the game, and another device already had: take theirs, drop the change here. */
  const takeStarted = (live: RemoteLive | null, quiet = false) => {
    pending = null;
    try { store()?.removeItem(pendingKey(o.gameId)); } catch { /* storage unavailable */ }
    if (!quiet) o.reset?.({ unsent: true, started: true });
    if (!live) return;
    setSeen(true);
    version = live.version;
    setRun(live.run ?? null);
    o.on.clockDevice(live.clockDevice);
    if (live.clockDevice === live.updatedBy) o.on.clockName(live.updatedByName);
    o.applyRemote(live.state);
  };

  async function flush(): Promise<void> {
    if (!o.canWrite() || sending || !pending || held) return;
    sending = true;
    const item = pending;
    let retryIn: number | null = null;
    try {
      const r = await doFetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseVersion: version, state: item.state, deviceId: o.me, change: item.change, name: o.name(), takeClock: item.takeClock, run: run ?? undefined }),
      });
      const refusal = r.status === 409 ? ((await r.json().catch(() => null)) as { reset?: boolean; started?: boolean; exists?: boolean; live?: RemoteLive } | null) : null;
      if (refusal?.reset) {
        // Refused: this change was made on a game that was reset since. Same rules as a look that finds the
        // game gone (followedGameGone): a new game there → asked; none → the Reset stands (or, for a game only
        // this device has, it is sent as the game).
        o.on.online(true);
        const now_ = await doFetch(url).then((x) => (x.ok ? (x.json() as Promise<{ live: RemoteLive | null }>) : null)).catch(() => null);
        followedGameGone(now_?.live ?? null);
        if (!held && pending) retryIn = 0;
        return;
      }
      if (refusal?.exists && refusal.live) {
        // Refused: a first save (no version, no run) over a game another device already has. Two Starts at the
        // same moment: this device's game holds nothing theirs doesn't, so it takes theirs without a word.
        // Otherwise the coach is asked, as for any game the other devices don't have.
        o.on.online(true);
        const theirs = refusal.live;
        if (!holdsMore(item.state, theirs.state, now())) takeStarted(theirs, true);
        else ask(theirs);
        return;
      }
      if (refusal?.started) {
        // Refused: a not-started game from a screen that hadn't caught up, over a game already under way.
        o.on.online(true);
        takeStarted(refusal.live ?? null);
        return;
      }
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
      setRun(body.live.run ?? null);
      version = body.live.version;
      o.on.clockDevice(body.live.clockDevice);
      if (body.live.clockDevice === o.me) o.on.clockName(o.name());
      o.on.online(true);
      if (body.replaced && body.replaced.updatedBy !== o.me) {
        o.on.conflict({ name: body.replaced.updatedByName ?? "Another coach", change: body.replaced.lastChange ?? "a change", state: body.replaced.state, by: body.replaced.updatedBy });
      }
      o.on.activity({ name: o.name() ?? "You", change: item.change, at: Date.now(), mine: true });
      // The server has what this device had when it was sent.
      setSeen(true);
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
    if (!o.canWrite()) {
      // View-only coaches follow along but don't change the game. A change made here anyway stays here only:
      // this copy no longer matches the server's.
      setSeen(false);
      return;
    }
    // A change made while "which game?" is still open is made on this device's game: that is keeping it.
    if (held) {
      putAside("server", held.state);
      held = null;
      o.on.choice?.(null);
    }
    pending = { state, change, takeClock: opts.takeClock || pending?.takeClock };
    try { store()?.setItem(pendingKey(o.gameId), "1"); } catch { /* storage unavailable */ }
    void flush();
  }

  /** A change made here that never reached the server (before a reload): send it now. */
  function sendLeftover() {
    if (pending || !localPending() || held) return;
    const local = o.localState?.();
    if (local) push(local, "changes made while offline");
  }

  /** One look for the other devices' changes. While the game is deleted, it looks even with a change waiting. */
  async function tick(visible = true): Promise<void> {
    // (While "which game?" is open it looks even with a change waiting, to ask against the server's latest.)
    if (!visible || (pending && !gone && !held)) return;
    askAgainIfNowAllowed();
    try {
      const since = version;
      const r = await doFetch(`${url}${since !== null ? `?since=${since}${run ? `&run=${encodeURIComponent(run)}` : ""}` : ""}`);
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
        // Reset on another device: the game this device follows is gone (nothing there now, a different
        // game, or version numbers that went backwards). Drop the copy here; a new game is taken just below.
        // (Only a copy that IS the server's game is dropped; see followedGameGone.)
        const followed = run !== null || version !== null;
        const gameGone = followed && (!live || (run !== null && !!live.run && live.run !== run) || (version !== null && live.version < version));
        if (gameGone) followedGameGone(live);
        // The question is open: with no game on the server any more there is nothing to choose, and this
        // device's game is simply the game; otherwise it is asked against the server's latest.
        if (held && !live) {
          held = null;
          o.on.choice?.(null);
        } else if (held && live && (live.version !== held.version || live.run !== held.run)) ask(live);
        // A change waiting from before a reload, made on a screen that hadn't started, while the game was
        // started elsewhere: it must not be sent over that game (after this look it would carry its version).
        if (live && !ready && run === null && localPending() && live.state.phase !== "pregame" && o.localState?.()?.phase === "pregame") takeStarted(null);
        const first = !ready;
        // While asked, this device follows nothing: it adopts neither the server's version nor its run.
        if (live && !held && (version === null || live.version > version)) {
          o.on.clockDevice(live.clockDevice);
          if (live.clockDevice === live.updatedBy) o.on.clockName(live.updatedByName);
          const adopt = () => {
            version = live.version;
            setRun(live.run ?? null);
          };
          // On first load, changes made here while offline win; otherwise take theirs. They go over the server's
          // game only when they were made on that same game (same run). Made on a game the server no longer has,
          // or on none, they go as a first save, and the server refuses that over a game under way: this device
          // then takes it quietly, or the coach is asked (see flush). Before, they took the server's version
          // here and replaced another device's game without a word.
          if ((first && localPending()) || pending) {
            if (run !== null && live.run === run) adopt();
          }
          else {
            if (live.updatedBy !== o.me) {
              // (Asked instead: nothing adopted.)
              if (takeRemote(live)) {
                adopt();
                o.on.activity({ name: live.updatedByName ?? "Another coach", change: live.lastChange ?? "updated the game", at: Date.parse(live.updatedAt) || Date.now(), mine: false });
              }
            } else {
              adopt();
              if (first && !o.localState?.()) {
                // This device saved the game last, but no longer has its copy (browser data cleared, or another
                // coach signed in here since): take it back. Otherwise the page shows a fresh game with Start,
                // and pressing it would replace the game that was played.
                o.applyRemote(live.state);
                setSeen(true);
              } else if (first) {
                // The server's game is this device's own last save, and nothing is waiting here: they match.
                setSeen(true);
              }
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
    /** Before this device's own Reset: it stops following the game, so its own delete isn't news to it. */
    forgetRun: () => setRun(null),
    flush,
    push,
    tick,
    get version() {
      return version;
    },
    get pending() {
      return pending;
    },
    keepMine,
    useTheirs,
    /** Reset on the court display: clear the shared copy too. */
    async clear() {
      pending = null;
      version = null;
      held = null;
      keepingMine = false;
      aside = null;
      o.on.choice?.(null);
      clearPendingFlag();
      setSeen(false);
      await doFetch(url, { method: "DELETE" }).catch(() => undefined);
    },
  };
}
