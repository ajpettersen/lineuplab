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
  /** Another device kept its own game over the one this device was showing (its coach chose "Keep this one"). */
  takenOver?: (t: LiveTakenOver) => void;
  canWrite: () => boolean;
  /** The server refused a save (null: saving works again, or the coach chose the saved game). */
  refused?: (r: LiveRefused | null) => void;
  applyRemote: (state: LiveState) => void;
  /** The game as kept on this device: sent after a reload if a change here never reached the server. */
  localState?: () => LiveState | null;
  /**
   * The game was reset on another device (and maybe started again): the copy here is of a game that no longer
   * exists. Put the page back to before the start; if there is a new game it is applied right after.
   */
  reset?: (info: LiveResetInfo) => void;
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
  // It also keeps which game the change was made on (version and run), so the look before sending can tell
  // "nothing happened meanwhile" from "the game went on"; a reload, which knows neither, keeps what was noted.
  type Refusal = { change: string; version: number | null; run?: string | null; why?: LiveRefused["why"] };
  const readRefusal = (): Refusal | null => {
    try {
      const raw = store()?.getItem(refusedKey(o.gameId));
      const r = raw ? (JSON.parse(raw) as Partial<Refusal>) : null;
      const why = r?.why === "other-team" || r?.why === "left-team" ? r.why : "no-access";
      return r && typeof r.change === "string"
        ? { change: r.change, version: typeof r.version === "number" ? r.version : null, run: typeof r.run === "string" ? r.run : null, why }
        : null;
    } catch { return null; }
  };
  const writeRefusal = (r: Refusal | null) => {
    if (r) {
      // Refused again after a reload (the page doesn't know the version yet): the game is the one noted before.
      const before = r.version === null ? readRefusal() : null;
      r = before ? { ...r, version: before.version, run: before.run ?? run } : { ...r, run };
    }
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
    // Sent over the game the coach was shown (its version and run): a choice made, not a first save.
    version = theirs.version;
    setRun(theirs.run ?? null);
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
    // A change waiting here (refused, or made on a game that was reset) belonged to this device's game,
    // which is put aside: it is not sent.
    pending = null;
    clearPendingFlag();
    writeRefusal(null);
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
   * The game this device followed (it knows its run or version) is gone from the server: reset elsewhere.
   * `live` is what the server has now.
   * - Nothing waiting to be sent: the copy here is the server's game as this device last had it. Dropped, as
   *   before, and it then takes the new game if there is one.
   * - Changes made here that never reached the server: with a new game there, the coach is asked which to
   *   keep (before, they were dropped). With none, the Reset stands: dropped, and the coach is told they
   *   weren't saved (sending them would bring back the game that was reset).
   * - "Which game?" open, or a game kept here by a coach who can't save: kept.
   * A kept copy follows nothing until the coach chooses. (A game only this device has follows no run, so
   * it never comes here.)
   */
  const followedGameGone = (live: RemoteLive | null) => {
    const waiting = pending !== null || localPending();
    if (!held && !keepingMine && !(waiting && live)) return void wasReset();
    version = null;
    setRun(null);
    if (!held && !keepingMine && live) ask(live);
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
    // (While "which game?" is open it looks even with a change waiting, to ask against the server's latest.)
    if (!visible || (pending && !gone && !held)) return;
    // A refused change is waiting (also after a reload, when it is only on the device): this device neither
    // takes the other devices' game over it nor sends it, until the coach can save again (retry) or chooses.
    if (noAccess) return;
    // Off the game's team, the game isn't found under the active one: nothing to look for until it's back.
    if (offTeam(standing())) return;
    askAgainIfNowAllowed();
    try {
      const since = version;
      const r = await doFetch(`${url}${since !== null ? `?since=${since}${run ? `&run=${encodeURIComponent(run)}` : ""}` : ""}`);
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
      // A different run is a different game (reset elsewhere meanwhile, maybe started again): never sent over unasked.
      const madeOn = run ?? was?.run ?? null;
      const otherRun = !!live && madeOn !== null && !!live.run && live.run !== madeOn;
      const movedOn = !!live && (otherRun || (live.updatedBy !== o.me && (base === null || live.version > base)));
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
      // The server's game is the one the change was made on (just looked): send it on top of that, as a change
      // to it. (After a reload the version isn't known here, and a save without one over a game under way is
      // refused as a second first save: the coach would be asked for nothing.)
      if (live) {
        version = live.version;
        setRun(live.run ?? null);
      }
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
    /** Before this device's own Reset: it stops following the game, so its own delete isn't news to it. */
    forgetRun: () => setRun(null),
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
