import { useEffect, useMemo, useRef, useState } from "react";
import type { LiveState } from "@/lib/basketball-live";
import { deviceId } from "@/lib/basketball-live-sync";
import { createLiveSync, POLL_MS, type LiveActivity, type LiveChoice, type LiveConflict } from "@/lib/live-sync-engine";

export type { LiveActivity } from "@/lib/live-sync-engine";
import type { LiveRefused } from "@/lib/live-sync-engine";
import type { TeamStanding } from "@/lib/game-team";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/**
 * Second-coach mode: share one live game between coaches' devices.
 *
 * - Every local change is pushed (PUT) with the version this device last
 *   saw; other devices poll about once a second and take newer states.
 * - Last write wins. If a push replaced someone else's newer change, the
 *   server hands back what it replaced and `conflict.undo()` puts it back.
 * - Offline: changes keep working locally (the court display saves them on
 *   the device) and the latest one is pushed when the connection is back.
 * - Deleted game: says so (`gone`), keeps changes here, and sends them if
 *   the game is restored.
 * - One device runs the clock (start/stop, timeouts); `takeClock` moves it.
 *
 * The work is done by lib/live-sync-engine.ts (tested without React).
 */
export function useLiveSync({
  gameId,
  myName,
  canWrite,
  applyRemote,
  putBack,
  localState,
  onReset,
  standing = "on",
  recheckTeam,
}: {
  gameId: number;
  myName: string | null;
  canWrite: boolean;
  applyRemote: (state: LiveState) => void;
  /** Undo on "Your change replaced …": what to put back. Default: their whole game. */
  putBack?: (replaced: LiveState, by: string | null) => LiveState;
  /** The game as kept on this device, sent after a reload if a change never reached the server. */
  localState?: () => LiveState | null;
  /** The game was reset on another device: put the page back to before the start. */
  onReset?: (info: import("@/lib/live-sync-engine").LiveResetInfo) => void;
  /** Where this coach stands with the game's team (lib/game-team). Off it, nothing is sent; see the engine. */
  standing?: TeamStanding;
  /** Look again at where the coach stands (after the server says the game isn't there). */
  recheckTeam?: () => Promise<TeamStanding>;
}) {
  const me = useRef(deviceId()).current;
  const latest = useRef({ myName, canWrite, applyRemote, localState, onReset, standing, recheckTeam });
  latest.current = { myName, canWrite, applyRemote, localState, onReset, standing, recheckTeam };
  const [clockDevice, setClockDevice] = useState<string | null>(null);
  const [clockName, setClockName] = useState<string | null>(null);
  const [activity, setActivity] = useState<LiveActivity | null>(null);
  const [online, setOnline] = useState(true);
  const [conflict, setConflict] = useState<LiveConflict | null>(null);
  const [ready, setReady] = useState(false);
  // This device has a game the other devices don't, and theirs would replace it: the coach chooses.
  const [choice, setChoice] = useState<LiveChoice | null>(null);
  // Another coach kept their device's game over the one shown here.
  const [takenOver, setTakenOver] = useState<import("@/lib/live-sync-engine").LiveTakenOver | null>(null);
  // The game was deleted (the server says it doesn't exist): nothing here can be saved to it.
  const [gone, setGone] = useState(false);
  // The server refused a save: the role was lowered, or the sign-in ended, while the page was open.
  const [refused, setRefused] = useState<LiveRefused | null>(null);

  const engine = useMemo(
    () =>
      createLiveSync({
        gameId,
        me,
        refused: setRefused,
        base: BASE,
        takenOver: setTakenOver,
        name: () => latest.current.myName,
        canWrite: () => latest.current.canWrite,
        applyRemote: (s) => latest.current.applyRemote(s),
        reset: (info) => latest.current.onReset?.(info),
        localState: () => latest.current.localState?.() ?? null,
        standing: () => latest.current.standing,
        recheckTeam: () => latest.current.recheckTeam?.() ?? Promise.resolve(latest.current.standing),
        on: { clockDevice: setClockDevice, clockName: setClockName, activity: setActivity, online: setOnline, conflict: setConflict, choice: setChoice, ready: () => setReady(true), gone: setGone },
      }),
    [gameId, me],
  );

  // Poll for the other device's changes.
  useEffect(() => {
    if (!gameId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (stopped) return;
      await engine.tick(document.visibilityState === "visible");
      if (!stopped) timer = setTimeout(loop, POLL_MS);
    };
    void loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [engine, gameId]);

  // The game's team stopped (or started again) being the active one.
  useEffect(() => {
    engine.teamChanged();
  }, [standing, engine]);

  // Given the role back while the page is open: what was refused goes out.
  useEffect(() => {
    if (canWrite) engine.retry();
  }, [canWrite, engine]);

  const push = engine.push;
  return {
    deviceId: me,
    ready,
    /** The game was deleted. */
    gone,
    /** The server refused a save here (not offline): why, and the change that wasn't saved. */
    refused,
    /** After a refusal: drop the change that wasn't saved and show the saved game. */
    useSaved: engine.useSaved,
    online,
    activity,
    /** True when this device runs the clock (or nobody has claimed it yet). */
    clockOwner: !clockDevice || clockDevice === me,
    clockName,
    conflict,
    push,
    undoConflict: () => {
      if (!conflict) return;
      const back = putBack ? putBack(conflict.state, conflict.by) : conflict.state;
      latest.current.applyRemote(back);
      push(back, `put back ${conflict.name}'s change (${conflict.change})`);
      setConflict(null);
    },
    dismissConflict: () => setConflict(null),
    /** "This device has a game the other devices don't": the two games, until the coach chooses. */
    choice,
    /** Keep this device's game (the other devices get it, if this coach can save). */
    keepMine: engine.keepMine,
    /** Take the other devices' game (this device's is put aside on the device). */
    useTheirs: engine.useTheirs,
    /** Another coach's device replaced this game with its own (until dismissed). */
    takenOver,
    dismissTakenOver: () => setTakenOver(null),
    /** True while "which game to keep" is unanswered (read when a change is made, not at render). */
    asking: () => engine.asking,
    /** Reset on the court display: clear the shared copy too. */
    clear: () => {
      engine.forgetRun();
      return engine.clear();
    },
  };
}
