import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { courtSpots, planRebalance, type LiveState } from "@/lib/basketball-live";
import type { RebalanceRules } from "@/lib/basketball-rebalance";
import { formatClock, periodShort, periodsOf, shiftSlots } from "@/lib/basketball-rotation";

const fmt = (sec: number) => formatClock(Math.max(0, sec) / 60);

/** Preview of a rebalanced rest of game: the shifts, where minutes end up, and any rule it couldn't meet. */
export function RebalanceDialog({
  view,
  targets,
  rules,
  nameOf,
  onClose,
  onApply,
  notice,
  saving = false,
}: {
  view: LiveState;
  targets: Map<string, { targetSec: number }>;
  rules: RebalanceRules;
  nameOf: (id: string) => string;
  onClose: () => void;
  onApply: (plan: { shifts: string[][]; firstShift: number }) => void;
  /** Shown above the plan (the game page: the game changed, so this is a new plan). */
  notice?: string | null;
  saving?: boolean;
}) {
  // Planned once when opened (the clock keeps ticking underneath).
  const [plan] = useState(() => planRebalance(view, targets, rules, nameOf));
  const periods = periodsOf(view.settings);
  const slots = shiftSlots(view.settings);
  const clockAt = (i: number) => ({ half: slots[i].period, clock: (view.settings.halfMinutes - slots[i].startMin) * 60 });
  const players = view.players.filter((p) => !view.outIds.includes(p.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto pad:landscape:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Rebalance rest of game</DialogTitle>
          <DialogDescription>
            The players on court now finish this shift. From the next sub on, the court display follows this plan. Undo puts the old plan back.
          </DialogDescription>
        </DialogHeader>
        {notice && <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-semibold">{notice}</p>}
        {plan.warnings.length > 0 && (
          <ul className="list-disc space-y-1 rounded-md border border-amber-300 bg-amber-50 py-2 pl-6 pr-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            {plan.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}
        <div className="grid min-w-0 gap-4 pad:landscape:grid-cols-[minmax(0,1fr)_15rem] pad:landscape:gap-8">
        {plan.shifts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No planned subs left to rebalance.</p>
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
                {plan.shifts.map((five, k) => {
                  const prev = k === 0 ? courtSpots(view).map((x) => x.id) : plan.shifts[k - 1];
                  const at = clockAt(plan.firstShift + k);
                  return (
                    <tr key={k} className="border-b last:border-0">
                      <td className="whitespace-nowrap py-1.5 pr-2 font-mono tabular-nums">{periodShort(at.half, periods)} {fmt(at.clock)}</td>
                      {five.map((id) => (
                        <td key={id} className={`px-1 py-1.5 ${prev.includes(id) ? "" : "font-bold text-primary"}`}>{nameOf(id)}</td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Minutes at the end</div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 pad:landscape:grid-cols-1">
            {players
              .slice()
              .sort((a, b) => (plan.projectedSec.get(b.id) ?? 0) - (plan.projectedSec.get(a.id) ?? 0))
              .map((p) => {
                const end = plan.projectedSec.get(p.id) ?? 0;
                const target = targets.get(p.id)?.targetSec ?? 0;
                return (
                  <div key={p.id} className="flex justify-between gap-2">
                    <span className="truncate">{p.name}</span>
                    <span className="font-mono tabular-nums">
                      {fmt(end)} <span className="text-muted-foreground">/ {fmt(target)}</span>
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={plan.shifts.length === 0 || saving} onClick={() => onApply(plan)}>Use this plan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
