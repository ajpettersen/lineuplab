import { useMemo, useRef, useState } from "react";
import { PlanList, type PlanListMessage } from "@/components/basketball/plan-list";
import { formatClock, periodName, periodsOf } from "@/lib/basketball-rotation";
import { applyRebalance, editAhead, livePlanRows, lockAhead, lockPeriodAhead, planRebalance, projectMinutes, rebalanceSummary, type LiveState } from "@/lib/basketball-live";
import type { RebalanceRules } from "@/lib/basketball-rebalance";

const clock = (sec: number) => formatClock(sec / 60);

/**
 * The plan with locks during a game (court display → Subs). The same list
 * as before the game, joined to the live helpers in lib/basketball-live.ts:
 * this is the only place that knows their names. Every change goes up as a
 * function of the game's state plus the words for the activity line, the
 * form the court display's own save takes; nothing is saved here.
 */
export function LivePlanSection({ state, rules, targets, nameOf, onChange, busy, readOnly }: {
  state: LiveState;
  rules: RebalanceRules;
  targets?: Map<string, { targetSec: number }>;
  nameOf: (id: string) => string;
  onChange: (change: (s: LiveState, now: number) => LiveState, describe: string) => void;
  busy?: boolean;
  readOnly?: boolean;
}) {
  const minutesNow = (s: LiveState) => projectMinutes(s).sec;
  const base = useRef<Record<string, number> | null>(null);
  if (!base.current) base.current = minutesNow(state);
  const [message, setMessage] = useState<PlanListMessage | null>(null);

  const view = useMemo(() => {
    const rows = livePlanRows(state);
    const periods = periodsOf(state.settings);
    const coming = rows.filter((r) => r.when === "coming" && !r.flex);
    const sec = minutesNow(state);
    return {
      rows: rows.map((r) => ({
        shift: r.shift,
        period: r.period,
        clock: clock(r.startClockSec),
        flex: r.flex,
        kind: r.when,
        // Spots come from the engine's rows, never from the order of a list.
        five: r.five.map((x) => ({ spot: x.spot, id: x.playerId })),
        sitting: r.sitting,
        locked: r.locked,
        yours: r.yours,
        handMoved: r.handMoved,
        // Only where the coach asked for a five that can't be played as written: an unlocked shift is the app's to re-plan, with nothing to say.
        alerts: r.locked || r.yours ? r.filled.map((f) => `This shift is locked, but ${nameOf(f.outId)} can't play: ${nameOf(f.inId)} takes that place.`) : [],
        notes: [],
      })),
      periods: [...new Set(rows.map((r) => r.period))].map((period) => {
        const mine = coming.filter((r) => r.period === period);
        const locked = mine.length > 0 && mine.every((r) => r.locked);
        const name = periodName(period, periods);
        const said = /^Q\d/.test(name) ? name : name.toLowerCase();
        // Part of this period is already played: say "the rest of".
        const partPlayed = rows.some((r) => r.period === period && r.when !== "coming" && !r.flex);
        return { period, name, locked, action: mine.length === 0 ? null : `${locked ? "Unlock" : "Lock"} ${partPlayed ? "the rest of " : ""}${said}` };
      }),
      minutes: state.players
        .filter((p) => !state.outIds.includes(p.id))
        .map((p) => {
          const now = sec[p.id] ?? 0;
          const was = base.current![p.id];
          return { id: p.id, time: clock(now), change: was === undefined || Math.abs(now - was) < 1 ? null : now > was ? ("up" as const) : ("down" as const) };
        }),
      countLine: `${coming.length} ${coming.length === 1 ? "shift" : "shifts"} to come · ${coming.filter((r) => r.locked).length} locked`,
    };
  }, [state, nameOf]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PlanList
      {...view}
      nameOf={nameOf}
      message={message}
      busy={busy}
      readOnly={readOnly}
      minutesTitle="Minutes by the end"
      minutesChanged=" · changed since you opened this"
      help="Tap a lock to hold a coming shift. Tap a coming shift to change who plays it; it locks itself. The five on the floor is fixed here. Rebalance reshuffles only the unlocked shifts still to come."
      onLockShift={(shift, locked) => {
        setMessage(locked ? null : { tone: "quiet", lines: ["Unlocked. Rebalance may now change it."] });
        onChange((s, now) => lockAhead(s, now, shift, locked), locked ? "locked a shift" : "unlocked a shift");
      }}
      onLockPeriod={(period, locked) => {
        setMessage(locked ? null : { tone: "quiet", lines: ["Unlocked. Rebalance may now change those shifts."] });
        onChange((s, now) => lockPeriodAhead(s, now, period, locked), locked ? "locked the rest of a period" : "unlocked the rest of a period");
      }}
      onTrade={(shift, a, b) => {
        setMessage(null);
        onChange((s, now) => editAhead(s, now, shift, a, b), "changed a planned shift");
      }}
      onRebalance={() => {
        const plan = planRebalance(state, targets ?? new Map(), rules, nameOf);
        const { unlockedShifts, changedShifts, minSec, maxSec } = rebalanceSummary(state, plan);
        const held = view.rows.filter((r) => r.kind === "coming" && r.locked).length;
        const summary = `${changedShifts} of ${unlockedShifts} unlocked ${unlockedShifts === 1 ? "shift" : "shifts"} changed. Everyone ends at ${clock(minSec)} to ${clock(maxSec)}. The five on the floor${held ? ` and your ${held} locked ${held === 1 ? "shift" : "shifts"}` : ""} didn't change.`;
        setMessage(plan.warnings.length ? { tone: "warn", title: "Rebalanced, but it couldn't be made even.", lines: [summary, ...plan.warnings] } : { tone: "ok", title: "Rebalanced. ", lines: [summary] });
        base.current = minutesNow(applyRebalance(state, Date.now(), plan));
        onChange((s, now) => applyRebalance(s, now, plan), "rebalanced the rest of the game");
      }}
    />
  );
}
