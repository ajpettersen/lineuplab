import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getGetGameQueryKey } from "@workspace/api-client-react";
import { ArrowLeftRight, ListOrdered, Loader2, RotateCcw, Scale, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ManualSubDialog } from "@/components/basketball/manual-sub-dialog";
import { RebalanceDialog } from "@/components/basketball/rebalance-dialog";
import { useToast } from "@/hooks/use-toast";
import { useTeamContext } from "@/hooks/use-team-context";
import {
  applyRebalance,
  courtSpots,
  currentShift,
  elapsedGameSec,
  fixStretch,
  flexIsNext,
  lineupKey,
  manualSub,
  nextFiveIds,
  nextSubPairs,
  onCourtIds,
  overtimeIsNext,
  pairsForFive,
  pastStretches,
  projectMinutes,
  rotationKey,
  secondsToNextSub,
  setNextFive,
  settle,
  undoLast,
  upcomingPlan,
  withLineupFrom,
  type LiveState,
} from "@/lib/basketball-live";
import { canEditSubs, editLiveGame, fixKey, hasPageEdit, isPageDevice, suggestRebalance, swapInPlan, type EditResult } from "@/lib/basketball-live-edit";
import { fetchGameStatus, liveQueryFn, liveQueryKey, newerLive, type SharedLive } from "@/lib/basketball-reset";
import { formatClock, gameLength, minutesBefore, periodName, periodShort, periodsOf, shiftSlots } from "@/lib/basketball-rotation";
import { gameStatsPayload, queueStats } from "@/lib/basketball-stats-outbox";
import { BASKETBALL_SEASON_KEY, fetchBasketballSeason, normalizeSeason } from "@/lib/basketball-season";
import { rebalanceRules, type BasketballSetup } from "@/lib/basketball-setup";
import { minuteTargets, paceOf, seasonBeforeGame } from "@/lib/basketball-targets";
import { shortNames } from "@/lib/short-names";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const fmt = (sec: number) => formatClock(Math.max(0, sec) / 60);
const MOVED = "The game changed on another device while you were looking. This is updated from where it is now: check it, then save again.";

type Open = { kind: "rebalance" | "plan" | "manual"; key: string; notice: string | null };
/**
 * How long after a save the page keeps checking that the change is still on
 * the game. A display that was offline can save its old copy a while later.
 */
const WATCH_MS = 120_000;
/** A change saved here, checked for a while in case a court display that hadn't heard of it saves over it. */
type Watch = {
  version: number;
  until: number;
  describe: string;
  /** After the game (a fix to who played). */
  fix: boolean;
  /** Is it still on this game? */
  still: (s: LiveState) => boolean;
  /** Make it again on top of the game as it is now. */
  again: (s: LiveState, t: number) => LiveState;
  /** What it was made on, to tell whether that part of the game changed since. */
  beforeKey: string;
};
const keyFor = (fix: boolean) => (fix ? fixKey : lineupKey);

/** A moment of the game, from game seconds: "2H 7:30". `end` reads a period's last second as its end, not the next one's start. */
function gameClock(settings: LiveState["settings"], sec: number, end = false): string {
  const periods = periodsOf(settings);
  const last = periods + (settings.overtimes?.length ?? 0);
  let p = 1;
  while (p < last && (end ? sec > minutesBefore(settings, p + 1) * 60 : sec >= minutesBefore(settings, p + 1) * 60)) p++;
  return `${periodShort(p, periods)} ${fmt(minutesBefore(settings, p + 1) * 60 - sec)}`;
}

/**
 * Subs during a game, from its page: the same Rebalance, Manual sub and Undo as
 * the court display, plus changing who goes in at each sub time still to come.
 * Saved to the shared live game (lib/basketball-live-edit.ts), so an open court
 * display follows within about a second; works with none open, too.
 */
export function LiveSubs({ gameId, setup }: { gameId: number; setup: BasketballSetup }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: team } = useTeamContext();
  const liveKey = liveQueryKey(gameId);
  const { data: live } = useQuery({ queryKey: liveKey, queryFn: liveQueryFn(qc, gameId), refetchInterval: 2_000 });
  /** Show a copy saved here, never letting an older look that was already out land over it. */
  const setLive = async (l: SharedLive) => {
    await qc.cancelQueries({ queryKey: liveKey });
    qc.setQueryData(liveKey, (here: SharedLive | null | undefined) => newerLive(here, l));
  };
  const { data: season } = useQuery({ queryKey: BASKETBALL_SEASON_KEY, queryFn: fetchBasketballSeason, select: normalizeSeason, staleTime: 5 * 60_000 });
  const { data: savedStats } = useQuery({
    queryKey: ["basketball-game-stats", gameId],
    queryFn: async (): Promise<{ players: { playerId: number; seconds: number }[] }> => {
      const r = await fetch(`${BASE}/api/basketball-games/${gameId}/stats`);
      if (!r.ok) throw new Error(`GET /api/basketball-games/${gameId}/stats failed (${r.status})`);
      return r.json();
    },
  });
  const [now, setNow] = useState(() => Date.now());
  const running = !!live?.state.runningSince;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [running]);
  const [open, setOpen] = useState<Open | null>(null);
  const [saving, setSaving] = useState(false);
  // Tap-to-swap on the plan below: swaps not saved yet (and the game they were made on), and the player tapped first.
  const [draft, setDraft] = useState<{ key: string; shifts: string[][] } | null>(null);
  const [picked, setPicked] = useState<{ row: number; id: string; key: string } | null>(null);
  const [gridNote, setGridNote] = useState<string | null>(null);
  // Rebalance suggested after a change here left minutes uneven: for that game only, until dismissed.
  const [suggestFor, setSuggestFor] = useState<string | null>(null);
  // A change saved here that's being checked, and one found replaced by another device.
  const [watch, setWatch] = useState<Watch | null>(null);
  const [lost, setLost] = useState<(Watch & { by: string }) | null>(null);
  useEffect(() => {
    if (!live) return;
    // It came back (say, Undo on Court Display's "Your change replaced …").
    if (lost?.still(live.state)) setLost(null);
    if (!watch) return;
    if (live.version > watch.version && !watch.still(live.state)) {
      setLost({ ...watch, by: live.updatedByName ?? (isPageDevice(live.updatedBy) ? "The game page" : "Court Display") });
      setWatch(null);
    } else if (Date.now() > watch.until) {
      setWatch(null);
    }
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  // After the game: who was on court in each stretch, with fixes not saved yet.
  const [fixDraft, setFixDraft] = useState<{ key: string; fives: string[][] } | null>(null);

  const view = useMemo(() => (canEditSubs(live) ? settle(live.state, Date.now()) : null), [live, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameMap = useMemo(
    () => shortNames(view?.players ?? [], (id) => setup.players.find((x) => String(x.id) === id)?.number ?? null),
    [view?.players, setup.players],
  );
  // The game moved while a window was open (a sub on the court display, the next shift): show it again from where it is now.
  const liveKeyNow = view ? rotationKey(view) : null;
  const ended = view?.phase === "final";
  // What tap-to-swap was made on: the plan during the game, who played when after it.
  const editKey = view ? (ended ? fixKey(view) : rotationKey(view)) : null;
  useEffect(() => {
    if (!open || saving) return;
    if (liveKeyNow === null || ended) setOpen(null);
    else if (liveKeyNow !== open.key) setOpen({ ...open, key: liveKeyNow, notice: MOVED });
  }, [liveKeyNow, open, saving, ended]);
  // Same for swaps not saved yet: they were made on a game that has moved on.
  useEffect(() => {
    if (saving) return;
    if (picked && editKey !== picked.key) setPicked(null);
    if (draft && editKey !== draft.key) {
      setDraft(null);
      setGridNote("The game changed on another device, so your swaps weren't saved. This is the plan from where the game is now.");
    }
    if (fixDraft && editKey !== fixDraft.key) {
      setFixDraft(null);
      setGridNote("Who played was changed on another device, so your fixes weren't saved. This is what it says now.");
    }
  }, [editKey, draft, fixDraft, picked, saving]);
  if (!view) return null;
  const nameOf = (id: string) => nameMap.get(id) ?? id;

  // Minute targets and who's owed time, as on the court display.
  const gameSec = gameLength(view.settings) * 60;
  const availableIds = view.players.filter((p) => !view.outIds.includes(p.id)).map((p) => p.id);
  const seasonLines = season && season.gamesTracked > 0
    ? seasonBeforeGame(season.players, new Map((savedStats?.players ?? []).map((p) => [p.playerId, p.seconds])))
    : null;
  const targets = minuteTargets(availableIds, gameSec, seasonLines);
  const owed = (id: string) => paceOf(view.playedSec[id] ?? 0, targets.get(id)?.targetSec ?? 0, elapsedGameSec(view) / gameSec).owedSec;

  const periods = periodsOf(view.settings);
  const otNext = overtimeIsNext(view);
  const inOvertime = view.half > periods;
  const canPlan = !ended && !otNext && !inOvertime;
  const onIds = new Set(onCourtIds(view));
  const pairs = nextSubPairs(view);
  const toNext = secondsToNextSub(view);
  const flexNext = flexIsNext(view);
  // The rest of the game, with any swaps not saved yet.
  const base = canPlan ? upcomingPlan(view) : { shifts: [], firstShift: 0 };
  const shown = draft?.shifts ?? base.shifts;
  const planSlots = shiftSlots(view.settings).filter((x, i) => i >= base.firstShift && !x.flex);
  const at = (k: number) => (planSlots[k] ? `${periodShort(planSlots[k].period, periods)} ${fmt((view.settings.halfMinutes - planSlots[k].startMin) * 60)}` : "");
  const myName = team?.currentUser?.displayName ?? null;
  /**
   * After a save here: show it, and keep checking for a while that it's still
   * on the game (a court display that hadn't heard of it could save over it).
   */
  const keep = (r: Extract<EditResult, { result: "done" }>, describe: string, fix = false, again?: Watch["again"]) => {
    void setLive(r.live);
    setLost(null);
    if (!r.edit) return setWatch(null);
    const saved = r.live.state;
    const edit = r.edit;
    setWatch({
      version: r.live.version,
      until: Date.now() + WATCH_MS,
      describe,
      fix,
      still: (s) => hasPageEdit(s, edit),
      again: again ?? ((s, t) => withLineupFrom(s, saved, t)),
      beforeKey: keyFor(fix)(r.before),
    });
    // A display that saved over it shows up on the next looks; look once more soon in case those pause.
    setTimeout(() => void qc.invalidateQueries({ queryKey: liveKey }), 2_500);
  };
  /** Saved stats follow a fix after the game (the court display does this during it). */
  const sendStats = async (s: LiveState) => {
    const payload = gameStatsPayload(s);
    if (payload) await queueStats(gameId, payload);
    [["basketball-game-stats", gameId], BASKETBALL_SEASON_KEY, ["basketball-lineups"]].forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
  };
  /** Fixes after the game stop once a final score is saved (another coach may have just saved it). */
  const scoreSaved = async () => {
    const status = await fetchGameStatus(gameId).catch(() => null);
    if (status !== "completed") return false;
    toast({ title: "Nothing changed", description: "This game has a final score now, so who played can't be changed." });
    [getGetGameQueryKey(gameId), liveKey].forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
    return true;
  };
  const applyAgain = async () => {
    if (!lost || !live) return;
    setSaving(true);
    try {
      if (lost.fix && (await scoreSaved())) return setLost(null);
      const keyOf = lost.fix ? fixKey : rotationKey;
      const r = await editLiveGame({ gameId, seenKey: keyOf(settle(live.state, Date.now())), keyOf, change: lost.again, describe: lost.describe, name: myName });
      if (r.result === "done") {
        keep(r, lost.describe, lost.fix, lost.again);
        if (lost.fix) await sendStats(r.live.state);
        toast({ title: "Applied again", description: "Court Display shows it within a second." });
      } else if (r.result === "moved") {
        void setLive(r.latest);
        toast({ title: "Nothing changed yet", description: "The game changed again just now. Look at it, then apply it again if you still want to." });
      } else {
        toast({ title: "Nothing changed", description: r.result === "none" ? "The game isn't under way any more." : "Try again.", variant: r.result === "nothing" ? "destructive" : undefined });
        void qc.invalidateQueries({ queryKey: liveKey });
      }
    } finally {
      setSaving(false);
    }
  };
  const tapPill = (row: number, id: string) => {
    setGridNote(null);
    if (!picked || picked.row !== row) return setPicked({ row, id, key: editKey! });
    if (picked.id === id) return setPicked(null);
    const next = swapInPlan(shown, row, picked.id, id);
    setPicked(null);
    if (next === shown) return;
    if (JSON.stringify(next) === JSON.stringify(base.shifts)) return setDraft(null);
    setDraft({ key: draft?.key ?? picked.key, shifts: next });
  };
  const saveSwaps = async () => {
    if (!draft) return;
    setSaving(true);
    const plan = { shifts: draft.shifts, firstShift: base.firstShift };
    try {
      const r = await editLiveGame({ gameId, seenKey: draft.key, change: (s, t) => applyRebalance(s, t, plan), describe: "changed the planned subs", name: myName });
      if (r.result === "done") {
        keep(r, "changed the planned subs");
        checkEven(r);
        setDraft(null);
        toast({ title: "Saved", description: "Court Display shows it within a second. Undo puts the old plan back." });
      } else if (r.result === "nothing") {
        toast({ title: "Nothing changed", description: "Couldn't reach the server. Try again.", variant: "destructive" });
      } else {
        setDraft(null);
        setGridNote(r.result === "none" ? "The game isn't under way right now, so nothing was saved." : "The game changed on another device, so your swaps weren't saved. This is the plan from where the game is now.");
        if (r.result === "moved") void setLive(r.latest);
        else void qc.invalidateQueries({ queryKey: liveKey });
      }
    } finally {
      setSaving(false);
    }
  };
  const projected = draft ? projectMinutes(applyRebalance(view, now, { shifts: draft.shifts, firstShift: base.firstShift })).sec : null;
  const pill = (row: number, id: string, tone: "on" | "new" | "bench", spot?: number, onTap = tapPill, label = at(row)) => (
    <SubPill key={id} name={nameOf(id)} tone={tone} spot={spot} label={label} on={picked?.row === row && picked.id === id} onTap={() => onTap(row, id)} />
  );

  // After a change saved here: suggest Rebalance if it left the rest of the game uneven (lib/basketball-live-edit.ts).
  const checkEven = (r: Extract<EditResult, { result: "done" }>) => {
    const t = Date.now();
    const after = settle(r.live.state, t);
    setSuggestFor(suggestRebalance(r.before, r.live.state, t, targets, rebalanceRules(setup.rules)) ? rotationKey(after) : null);
  };
  const suggesting = canPlan && suggestFor !== null && suggestFor === rotationKey(view) && !open;

  const openIt = (kind: Open["kind"]) => setOpen({ kind, key: rotationKey(view), notice: null });

  const save = async (describe: string, change: (s: LiveState, t: number) => LiveState) => {
    if (!open) return;
    setSaving(true);
    try {
      const r = await editLiveGame({ gameId, seenKey: open.key, change, describe, name: myName });
      if (r.result === "done") {
        keep(r, describe);
        if (open.kind !== "rebalance") checkEven(r);
        setOpen(null);
        toast({ title: "Saved", description: "Court Display shows it within a second." });
      } else if (r.result === "moved") {
        void setLive(r.latest);
        const t = Date.now();
        setNow(t);
        setOpen({ ...open, key: rotationKey(settle(r.latest.state, t)), notice: MOVED });
      } else if (r.result === "none") {
        setOpen(null);
        toast({ title: "Nothing to change", description: "The game isn't under way on the court display right now." });
        void qc.invalidateQueries({ queryKey: liveKey });
      } else if (r.result === "raced") {
        setOpen(null);
        toast({ title: "Nothing changed", description: "Another device saved at the same moment, so its change was kept. Look again and try once more." });
        void qc.invalidateQueries({ queryKey: liveKey });
      } else {
        toast({ title: "Nothing changed", description: "Couldn't reach the server. Try again.", variant: "destructive" });
      }
    } finally {
      setSaving(false);
    }
  };

  // After the game: who was on court in each stretch, and fixing it (tap-to-swap, as with the plan).
  const stretches = ended ? pastStretches(view) : [];
  const baseFives = stretches.map((x) => x.on);
  const fives = fixDraft?.fives ?? baseFives;
  const same = (a: string[], b: string[]) => [...a].sort().join(",") === [...b].sort().join(",");
  const fixesIn = (fs: string[][]) => stretches.map((x, k) => ({ ...x, five: fs[k] })).filter((x, k) => !same(fs[k], baseFives[k]));
  const applyFixes = (fixes: { from: number; to: number; five: string[] }[]) => (s: LiveState) => fixes.reduce((x, f) => fixStretch(x, f.from, f.to, f.five), s);
  const stretchLabel = (k: number) => (stretches[k] ? `${gameClock(view.settings, stretches[k].from)} – ${gameClock(view.settings, stretches[k].to, true)}` : "");
  const tapFix = (row: number, id: string) => {
    setGridNote(null);
    if (!picked || picked.row !== row) return setPicked({ row, id, key: editKey! });
    if (picked.id === id) return setPicked(null);
    const next = swapInPlan(fives, row, picked.id, id);
    setPicked(null);
    if (next === fives) return;
    if (fixesIn(next).length === 0) return setFixDraft(null);
    setFixDraft({ key: fixDraft?.key ?? picked.key, fives: next });
  };
  const saveFixes = async () => {
    if (!fixDraft) return;
    const fixes = fixesIn(fixDraft.fives);
    if (fixes.length === 0) return setFixDraft(null);
    const change = applyFixes(fixes);
    const describe = "fixed who played when";
    setSaving(true);
    try {
      if (await scoreSaved()) return setFixDraft(null);
      const r = await editLiveGame({ gameId, seenKey: fixDraft.key, keyOf: fixKey, change, describe, name: myName });
      if (r.result === "done") {
        keep(r, describe, true, change);
        setFixDraft(null);
        await sendStats(r.live.state);
        toast({ title: "Saved", description: "Minutes, plus/minus and the saved stats follow. Swap them back to undo." });
      } else if (r.result === "nothing") {
        toast({ title: "Nothing changed", description: "Couldn't reach the server. Try again.", variant: "destructive" });
      } else {
        setFixDraft(null);
        setGridNote(r.result === "moved" ? "Who played was changed on another device, so your fixes weren't saved. This is what it says now." : "This game can't be changed here right now, so nothing was saved.");
        if (r.result === "moved") void setLive(r.latest);
        else void qc.invalidateQueries({ queryKey: liveKey });
      }
    } finally {
      setSaving(false);
    }
  };
  const fixedSec = ended ? (fixDraft ? applyFixes(fixesIn(fixDraft.fives))(view).playedSec : view.playedSec) : null;

  const status =
    ended ? "The game has ended"
    : view.phase === "halftime" ? "Halftime"
    : `${periodName(view.half, periods)} · ${fmt(view.clockSec)}${view.runningSince ? "" : " (clock stopped)"}`;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle>{ended ? "Who played" : "Subs during the game"}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {ended
            ? "The game has ended. Until a final score is saved, you can fix who was on court when; minutes, plus/minus and the saved stats follow."
            : `Changes here go to Court Display too, within a second. ${status}.`}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {lost && live && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="text-sm font-semibold">
              Your change ({lost.describe}) isn't on the game any more. {lost.by} saved the game right after, from a copy that didn't have it yet.
            </p>
            {keyFor(lost.fix)(live.state) !== lost.beforeKey && (
              <p className="text-sm">
                {lost.fix ? "Who played was changed there too since then. Applying yours again replaces that." : "The lineup changed there too since then. Applying yours again puts your lineup back in place of that one."}
              </p>
            )}
            <p className="text-xs">If someone undid it on purpose, leave it.</p>
            <span className="flex flex-wrap gap-2">
              <Button size="sm" className="gap-1" disabled={saving} onClick={() => void applyAgain()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Apply it again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLost(null)}>Leave it</Button>
            </span>
          </div>
        )}
        {!ended && (<>
        <div className="text-sm">
          <span className="font-semibold">On court: </span>
          {courtSpots(view).map((x) => nameOf(x.id)).join(", ")}
        </div>
        <div className="text-sm">
          <span className="font-semibold">Next sub{toNext !== null && !flexNext ? ` at ${fmt(view.clockSec - toNext)}` : ""}: </span>
          {pairs.length ? pairs.map((p) => `${nameOf(p.in)} in for ${nameOf(p.out)}`).join(" · ") : "no change planned"}
        </div>
        <div className="flex flex-wrap gap-2">
          {canPlan && (
            <Button variant="outline" className="gap-1" onClick={() => openIt("rebalance")}><Scale className="h-4 w-4" /> Rebalance rest of game</Button>
          )}
          {canPlan && (
            <Button variant="outline" className="gap-1" onClick={() => openIt("plan")}><ListOrdered className="h-4 w-4" /> Change planned subs</Button>
          )}
          <Button variant="outline" className="gap-1" onClick={() => openIt("manual")}><ArrowLeftRight className="h-4 w-4" /> Manual sub</Button>
          <Button
            variant="outline"
            className="gap-1"
            disabled={view.undo.length === 0 || saving}
            onClick={() => {
              // Undo is one tap, as on the court display: it goes on whatever the game is now.
              const key = rotationKey(view);
              setSaving(true);
              void editLiveGame({ gameId, seenKey: key, change: undoLast, describe: "undid the last lineup change", name: myName })
                .then((r) => {
                  if (r.result === "done") {
                    keep(r, "undid the last lineup change");
                    toast({ title: "Undone", description: "Court Display shows it within a second." });
                  } else {
                    toast({ title: "Nothing changed", description: r.result === "moved" ? "The game changed on another device just now. Look again, then undo if you still want to." : "Try again." });
                    void qc.invalidateQueries({ queryKey: liveKey });
                  }
                })
                .finally(() => setSaving(false));
            }}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Undo
          </Button>
        </div>
        {suggesting && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <span className="text-sm font-semibold">That change leaves minutes uneven for the rest of the game.</span>
            <span className="flex gap-2">
              <Button size="sm" onClick={() => { setSuggestFor(null); openIt("rebalance"); }}>Rebalance rest of game</Button>
              <Button size="sm" variant="ghost" onClick={() => setSuggestFor(null)}>Keep it</Button>
            </span>
          </div>
        )}
        </>)}
        {live?.updatedByName && live.lastChange && (
          <p className="text-xs text-muted-foreground">Last change: {live.updatedByName} {live.lastChange}.</p>
        )}
        {ended && (
          <div className="space-y-2 border-t pt-3">
            {stretches.length === 0 ? (
              <p className="text-sm text-muted-foreground">This game has no record of who was on court when, so there's nothing to fix here.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold">On court</div>
                  {picked ? (
                    <span className="text-xs text-muted-foreground">
                      Moving <span className="font-medium text-foreground">{nameOf(picked.id)}</span>: tap another player at {stretchLabel(picked.row)}
                      <button type="button" className="ml-2 inline-flex h-6 w-6 items-center justify-center align-middle text-muted-foreground hover:text-foreground" onClick={() => setPicked(null)} aria-label="Cancel swap">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">Tap a player, then a bench player in the same row, to swap who played.</span>
                  )}
                </div>
                {gridNote && <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-semibold">{gridNote}</p>}
                <div className="divide-y rounded-md border">
                  {fives.map((five, k) => {
                    const changed = fixDraft && !same(five, baseFives[k]);
                    return (
                      <div key={k} className={`grid gap-2 p-2 sm:grid-cols-[8rem_1fr] sm:items-center ${changed ? "bg-primary/5" : ""}`}>
                        <div className="font-mono text-sm font-semibold tabular-nums">{stretchLabel(k)}</div>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1.5">{five.map((id) => pill(k, id, baseFives[k].includes(id) ? "on" : "new", undefined, tapFix, stretchLabel(k)))}</div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bench</span>
                            {view.players.map((p) => p.id).filter((id) => !five.includes(id)).map((id) => pill(k, id, "bench", undefined, tapFix, stretchLabel(k)))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {fixedSec && (
                  <MinutesAtEnd players={view.players.map((p) => p.id)} projected={fixedSec} targets={targets} nameOf={nameOf} title={fixDraft ? "Minutes with these fixes" : "Minutes"} />
                )}
                {fixDraft && (
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={saving} onClick={() => void saveFixes()}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Save fixes</Button>
                    <Button variant="outline" disabled={saving} onClick={() => { setFixDraft(null); setPicked(null); }}>Cancel</Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {canPlan && !ended && shown.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">Rest of the game</div>
              {picked ? (
                <span className="text-xs text-muted-foreground">
                  Moving <span className="font-medium text-foreground">{nameOf(picked.id)}</span>: tap a player at {at(picked.row)}
                  <button type="button" className="ml-2 inline-flex h-6 w-6 items-center justify-center align-middle text-muted-foreground hover:text-foreground" onClick={() => setPicked(null)} aria-label="Cancel swap">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">Tap a player, then another at the same sub time, to swap them.</span>
              )}
            </div>
            {gridNote && <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-semibold">{gridNote}</p>}
            <div className="divide-y rounded-md border">
              {shown.map((five, k) => {
                const prev = k === 0 ? courtSpots(view).map((x) => x.id) : shown[k - 1];
                const changed = draft && JSON.stringify(five) !== JSON.stringify(base.shifts[k]);
                return (
                  <div key={k} className={`grid gap-2 p-2 sm:grid-cols-[5rem_1fr] sm:items-center ${changed ? "bg-primary/5" : ""}`}>
                    <div className="font-mono text-sm font-semibold tabular-nums">{at(k)}</div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1.5">{five.map((id, col) => pill(k, id, !prev.includes(id) ? "new" : "on", col + 1))}</div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bench</span>
                        {availableIds.filter((id) => !five.includes(id)).map((id) => pill(k, id, "bench"))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {draft && projected && (
              <>
                <MinutesAtEnd players={availableIds} projected={projected} targets={targets} nameOf={nameOf} title="Minutes at the end with these swaps" />
                <div className="flex flex-wrap gap-2">
                  <Button disabled={saving} onClick={() => void saveSwaps()}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Save swaps</Button>
                  <Button variant="outline" disabled={saving} onClick={() => { setDraft(null); setPicked(null); }}>Cancel</Button>
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>

      {open?.kind === "rebalance" && (
        <RebalanceDialog
          key={open.key}
          view={view}
          targets={targets}
          rules={rebalanceRules(setup.rules)}
          nameOf={nameOf}
          notice={open.notice}
          saving={saving}
          onClose={() => setOpen(null)}
          onApply={(plan) => void save("rebalanced the rest of the game", (s, t) => applyRebalance(s, t, plan))}
        />
      )}

      {open?.kind === "plan" && (
        <PlanDialog
          key={open.key}
          view={view}
          targets={targets}
          nameOf={nameOf}
          notice={open.notice}
          saving={saving}
          onClose={() => setOpen(null)}
          onSave={(plan) => void save("changed the planned subs", (s, t) => applyRebalance(s, t, plan))}
        />
      )}

      {open?.kind === "manual" && (
        <>
          {open.notice && (
            <div className="fixed inset-x-0 top-2 z-[60] mx-auto max-w-lg rounded-md border border-primary/40 bg-background px-3 py-2 text-sm font-semibold shadow">{open.notice}</div>
          )}
          <ManualSubDialog
            key={open.key}
            onCourt={courtSpots(view).map((x) => x.id)}
            bench={availableIds.filter((id) => !onIds.has(id)).sort((a, b) => owed(b) - owed(a) || nameOf(a).localeCompare(nameOf(b)))}
            nameOf={nameOf}
            timeOf={(id) => fmt(view.playedSec[id] ?? 0)}
            saved={nextFiveIds(view) && pairs}
            planPairs={nextSubPairs(setNextFive(view, []))}
            pairsFor={(ids) => pairsForFive(view, ids)}
            nextAt={toNext !== null && !flexNext ? fmt(view.clockSec - toNext) : null}
            due={view.subsMade < currentShift(view)}
            onNow={(ids, chosen) => void save("made a sub", (s, t) => manualSub(s, t, ids, chosen))}
            onNext={(ids, chosen) => void save("set the next sub", (s) => setNextFive(s, ids, chosen))}
            onBackToPlan={() => void save("put the next sub back to the plan", (s) => setNextFive(s, []))}
            onClose={() => setOpen(null)}
          />
        </>
      )}
    </Card>
  );
}

/** A player in a planned five (or on the bench beside it): tap one, then another, to swap them. Also on the court display's Subs page. */
export function SubPill({ name, tone, spot, label, on, onTap, disabled = false }: {
  name: string;
  tone: "on" | "new" | "bench";
  spot?: number;
  /** The sub time, for screen readers. */
  label: string;
  on: boolean;
  onTap: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onTap}
      disabled={disabled}
      aria-pressed={on}
      aria-label={`${label}: ${name}${spot ? `, spot ${spot}` : ", bench"}`}
      className={`inline-flex min-h-10 touch-manipulation select-none items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 py-1 text-sm font-semibold shadow-sm disabled:cursor-default ${
        tone === "new" ? "border-primary/50 bg-primary/10 text-primary" : tone === "bench" ? "border-dashed border-border bg-background text-muted-foreground shadow-none" : "border-border bg-muted/60 text-foreground"
      } ${on ? "ring-2 ring-primary ring-offset-1" : ""}`}
    >
      {spot && <span className="text-xs font-normal opacity-60">{spot}</span>}
      {name}
    </button>
  );
}

/** Who plays at each sub time still to come: pick anyone for any spot, see where minutes end up, then save. */
export function PlanDialog({
  view,
  targets,
  nameOf,
  notice,
  saving,
  onClose,
  onSave,
}: {
  view: LiveState;
  targets: Map<string, { targetSec: number }>;
  nameOf: (id: string) => string;
  notice: string | null;
  saving: boolean;
  onClose: () => void;
  onSave: (plan: { shifts: string[][]; firstShift: number }) => void;
}) {
  const [start] = useState(() => upcomingPlan(view));
  const [shifts, setShifts] = useState(() => start.shifts.map((five) => [...five]));
  const periods = periodsOf(view.settings);
  const slots = shiftSlots(view.settings).filter((x, i) => i >= start.firstShift && !x.flex);
  const players = view.players.filter((p) => !view.outIds.includes(p.id));
  const changed = JSON.stringify(shifts) !== JSON.stringify(start.shifts);
  const plan = { shifts, firstShift: start.firstShift };
  const projected = useMemo(() => projectMinutes(applyRebalance(view, Date.now(), plan)).sec, [shifts]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (row: number, col: number, id: string) =>
    setShifts((all) =>
      all.map((five, k) => {
        if (k !== row) return five;
        const next = [...five];
        const at = next.indexOf(id);
        if (at >= 0) next[at] = next[col]; // already in this five: trade places
        next[col] = id;
        return next;
      }),
    );
  const now = courtSpots(view).map((x) => x.id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change planned subs</DialogTitle>
          <DialogDescription>
            Pick who plays at each sub time still to come. The players on court now finish this shift. Undo puts the old plan back.
          </DialogDescription>
        </DialogHeader>
        {notice && <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-semibold">{notice}</p>}
        {shifts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No planned subs left to change.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-1.5 pr-2 text-left">Sub at</th>
                  {[1, 2, 3, 4, 5].map((n) => <th key={n} className="px-1 py-1.5 text-left">{n}</th>)}
                </tr>
              </thead>
              <tbody>
                {shifts.map((five, k) => {
                  const prev = k === 0 ? now : shifts[k - 1];
                  const slot = slots[k];
                  return (
                    <tr key={k} className="border-b last:border-0">
                      <td className="whitespace-nowrap py-1.5 pr-2 font-mono tabular-nums">
                        {slot ? `${periodShort(slot.period, periods)} ${fmt((view.settings.halfMinutes - slot.startMin) * 60)}` : ""}
                      </td>
                      {five.map((id, col) => (
                        <td key={col} className="px-1 py-1">
                          <select
                            aria-label={`Sub ${k + 1}, spot ${col + 1}`}
                            value={id}
                            onChange={(e) => pick(k, col, e.target.value)}
                            className={`h-9 w-full rounded-md border bg-background px-1 ${prev.includes(id) ? "" : "font-bold text-primary"}`}
                          >
                            {players.map((p) => <option key={p.id} value={p.id}>{nameOf(p.id)}</option>)}
                          </select>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <MinutesAtEnd players={players.map((p) => p.id)} projected={projected} targets={targets} nameOf={nameOf} />
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!changed || saving} onClick={() => onSave(plan)}>Save these subs</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Each player's minutes at the end of the game against their target, most first. */
export function MinutesAtEnd({ players, projected, targets, nameOf, title = "Minutes at the end", columns = "grid-cols-2 sm:grid-cols-3" }: {
  players: string[];
  projected: Record<string, number>;
  targets: Map<string, { targetSec: number }>;
  nameOf: (id: string) => string;
  title?: string;
  /** How many columns, as grid classes (the court display's Subs page has a narrower panel). */
  columns?: string;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      <div className={`grid gap-x-6 gap-y-1 text-sm ${columns}`}>
        {players
          .slice()
          .sort((a, b) => (projected[b] ?? 0) - (projected[a] ?? 0))
          .map((id) => (
            <div key={id} className="flex justify-between gap-2">
              <span className="truncate">{nameOf(id)}</span>
              <span className="font-mono tabular-nums">
                {fmt(projected[id] ?? 0)} <span className="text-muted-foreground">/ {fmt(targets.get(id)?.targetSec ?? 0)}</span>
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}
