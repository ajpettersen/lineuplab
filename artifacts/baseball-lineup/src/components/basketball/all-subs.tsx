import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, ListOrdered, Scale, Trophy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MinutesAtEnd, PlanDialog, SubPill } from "@/components/basketball/live-subs";
import {
  applyRebalance,
  courtSpots,
  projectMinutes,
  rotationKey,
  upcomingPlan,
  upcomingSubs,
  type LiveState,
} from "@/lib/basketball-live";
import { swapInPlan } from "@/lib/basketball-live-edit";
import { formatClock, periodName, periodShort, periodsOf, shiftSlots } from "@/lib/basketball-rotation";

const fmt = (sec: number) => formatClock(Math.max(0, sec) / 60);

type Pair = { in: string; out: string };
type Row =
  | { kind: "due"; label: string; five: string[]; pairs: Pair[] }
  | { kind: "plan"; label: string; five: string[]; pairs: Pair[]; k: number }
  | { kind: "flex"; label: string; five: string[]; pairs: Pair[] };

/**
 * Court display → Subs: every sub still to come, on the game clock, with who
 * goes in and out and the five after it, and everyone's minutes at the end.
 * Always the live plan. Changes are the court display's own (tap two players
 * to swap them, Change planned subs, Rebalance, Manual sub); nothing here
 * changes the plan by itself.
 */
export function AllSubs({
  view,
  targets,
  nameOf,
  canEdit,
  onSavePlan,
  onRebalance,
  onManual,
  onFlex,
}: {
  view: LiveState;
  targets: Map<string, { targetSec: number }>;
  nameOf: (id: string) => string;
  canEdit: boolean;
  onSavePlan: (plan: { shifts: string[][]; firstShift: number }, describe: string) => void;
  onRebalance: () => void;
  onManual: () => void;
  onFlex: (() => void) | null;
}) {
  const periods = periodsOf(view.settings);
  const pregame = view.phase === "pregame";
  const ended = view.phase === "final";
  const inOvertime = view.half > periods;
  // Before tip-off, the plan from the starting five.
  const base = useMemo(() => (ended || inOvertime ? { shifts: [], firstShift: 0 } : upcomingPlan(pregame ? { ...view, phase: "live" } : view)), [view, ended, inOvertime, pregame]);
  const key = rotationKey(view);
  const editable = canEdit && !pregame && !ended && !inOvertime;
  // Swaps not saved yet, and the game they were made on.
  const [draft, setDraft] = useState<{ key: string; shifts: string[][] } | null>(null);
  const [picked, setPicked] = useState<{ row: number; id: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  useEffect(() => {
    if (draft && draft.key !== key) {
      setDraft(null);
      setPicked(null);
      setNote("The game moved on (a sub, the next shift, or a change on another device), so your swaps weren't saved. This is the plan from where the game is now.");
    }
  }, [key, draft]);
  const shifts = draft?.shifts ?? base.shifts;

  const slots = shiftSlots(view.settings);
  const clockAt = (i: number) => {
    const slot = slots[i];
    if (!slot) return "";
    const t = `${periodShort(slot.period, periods)} ${fmt((view.settings.halfMinutes - slot.startMin) * 60)}`;
    return slot.startMin === 0 && slot.period > 1 ? `${t} · start of ${periodName(slot.period, periods).toLowerCase()}` : t;
  };
  // The subs as the game would play them (with swaps not saved yet), each with the next-sub line's own pairs.
  const planned = useMemo(() => {
    if (ended || inOvertime) return [];
    const from = draft ? applyRebalance(view, Date.now(), { shifts: draft.shifts, firstShift: base.firstShift }) : pregame ? { ...view, phase: "live" as const } : view;
    return upcomingSubs(from);
  }, [view, draft, base.firstShift, ended, inOvertime, pregame]);
  const rows: Row[] = [];
  let k = 0;
  // Planned rows line up one for one with upcomingPlan's sub times (lib/basketball-live.ts), so a swap at row k is a swap in shifts[k].
  for (const sub of planned) {
    if (sub.flex) rows.push({ kind: "flex", label: sub.waiting ? `Now · closing five (flex from ${clockAt(sub.shift)})` : `${clockAt(sub.shift)} · flex`, five: sub.five, pairs: sub.pairs });
    else if (sub.waiting) rows.push({ kind: "due", label: `Now · ${clockAt(sub.shift)} sub is waiting`, five: sub.five, pairs: sub.pairs });
    else rows.push({ kind: "plan", label: clockAt(sub.shift), five: sub.five, pairs: sub.pairs, k: k++ });
  }

  // In spot order, like the planned fives, so whoever goes in is paired with whoever had that spot.
  const now = courtSpots(view).slice().sort((a, b) => (a.spot ?? 9) - (b.spot ?? 9)).map((x) => x.id);
  const available = view.players.filter((p) => !view.outIds.includes(p.id)).map((p) => p.id);
  const plan = draft ? { shifts: draft.shifts, firstShift: base.firstShift } : null;
  const projection = useMemo(
    () => projectMinutes(plan ? applyRebalance(view, Date.now(), plan) : view),
    [view, draft], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const tap = (row: Row, id: string) => {
    if (!editable || row.kind !== "plan") return;
    setNote(null);
    if (!picked || picked.row !== row.k) return setPicked({ row: row.k, id });
    if (picked.id === id) return setPicked(null);
    const next = swapInPlan(shifts, row.k, picked.id, id);
    setPicked(null);
    if (next === shifts) return;
    if (JSON.stringify(next) === JSON.stringify(base.shifts)) return setDraft(null);
    setDraft({ key: draft?.key ?? key, shifts: next });
  };

  const status = pregame
    ? "Before tip-off: the plan from the starting five."
    : ended
      ? "The game has ended."
      : inOvertime
        ? "Overtime: you choose the subs."
        : view.phase === "halftime"
          ? "Halftime."
          : `${periodName(view.half, periods)} · ${fmt(view.clockSec)}`;

  return (
    <main className="flex flex-1 flex-col gap-3 p-3 pad:min-h-0 pad:p-5 low:gap-2 low:py-2">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-bold uppercase leading-tight pad:text-3xl">Rest of the game</h2>
          <p className="text-sm text-muted-foreground">{status}</p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-11 gap-1" onClick={() => setPlanOpen(true)}><ListOrdered className="h-4 w-4" /> Change planned subs</Button>
            <Button variant="outline" className="h-11 gap-1" onClick={onRebalance}><Scale className="h-4 w-4" /> Rebalance</Button>
            <Button variant="outline" className="h-11 gap-1" onClick={onManual}><ArrowLeftRight className="h-4 w-4" /> Manual sub</Button>
            {onFlex && <Button variant="outline" className="h-11 gap-1" onClick={onFlex}><Trophy className="h-4 w-4" /> Closing five</Button>}
          </div>
        )}
      </div>

      {note && <p className="shrink-0 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-semibold">{note}</p>}

      <div className="grid gap-3 pad:min-h-0 pad:flex-1 pad:landscape:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] pad:portrait:grid-rows-[minmax(0,1fr)_auto]">
        <section aria-label="Subs to come" className="flex flex-col gap-2 pad:min-h-0">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>On court now: <span className="font-semibold text-foreground">{now.map(nameOf).join(", ")}</span></span>
            {editable && rows.some((r) => r.kind === "plan") && (picked ? (
              <span>
                Moving <span className="font-semibold text-foreground">{nameOf(picked.id)}</span>: tap another player at that sub time
                <button type="button" className="ml-1 inline-flex h-8 w-8 items-center justify-center align-middle hover:text-foreground" onClick={() => setPicked(null)} aria-label="Cancel swap">
                  <X className="h-4 w-4" />
                </button>
              </span>
            ) : (
              <span>Tap a player, then another at the same sub time, to swap them.</span>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className="rounded-md border px-3 py-4 text-sm text-muted-foreground">
              {ended ? "No more subs: the game has ended." : inOvertime ? "No planned subs in overtime. Use Manual sub." : "No more planned subs."}
            </p>
          ) : (
            <ol className="divide-y overflow-y-auto overscroll-contain rounded-md border pad:min-h-0">
              {rows.map((row, n) => {
                const ins = row.pairs.map((x) => x.in);
                const changed = row.kind === "plan" && draft && JSON.stringify(row.five) !== JSON.stringify(base.shifts[row.k]);
                const pickedHere = row.kind === "plan" && picked?.row === row.k;
                return (
                  <li
                    key={`${row.kind}-${n}`}
                    aria-current={n === 0 ? "step" : undefined}
                    className={`space-y-1.5 px-3 py-2 ${n === 0 ? "border-l-4 border-l-primary bg-primary/5" : ""} ${changed ? "bg-amber-50 dark:bg-amber-950/30" : ""}`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-mono text-sm font-bold tabular-nums">
                        {n === 0 && <span className="mr-2 rounded bg-primary px-1.5 py-0.5 font-sans text-xs font-bold uppercase text-primary-foreground">Next</span>}
                        {row.label}
                      </span>
                      <span className="text-sm">
                        {row.kind === "flex" && row.five.length === 0
                          ? "Coach's pick: choose the closing five"
                          : row.pairs.length === 0
                            ? <span className="text-muted-foreground">Same five stay on</span>
                            : row.pairs.map((x, i) => (
                                <span key={x.in} className="whitespace-nowrap">
                                  {i > 0 && <span className="mx-1 text-muted-foreground">·</span>}
                                  <span className="font-semibold">{nameOf(x.in)}</span> in for <span className="font-semibold">{nameOf(x.out)}</span>
                                </span>
                              ))}
                      </span>
                    </div>
                    {row.five.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {row.five.map((id, col) => (
                          <SubPill
                            key={id}
                            name={nameOf(id)}
                            tone={ins.includes(id) ? "new" : "on"}
                            spot={col + 1}
                            label={row.label}
                            on={pickedHere && picked?.id === id}
                            disabled={!editable || row.kind !== "plan"}
                            onTap={() => tap(row, id)}
                          />
                        ))}
                      </div>
                    )}
                    {pickedHere && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bench</span>
                        {available.filter((id) => !row.five.includes(id)).map((id) => (
                          <SubPill key={id} name={nameOf(id)} tone="bench" label={row.label} on={false} onTap={() => tap(row, id)} />
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {draft && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button className="h-11" onClick={() => { onSavePlan({ shifts: draft.shifts, firstShift: base.firstShift }, "changed the planned subs"); setDraft(null); setPicked(null); }}>Save swaps</Button>
              <Button variant="outline" className="h-11" onClick={() => { setDraft(null); setPicked(null); }}>Cancel</Button>
              <span className="text-xs text-muted-foreground">Undo on Court puts the old plan back.</span>
            </div>
          )}
        </section>
        <section aria-label="Minutes at the end" className="shrink-0 rounded-md border p-3 pad:min-h-0 pad:overflow-y-auto">
          <MinutesAtEnd players={available} projected={projection.sec} targets={targets} nameOf={nameOf} title={draft ? "Minutes at the end with these swaps" : "Minutes at the end, as planned"} columns="grid-cols-2 pad:portrait:grid-cols-3" />
          {projection.openSec > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">{fmt(projection.openSec)} of flex time isn't in anyone's total until you pick the closing five.</p>
          )}
        </section>
      </div>

      {planOpen && (
        <PlanDialog
          key={key}
          view={view}
          targets={targets}
          nameOf={nameOf}
          notice={null}
          saving={false}
          onClose={() => setPlanOpen(false)}
          onSave={(p) => { onSavePlan(p, "changed the planned subs"); setPlanOpen(false); setDraft(null); }}
        />
      )}
    </main>
  );
}
