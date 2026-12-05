import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, ListOrdered, Loader2, Scale, Undo2, X } from "lucide-react";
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
  flexIsNext,
  manualSub,
  nextFiveIds,
  nextSubPairs,
  onCourtIds,
  overtimeIsNext,
  pairsForFive,
  projectMinutes,
  rotationKey,
  secondsToNextSub,
  setNextFive,
  settle,
  undoLast,
  upcomingPlan,
  type LiveState,
} from "@/lib/basketball-live";
import { canEditSubs, editLiveGame, suggestRebalance, swapInPlan, type EditResult } from "@/lib/basketball-live-edit";
import { fetchSharedLive, type SharedLive } from "@/lib/basketball-reset";
import { formatClock, gameLength, periodName, periodShort, periodsOf, shiftSlots } from "@/lib/basketball-rotation";
import { BASKETBALL_SEASON_KEY, fetchBasketballSeason, normalizeSeason } from "@/lib/basketball-season";
import { rebalanceRules, type BasketballSetup } from "@/lib/basketball-setup";
import { minuteTargets, paceOf, seasonBeforeGame } from "@/lib/basketball-targets";
import { shortNames } from "@/lib/short-names";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const fmt = (sec: number) => formatClock(Math.max(0, sec) / 60);
const MOVED = "The game changed on another device while you were looking. This is updated from where it is now: check it, then save again.";

type Open = { kind: "rebalance" | "plan" | "manual"; key: string; notice: string | null };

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
  const liveKey = ["basketball-live", gameId];
  const { data: live } = useQuery({ queryKey: liveKey, queryFn: () => fetchSharedLive(gameId), refetchInterval: 2_000 });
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

  const view = useMemo(() => (canEditSubs(live) ? settle(live.state, Date.now()) : null), [live, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameMap = useMemo(() => shortNames(view?.players ?? []), [view?.players]);
  // The game moved while a window was open (a sub on the court display, the next shift): show it again from where it is now.
  const liveKeyNow = view ? rotationKey(view) : null;
  useEffect(() => {
    if (!open || saving) return;
    if (liveKeyNow === null) setOpen(null);
    else if (liveKeyNow !== open.key) setOpen({ ...open, key: liveKeyNow, notice: MOVED });
  }, [liveKeyNow, open, saving]);
  // Same for swaps not saved yet: they were made on a game that has moved on.
  useEffect(() => {
    if (saving) return;
    if (picked && liveKeyNow !== (draft?.key ?? picked.key)) setPicked(null);
    if (draft && liveKeyNow !== draft.key) {
      setDraft(null);
      setGridNote("The game changed on another device, so your swaps weren't saved. This is the plan from where the game is now.");
    }
  }, [liveKeyNow, draft, picked, saving]);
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
  const canPlan = !otNext && !inOvertime;
  const onIds = new Set(onCourtIds(view));
  const pairs = nextSubPairs(view);
  const toNext = secondsToNextSub(view);
  const flexNext = flexIsNext(view);
  // The rest of the game, with any swaps not saved yet.
  const base = canPlan ? upcomingPlan(view) : { shifts: [], firstShift: 0 };
  const shown = draft?.shifts ?? base.shifts;
  const planSlots = shiftSlots(view.settings).filter((x, i) => i >= base.firstShift && !x.flex);
  const at = (k: number) => (planSlots[k] ? `${periodShort(planSlots[k].period, periods)} ${fmt((view.settings.halfMinutes - planSlots[k].startMin) * 60)}` : "");
  const tapPill = (row: number, id: string) => {
    setGridNote(null);
    if (!picked || picked.row !== row) return setPicked({ row, id, key: rotationKey(view) });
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
      const r = await editLiveGame({ gameId, seenKey: draft.key, change: (s, t) => applyRebalance(s, t, plan), describe: "changed the planned subs", name: team?.currentUser?.displayName ?? null });
      if (r.result === "done") {
        qc.setQueryData(liveKey, r.live);
        checkEven(r);
        setDraft(null);
        toast({ title: "Saved", description: "Court Display shows it within a second. Undo puts the old plan back." });
      } else if (r.result === "nothing") {
        toast({ title: "Nothing changed", description: "Couldn't reach the server. Try again.", variant: "destructive" });
      } else {
        setDraft(null);
        setGridNote(r.result === "none" ? "The game isn't under way right now, so nothing was saved." : "The game changed on another device, so your swaps weren't saved. This is the plan from where the game is now.");
        if (r.result === "moved") qc.setQueryData(liveKey, r.latest);
        else void qc.invalidateQueries({ queryKey: liveKey });
      }
    } finally {
      setSaving(false);
    }
  };
  const projected = draft ? projectMinutes(applyRebalance(view, now, { shifts: draft.shifts, firstShift: base.firstShift })).sec : null;
  const pill = (row: number, id: string, tone: "on" | "new" | "bench", spot?: number) => {
    const on = picked?.row === row && picked.id === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => tapPill(row, id)}
        aria-pressed={on}
        aria-label={`${at(row)}: ${nameOf(id)}${spot ? `, spot ${spot}` : ", bench"}`}
        className={`inline-flex min-h-10 touch-manipulation select-none items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 py-1 text-sm font-semibold shadow-sm ${
          tone === "new" ? "border-primary/50 bg-primary/10 text-primary" : tone === "bench" ? "border-dashed border-border bg-background text-muted-foreground shadow-none" : "border-border bg-muted/60 text-foreground"
        } ${on ? "ring-2 ring-primary ring-offset-1" : ""}`}
      >
        {spot && <span className="text-xs font-normal opacity-60">{spot}</span>}
        {nameOf(id)}
      </button>
    );
  };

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
      const r = await editLiveGame({ gameId, seenKey: open.key, change, describe, name: team?.currentUser?.displayName ?? null });
      if (r.result === "done") {
        qc.setQueryData(liveKey, r.live);
        if (open.kind !== "rebalance") checkEven(r);
        setOpen(null);
        toast({ title: "Saved", description: "Court Display shows it within a second." });
      } else if (r.result === "moved") {
        qc.setQueryData(liveKey, r.latest);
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

  const status =
    view.phase === "halftime" ? "Halftime"
    : `${periodName(view.half, periods)} · ${fmt(view.clockSec)}${view.runningSince ? "" : " (clock stopped)"}`;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle>Subs during the game</CardTitle>
        <p className="text-sm text-muted-foreground">Changes here go to Court Display too, within a second. {status}.</p>
      </CardHeader>
      <CardContent className="space-y-3">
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
              void editLiveGame({ gameId, seenKey: key, change: undoLast, describe: "undid the last lineup change", name: team?.currentUser?.displayName ?? null })
                .then((r) => {
                  if (r.result === "done") {
                    qc.setQueryData(liveKey, r.live);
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
        {live?.updatedByName && live.lastChange && (
          <p className="text-xs text-muted-foreground">Last change: {live.updatedByName} {live.lastChange}.</p>
        )}
        {canPlan && shown.length > 0 && (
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

/** Who plays at each sub time still to come: pick anyone for any spot, see where minutes end up, then save. */
function PlanDialog({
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
function MinutesAtEnd({ players, projected, targets, nameOf, title = "Minutes at the end" }: {
  players: string[];
  projected: Record<string, number>;
  targets: Map<string, { targetSec: number }>;
  nameOf: (id: string) => string;
  title?: string;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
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
