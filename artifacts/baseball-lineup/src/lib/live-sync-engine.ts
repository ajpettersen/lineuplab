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

/**
 * The server refused a save from this device. "no-access": this coach's role no longer allows saving (lowered
 * or removed while the page was open); sending again can't work, so it stops. "signed-out": the sign-in ended;
 * it keeps trying, since signing in again on this device fixes it. "other-team": another team is active on
 * this coach's account (switched on another device), so the game isn't found; it goes out when the game's
 * team is active again. "left-team": the coach is no longer on the game's team. None is "offline".
 */
export interface LiveRefused {
  why: "no-access" | "signed-out" | "other-team" | "left-team";
  /** The change that wasn't saved, in words. It stays on this device. */
  change: string;
}

export const pendingKey = (gameId: number) => `lineuplab:basketball-live-pending:${gameId}`;
/** Noted when the game kept on this device is known to match the server: it came from there, or its save was accepted. */
export const seenKey = (gameId: number) => `lineuplab:basketball-live-seen:${gameId}`;
/** The game the coach didn't keep, when they were asked to choose between this device's and the server's. */
export const keptKey = (gameId: number) => `lineuplab:basketball-live-kept:${gameId}`;

/** The server's game would replace one on this device that holds play it doesn't: the coach chooses. */
export interface LiveChoice {
  /**
   * Not a game nobody received: a change here was refused while this coach had no access, and the other
   * devices played on meanwhile. Theirs is the game being played; the page offers it first.
   */
  late?: boolean;
  /** This device's game. */
  mine: LiveState;
  /** The game the other devices have. */
  theirs: LiveState;
}

/** A save the server refused for lack of access, kept so a reload still knows: the change, the server's version it was made on, and why. */
export const refusedKey = (gameId: number) => `lineuplab:basketball-live-refused:${gameId}`;

/** What a device's save is called when its coach chose to keep its game over the other devices'. */
export const KEPT_CHANGE = "kept the game on this device";

/** Another device replaced the shared game with its own. */
export interface LiveTakenOver {
  /** Whose device (the coach's name, when known). */
  name: string;
  /** The game it kept, now everyone's. */
  state: LiveState;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type TeamStanding = "on" | "other-team" | "left-team" | "unknown";
const offTeam = (s: TeamStanding): s is "other-team" | "left-team" => s === "other-team" || s === "left-team";

export interface LiveSyncOptions {
  gameId: number;
  me: string;
  base: string;
  name: () => string | null;
  /** Another device kept its own game over the one this device was showing (its coach chose "Keep this one"). */
  takenOver?: (t: LiveTakenOver) => void;
  canWrite: () => boolean;
  /** The server refused a save (null: saving works again, or the coach chose the saved game). */
  refused?: (r: LiveRefused | null) => void;
  applyRemote: (state: LiveState) => void;
  /** The game as kept on this device: sent after a reload if a change here never reached the server. */
  localState?: () => LiveState | null;
  /**
   * Where this coach stands with the game's team (lib/game-team): "on" (the default), "other-team" (another
   * team is active on the account) or "left-team" (no longer on it). Off the team, nothing is sent: the game
   * isn't found under another team, and what's waiting is refused here and kept on the device.
   */
  standing?: () => TeamStanding;
  /** The server says the game isn't there: look again at where the coach stands (a team change looks like that). */
  recheckTeam?: () => Promise<TeamStanding>;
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
  // The server said this coach may not save: nothing more is sent until retry() (the role came back). With the
  // change still waiting, this device also stops taking the other devices' changes, as it does offline, so
  // the play that wasn't saved stays on the screen until the coach chooses (useSaved) or can save again.
  let noAccess = false;
  let saidRefused = false;
  const setRefused = (r: LiveRefused | null) => {
    if (!r && !saidRefused) return;
    saidRefused = !!r;
    o.refused?.(r);
  };
  // The refusal is written down: after a reload the change is still waiting on this device, the coach must
  // still be told, and it must still not be sent without checking what the other devices did meanwhile.
  type Refusal = { change: string; version: number | null; why?: LiveRefused["why"] };
  const readRefusal = (): Refusal | null => {
    try {
      const raw = store()?.getItem(refusedKey(o.gameId));
      const r = raw ? (JSON.parse(raw) as Partial<Refusal>) : null;
      const why = r?.why === "other-team" || r?.why === "left-team" ? r.why : "no-access";
      return r && typeof r.change === "string" ? { change: r.change, version: typeof r.version === "number" ? r.version : null, why } : null;
    } catch { return null; }
  };
  const writeRefusal = (r: Refusal | null) => {
    try {
      if (r) store()?.setItem(refusedKey(o.gameId), JSON.stringify(r));
      else store()?.removeItem(refusedKey(o.gameId));
    } catch { /* storage unavailable */ }
  };
  {
    const before = readRefusal();
    if (before) {
      noAccess = true;
      later(() => { if (noAccess) setRefused({ why: before.why ?? "no-access", change: before.change }); }, 0);
    }
  }
  const setGone = (v: boolean) => {
    gone = v;
    o.on.gone(v);
  };
  const standing = (): TeamStanding => o.standing?.() ?? "on";
  /** Off the game's team: the change waiting is refused and kept here, like a save refused for lack of access. */
  function refuseOffTeam(why: "other-team" | "left-team", change: string) {
    noAccess = true;
    writeRefusal({ change, version, why });
    if (gone) setGone(false);
    o.on.online(true);
    setRefused({ why, change });
  }
  /** A 404: is it the team that changed, rather than the game that was deleted? True when it was the team. */
  async function teamChangedOn404(): Promise<boolean> {
    const st = o.recheckTeam ? await o.recheckTeam().catch(() => standing()) : standing();
    if (!offTeam(st)) return false;
    teamChanged();
    return true;
  }
  /** Where the coach stands with the game's team changed (the page tells it). */
  function teamChanged() {
    const st = standing();
    if (offTeam(st)) {
      if (gone) setGone(false);
      const waiting = pending?.change ?? readRefusal()?.change ?? (localPending() ? "changes made while offline" : null);
      if (waiting) refuseOffTeam(st, waiting);
      return;
    }
    // Back on the game's team: what was refused for being off it goes out (after a look, as for a role given back).
    const was = readRefusal();
    if (st === "on" && noAccess && (was?.why === "other-team" || was?.why === "left-team")) void retry();
  }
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
    if (live.lastChange === KEPT_CHANGE && live.updatedBy !== o.me && mine) {
      // Not an ordinary change: another coach chose their device's game over this one. Say so, and keep
      // the game this device was showing (put aside here), since nobody on this device chose.
      if (mine.phase !== "pregame") putAside("device", mine);
      o.takenOver?.({ name: live.updatedByName ?? "Another coach", state: live.state });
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
    writeRefusal(null);
    const mine = o.localState?.() ?? null;
    if (o.canWrite() && mine) push(mine, KEPT_CHANGE);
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
    // A refused change that was waiting is given up with the game it was made on.
    pending = null;
    clearPendingFlag();
    writeRefusal(null);
    o.on.choice?.(null);
    o.applyRemote(theirs.state);
    setSeen(true);
  }

  async function flush(): Promise<void> {
    if (!o.canWrite() || sending || !pending || noAccess || held) return;
    {
      const st = standing();
      if (offTeam(st)) return refuseOffTeam(st, pending.change);
    }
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
        // Another team became active on the account (or the coach was taken off this one): not "deleted".
        if (await teamChangedOn404()) return;
        // Deleted: keep the change here and try now and then (and as soon as a look finds it back).
        setGone(true);
        o.on.online(true);
        if (!goneRetrySet) retryIn = GONE_RETRY_MS;
        return;
      }
      if (r.status === 403 || r.status === 401) {
        // Not "offline": the server answered, and the answer is no. The change stays on this device.
        o.on.online(true);
        if (r.status === 403) {
          noAccess = true;
          writeRefusal({ change: item.change, version });
        } else retryIn = RETRY_MS;
        setRefused({ why: r.status === 403 ? "no-access" : "signed-out", change: item.change });
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      if (gone) setGone(false);
      setRefused(null);
      writeRefusal(null);
      const body = (await r.json()) as { live: RemoteLive; replaced: RemoteLive | null };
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
    // "Which game?" is still open: only its two buttons answer it. Before, any change made with it open (a tap,
    // a drag, taking the clock) counted as keeping this device's game and sent it over the other devices'.
    if (held) return;
    pending = { state, change, takeClock: opts.takeClock || pending?.takeClock };
    try { store()?.setItem(pendingKey(o.gameId), "1"); } catch { /* storage unavailable */ }
    void flush();
  }

  /** A change made here that never reached the server (before a reload): send it now. */
  function sendLeftover() {
    // Not while the coach is being asked which game to keep: sending it would be answering for them.
    if (pending || !localPending() || held) return;
    const local = o.localState?.();
    if (local) push(local, "changes made while offline");
  }

  /** One look for the other devices' changes. While the game is deleted, it looks even with a change waiting. */
  async function tick(visible = true): Promise<void> {
    if (!visible || (pending && !gone)) return;
    // A refused change is waiting (also after a reload, when it is only on the device): this device neither
    // takes the other devices' game over it nor sends it, until the coach can save again (retry) or chooses.
    if (noAccess) return;
    // Off the game's team, the game isn't found under the active one: nothing to look for until it's back.
    if (offTeam(standing())) return;
    askAgainIfNowAllowed();
    try {
      const since = version;
      const r = await doFetch(`${url}${since !== null ? `?since=${since}` : ""}`);
      if (r.status === 404) {
        o.on.online(true);
        if (await teamChangedOn404()) return;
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
              if (takeRemote(live)) {
                o.on.activity({ name: live.updatedByName ?? "Another coach", change: live.lastChange ?? "updated the game", at: Date.parse(live.updatedAt) || Date.now(), mine: false });
              }
            } else if (first && !o.localState?.()) {
              // This device saved the game last, but no longer has its copy (browser data cleared, or another
              // coach signed in here since): take it back. Otherwise the page shows a fresh game with Start,
              // and pressing it would replace the game that was played.
              o.applyRemote(live.state);
              setSeen(true);
            } else if (first && !held) {
              // The server's game is this device's own last save, and nothing is waiting here: they match.
              setSeen(true);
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

  /** The coach's role allows saving again: send what was refused. */
  let retrying = false;
  let waitedForPage = 0;
  async function retry(): Promise<void> {
    if (!noAccess || retrying || offTeam(standing())) return;
    retrying = true;
    try {
      // The refused change was made on the game as it was then. If the other devices have played on since,
      // sending it now would put that old game over theirs without a word: look first.
      const was = readRefusal();
      const r = await doFetch(url);
      if (!r.ok) throw new Error(String(r.status));
      const { live } = (await r.json()) as { live: RemoteLive | null };
      const mine = pending?.state ?? o.localState?.() ?? null;
      // The page hasn't put its game on the screen yet (just opened): the question can't be asked without it,
      // and letting go now would send the waiting change unasked a moment later. Look again shortly.
      if (!mine && localPending() && waitedForPage++ < 40) {
        later(() => void retry(), 500);
        return;
      }
      waitedForPage = 0;
      const base = was ? was.version : version;
      const movedOn = !!live && live.updatedBy !== o.me && (base === null || live.version > base);
      noAccess = false;
      setRefused(null);
      if (movedOn && live && mine) {
        // Ask, with the game being played offered first. Nothing is sent until the coach chooses.
        version = live.version;
        held = live;
        o.on.choice?.({ mine, theirs: live.state, late: true });
        return;
      }
      writeRefusal(null);
      if (pending) void flush();
      else if (mine && localPending()) push(mine, was?.change ?? "changes made while offline");
    } catch {
      // Couldn't look: still refused, try again shortly.
      later(() => void retry(), RETRY_MS);
    } finally {
      retrying = false;
    }
  }

  /**
   * After a refusal: give up the change that wasn't saved and show the game the server has. Only on the
   * coach's say-so, and only once the server's game is in hand. Returns false if it couldn't be fetched.
   */
  async function useSaved(): Promise<boolean> {
    try {
      const r = await doFetch(url);
      if (!r.ok) return false;
      const { live } = (await r.json()) as { live: RemoteLive | null };
      if (!live) return false;
      pending = null;
      clearPendingFlag();
      writeRefusal(null);
      noAccess = false;
      version = live.version;
      o.on.clockDevice(live.clockDevice);
      if (live.clockDevice === live.updatedBy) o.on.clockName(live.updatedByName);
      o.applyRemote(live.state);
      setRefused(null);
      return true;
    } catch {
      return false;
    }
  }

  return {
    flush,
    push,
    tick,
    retry,
    teamChanged,
    useSaved,
    get version() {
      return version;
    },
    get pending() {
      return pending;
    },
    keepMine,
    useTheirs,
    /** The coach is being asked which game to keep, and hasn't answered. */
    get asking() {
      return held !== null;
    },
    /**
     * Reset on the court display: clear the shared copy too. Not while "which game?" is open (it would delete
     * the other devices' game before the coach chose): returns false and does nothing.
     */
    async clear(): Promise<boolean> {
      if (held) return false;
      noAccess = false;
      writeRefusal(null);
      setRefused(null);
      pending = null;
      version = null;
      held = null;
      keepingMine = false;
      aside = null;
      o.on.choice?.(null);
      clearPendingFlag();
      setSeen(false);
      await doFetch(url, { method: "DELETE" }).catch(() => undefined);
      return true;
    },
  };
}
