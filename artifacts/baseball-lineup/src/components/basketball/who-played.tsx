import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Pencil, Plus, Star, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { toastError } from "@/lib/toast-error";
import { formatClock, periodsOf, type RotationResult } from "@/lib/basketball-rotation";
import { BASKETBALL_SEASON_KEY } from "@/lib/basketball-season";
import { BASKETBALL_SETUP_KEY, type BasketballSetup, type GameLineup } from "@/lib/basketball-setup";
import { evenShare, MINUTE, ON_COURT, startingEntries, type Entries, type Entry, type StatsRow } from "@/lib/basketball-who-played";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const fmt = (sec: number) => formatClock(sec / 60);

interface GameStats { tracked: boolean; byHand?: boolean; gameSec?: number | null; players: StatsRow[] }

/**
 * Game page → Game stats: for a finished game the Court Display never
 * tracked, lets a coach tick who played and about how long, so the season's
 * minutes stay right. Says "Entered by hand" afterwards, and only a hand
 * entry can be edited. Shows nothing for a tracked or unfinished game.
 */
export function WhoPlayed({ gameId, finished, canEdit, setup, lineup, rotation }: {
  gameId: number;
  finished: boolean;
  canEdit: boolean;
  setup: BasketballSetup | undefined;
  lineup: GameLineup | null | undefined;
  rotation: RotationResult | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { data: stats } = useQuery({
    queryKey: ["basketball-game-stats", gameId],
    enabled: !!gameId,
    queryFn: async (): Promise<GameStats> => {
      const r = await fetch(`${BASE}/api/basketball-games/${gameId}/stats`);
      if (!r.ok) throw new Error(`GET /api/basketball-games/${gameId}/stats failed (${r.status})`);
      return r.json();
    },
  });
  if (!finished || !stats || !setup) return null;
  const byHand = stats.tracked && stats.byHand === true;
  if (stats.tracked && !byHand) return null;
  if (!byHand && !canEdit) return null;
  return (
    <div data-testid="who-played" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
      {byHand ? (
        <p><span className="font-semibold">Entered by hand.</span> <span className="text-muted-foreground">These minutes weren't tracked on the Court Display, so there are no points or +/− for this game.</span></p>
      ) : (
        <p className="text-muted-foreground">Didn't track this game? Tick who played so the season's minutes stay right.</p>
      )}
      {canEdit && (
        <Button variant={byHand ? "outline" : "default"} className="h-11 gap-2" onClick={() => setOpen(true)}>
          {byHand ? <Pencil className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
          {byHand ? "Edit" : "Add who played"}
        </Button>
      )}
      {open && (
        <WhoPlayedDialog
          gameId={gameId}
          setup={setup}
          lineup={lineup}
          rotation={rotation}
          saved={byHand ? stats.players : null}
          savedGameSec={byHand ? stats.gameSec ?? null : null}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function WhoPlayedDialog({ gameId, setup, lineup, rotation, saved, savedGameSec, onClose }: {
  gameId: number;
  setup: BasketballSetup;
  lineup: GameLineup | null | undefined;
  rotation: RotationResult | null | undefined;
  saved: StatsRow[] | null;
  /** An entry being edited keeps the game length it was saved with, whatever the team's format is now. */
  savedGameSec: number | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const gameSec = savedGameSec ?? Math.round(periodsOf(setup.settings) * setup.settings.halfMinutes * 60);
  const players = setup.players;
  const [entries, setEntries] = useState<Entries>(() =>
    startingEntries({ playerIds: players.map((p) => p.id), gameSec, saved, lineup, rotation }),
  );
  const fromPlan = !saved && !!lineup && !!rotation && rotation.minutes.length > 0;
  const ticked = useMemo(() => players.filter((p) => entries[p.id]?.on), [players, entries]);
  const total = ticked.reduce((sum, p) => sum + entries[p.id].sec, 0);
  const room = gameSec * Math.min(ON_COURT, ticked.length);
  const left = room - total;
  const starters = ticked.filter((p) => entries[p.id].started).length;
  const set = (id: number, next: Partial<Entry>) => setEntries((all) => ({ ...all, [id]: { ...all[id], ...next } }));
  const toggle = (id: number, on: boolean) => {
    if (!on) return set(id, { on: false, sec: 0, started: false });
    // A newly ticked player takes what's left to hand out (at least a minute, at most the game).
    const roomWith = gameSec * Math.min(ON_COURT, ticked.length + 1);
    const spare = Math.floor(Math.max(0, roomWith - total) / MINUTE) * MINUTE;
    set(id, { on: true, sec: Math.min(gameSec, Math.max(MINUTE, spare)) });
  };
  const splitEvenly = () => {
    const share = Math.max(MINUTE, evenShare(gameSec, ticked.length));
    setEntries((all) => Object.fromEntries(Object.entries(all).map(([id, e]) => [id, e.on ? { ...e, sec: share } : e])));
  };
  const save = useMutation({
    mutationFn: async (v: { key: string; body: { starterIds: number[]; playedSec: Record<string, number> } }) => {
      const r = await fetch(`${BASE}/api/basketball-games/${gameId}/hand-minutes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": v.key },
        body: JSON.stringify(v.body),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Couldn't save who played (${r.status})`);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["basketball-game-stats", gameId] });
      void qc.invalidateQueries({ queryKey: BASKETBALL_SEASON_KEY });
      void qc.invalidateQueries({ queryKey: BASKETBALL_SETUP_KEY });
      toast({ title: "Saved who played" });
      onClose();
    },
    onError: (err) => toastError(toast, "Couldn't save who played", err),
  });
  const submit = () =>
    save.mutate({
      // One key per tap, so a save that's sent twice is only written once.
      key: crypto.randomUUID(),
      body: {
        starterIds: ticked.filter((p) => entries[p.id].started).map((p) => p.id),
        playedSec: Object.fromEntries(ticked.map((p) => [String(p.id), Math.round(entries[p.id].sec)])),
      },
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] w-[calc(100vw-1rem)] max-w-lg overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Who played</DialogTitle>
          <DialogDescription>
            Tick who played and about how long ({fmt(gameSec)} game). Tap the star for the starting five.
            {fromPlan ? " The minutes start from this game's planned rotation." : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
          <p data-testid="who-played-left" className={left < 0 ? "font-semibold text-destructive" : "font-medium"}>
            {ticked.length === 0
              ? "Tick at least one player."
              : left < 0
                ? `${fmt(-left)} too many. Take some minutes off.`
                : `Minutes left to hand out: ${fmt(left)}`}
          </p>
          <Button type="button" variant="outline" className="h-11" disabled={ticked.length === 0} onClick={splitEvenly}>Split evenly</Button>
        </div>
        <ul className="divide-y">
          {players.map((p) => {
            const e = entries[p.id] ?? { on: false, sec: 0, started: false };
            return (
              // On a narrow phone the star and minutes drop to a second line, so the name keeps its room.
              <li key={p.id} className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 py-1.5">
                <label className="flex min-h-11 min-w-[9rem] flex-1 cursor-pointer items-center gap-3">
                  <Checkbox className="h-6 w-6" checked={e.on} onCheckedChange={(v) => toggle(p.id, v === true)} aria-label={`${p.name} played`} />
                  <span className={`min-w-0 truncate ${e.on ? "font-medium" : "text-muted-foreground"}`}>
                    {p.number != null && <span className="mr-1 text-muted-foreground">#{p.number}</span>}
                    {p.name}
                  </span>
                </label>
                {e.on && (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={e.started}
                      aria-label={`${p.name} started`}
                      disabled={!e.started && starters >= ON_COURT}
                      onClick={() => set(p.id, { started: !e.started })}
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md border disabled:opacity-40 ${e.started ? "border-amber-400 bg-amber-100 text-amber-700" : "text-muted-foreground hover:bg-muted"}`}
                    >
                      <Star className="h-4 w-4" fill={e.started ? "currentColor" : "none"} />
                    </button>
                    <div className="flex shrink-0 items-center">
                      <Button type="button" variant="outline" size="icon" className="h-11 w-11" aria-label={`One minute less for ${p.name}`} disabled={e.sec <= MINUTE} onClick={() => set(p.id, { sec: Math.max(MINUTE, e.sec - MINUTE) })}>
                        <Minus className="h-4 w-4" />
                      </Button>
                      <span className="w-12 text-center font-mono tabular-nums">{fmt(e.sec)}</span>
                      <Button type="button" variant="outline" size="icon" className="h-11 w-11" aria-label={`One minute more for ${p.name}`} disabled={e.sec >= gameSec} onClick={() => set(p.id, { sec: Math.min(gameSec, e.sec + MINUTE) })}>
                        <Plus className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          Counts toward season minutes, games and starts. A game entered by hand has no points or +/−. Anyone left unticked counts as out{lineup ? ", unless this game's lineup says they were here" : ""}.
        </p>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="h-11" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button className="h-11" onClick={submit} disabled={save.isPending || ticked.length === 0 || left < 0}>{save.isPending ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
