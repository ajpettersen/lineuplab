import { useMemo, useRef, useState } from "react";
import { PlanList, type PlanListMessage } from "@/components/basketball/plan-list";
import { formatClock, periodName, periodsOf, type RotationInput } from "@/lib/basketball-rotation";
import { editShift, lockPeriod, lockShift, notesAdded, periodLocked, planMinutes, planRows, rebalanceLineup, shiftNotes, withPlan, type PlanPatch } from "@/lib/basketball-locks";
import type { RebalanceRules } from "@/lib/basketball-rebalance";

const clock = (sec: number) => formatClock(sec / 60);

/**
 * The plan list joined to the lock helpers (lib/basketball-locks.ts). This
 * is the only place that knows their names. It works on the rotation input
 * in memory and hands every change up as the input after it plus the patch
 * to save; it saves nothing itself.
 */
export function PlanSection({ input, rules, nameOf, onChange, busy, readOnly }: {
  input: RotationInput;
  rules: RebalanceRules;
  nameOf: (id: string) => string;
  onChange: (next: RotationInput, patch: PlanPatch) => void;
  busy?: boolean;
  readOnly?: boolean;
}) {
  // What each player was planned for before the coach's own changes: the up and down marks compare against it.
  const base = useRef<Map<string, number> | null>(null);
  if (!base.current) base.current = new Map(planMinutes(input).map((m) => [m.playerId, m.sec]));
  const [alerts, setAlerts] = useState<Record<number, string[]>>({});
  const [message, setMessage] = useState<PlanListMessage | null>(null);

  const view = useMemo(() => {
    const rows = planRows(input);
    const notes = shiftNotes(input, rules, nameOf);
    const periods = periodsOf(input.settings);
    const locks = rows.filter((r) => r.locked).map((r) => r.shift);
    return {
      rows: rows.map((r) => ({
        shift: r.shift,
        period: r.period,
        clock: clock(r.startClockSec),
        flex: r.flex,
        five: r.five.map((x) => ({ spot: x.spot, id: x.playerId })),
        sitting: r.sitting,
        locked: r.locked,
        yours: r.yours,
        handMoved: r.handMoved,
        alerts: alerts[r.shift] ?? [],
        notes: notes.filter((n) => n.shift === r.shift && !(alerts[r.shift] ?? []).includes(n.text)).map((n) => n.text),
      })),
      periods: [...new Set(rows.map((r) => r.period))].map((period) => ({ period, name: periodName(period, periods), locked: periodLocked(input.settings, locks, period) })),
      minutes: planMinutes(input).map((m) => {
        const was = base.current!.get(m.playerId);
        return { id: m.playerId, time: clock(m.sec), change: was === undefined || Math.abs(m.sec - was) < 1 ? null : m.sec > was ? ("up" as const) : ("down" as const) };
      }),
      planNotes: notes.filter((n) => n.shift === null).map((n) => n.text),
    };
  }, [input, rules, nameOf, alerts]);

  const unlockedLine = (patch: PlanPatch): PlanListMessage => ({
    tone: "quiet",
    lines: [
      // The last lock came off a plan Rebalance had changed: it stays as shown.
      patch.lockedShifts.length === 0 && patch.customShifts !== null && patch.handMoves.length === 0
        ? "Nothing is locked now. This plan stays until you change the lineup."
        : "Unlocked. Rebalance may now change it.",
    ],
  });

  return (
    <PlanList
      {...view}
      nameOf={nameOf}
      message={message}
      busy={busy}
      readOnly={readOnly}
      onLockShift={(shift, locked) => {
        const patch = lockShift({ input, shift, locked });
        setMessage(locked ? null : unlockedLine(patch));
        onChange(withPlan(input, patch), patch);
      }}
      onLockPeriod={(period, locked) => {
        const patch = lockPeriod({ input, period, locked });
        setMessage(locked ? null : unlockedLine(patch));
        onChange(withPlan(input, patch), patch);
      }}
      onTrade={(shift, a, b) => {
        const patch = editShift({ input, shift, a, b });
        if (!patch) return;
        const next = withPlan(input, patch);
        // Only what this change broke: a generated plan already carries some notes.
        const added = notesAdded(input, next, rules, nameOf);
        setAlerts(Object.fromEntries([...new Set(added.map((n) => n.shift ?? shift))].map((s) => [s, added.filter((n) => (n.shift ?? shift) === s).map((n) => n.text)])));
        setMessage(null);
        onChange(next, patch);
      }}
      onRebalance={() => {
        const result = rebalanceLineup({ input, rules, nameOf });
        const { unlockedShifts, changedShifts, minSec, maxSec } = result.summary;
        const held = result.lockedShifts.filter((s) => s !== 0).length;
        const summary = `${changedShifts} of ${unlockedShifts} unlocked ${unlockedShifts === 1 ? "shift" : "shifts"} changed. Everyone plays ${clock(minSec)} to ${clock(maxSec)}. The starting five${held ? ` and your ${held} locked ${held === 1 ? "shift" : "shifts"}` : ""} didn't change.`;
        setMessage(result.warnings.length ? { tone: "warn", title: "Rebalanced, but it couldn't be made even.", lines: [summary, ...result.warnings] } : { tone: "ok", title: "Rebalanced. ", lines: [summary] });
        setAlerts({});
        const next = withPlan(input, result);
        base.current = new Map(planMinutes(next).map((m) => [m.playerId, m.sec]));
        onChange(next, result);
      }}
    />
  );
}
