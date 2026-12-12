import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Lock, LockOpen, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LineupColumns, type ColumnLabels } from "@/components/basketball/lineup-columns";
import type { CourtSpot } from "@/lib/basketball-rotation";

/** One shift of the plan, ready to draw. */
export interface PlanListRow {
  shift: number;
  period: number;
  /** "12:30" */
  clock: string;
  flex: boolean;
  five: { spot: CourtSpot; id: string }[];
  /** Longest-sitting first. */
  sitting: string[];
  locked: boolean;
  yours: boolean;
  handMoved: string[];
  /** Rules this shift breaks because of the coach's last change (amber). */
  alerts: string[];
  /** Rules it broke before (quiet). */
  notes: string[];
  /**
   * Before a game the first shift is the starting five ("start"), held and
   * changed elsewhere. During a game: "played" is over, "now" is on the floor
   * (fixed), "coming" can be locked and changed. Left out = "start" for the
   * first shift, "coming" for the rest.
   */
  kind?: "start" | "played" | "now" | "coming";
}

export interface PlanListPeriod {
  period: number;
  /** "1st half" */
  name: string;
  /** Every shift of it that can be locked is. */
  locked: boolean;
  /** The lock button's words, when not "Lock 1st half" (say, "Lock the rest of 1st half"). Null = no button: nothing in it is left to lock. */
  action?: string | null;
}

export interface PlanListMinutes {
  id: string;
  /** "22:30" */
  time: string;
  /** Against the plan before the coach's changes: more, less, or the same. */
  change: "up" | "down" | null;
}

export interface PlanListMessage {
  tone: "ok" | "warn" | "quiet";
  title?: string;
  lines: string[];
}

const SHIFT_LABELS: ColumnLabels = { floor: "On the floor", bench: "Sitting", floorWord: "playing", benchWord: "sitting this shift", empty: "Nobody sits this shift." };

/** "1st half" inside a sentence, but "Q1" stays as it is. */
const lower = (name: string) => (/^Q\d/.test(name) ? name : name.toLowerCase());

/** Phones start with the plan folded: it's a long list. */
function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

/**
 * The plan for the game, shift by shift: a lock on each shift, a lock for a
 * whole half or quarter, a shift that opens to move players by hand, each
 * player's planned minutes, and Rebalance. It only draws what it's given and
 * says what the coach did; the page decides what that means (see
 * plan-section.tsx).
 */
export function PlanList({ rows, periods, minutes, nameOf, message, planNotes = [], countLine, help, minutesTitle = "Planned minutes", minutesChanged: changedNote = " · changed by your move", onLockShift, onLockPeriod, onTrade, onRebalance, busy = false, readOnly = false }: {
  rows: PlanListRow[];
  periods: PlanListPeriod[];
  minutes: PlanListMinutes[];
  nameOf: (id: string) => string;
  message: PlanListMessage | null;
  /** About the whole plan, not one shift. */
  planNotes?: string[];
  /** In place of "15 shifts · 2 locked". */
  countLine?: string;
  /** The line under the plan when there's no message. */
  help?: string;
  minutesTitle?: string;
  /** Added to the title when a mark shows. */
  minutesChanged?: string;
  onLockShift: (shift: number, locked: boolean) => void;
  onLockPeriod: (period: number, locked: boolean) => void;
  onTrade: (shift: number, a: string, b: string) => void;
  onRebalance: () => void;
  busy?: boolean;
  readOnly?: boolean;
}) {
  const phone = useIsPhone();
  const [shown, setShown] = useState<boolean | null>(null);
  const unfolded = shown ?? !phone;
  const [open, setOpen] = useState<number | null>(null);
  const planned = rows.filter((r) => !r.flex);
  const lockedCount = planned.filter((r) => r.shift !== 0 && (r.locked || r.yours)).length;
  const minutesChanged = minutes.some((m) => m.change);

  return (
    <section aria-label="The plan">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="eyebrow text-base">The plan</h3>
        <span className="text-xs text-muted-foreground" data-testid="plan-count">
          {countLine ?? `${planned.length} shifts · ${lockedCount ? `${lockedCount} locked` : "tap a lock to hold a shift"}`}
        </span>
        {!readOnly && (
          <Button type="button" className="ml-auto min-h-11 gap-2 max-sm:w-full" onClick={onRebalance} disabled={busy}>
            <RefreshCw className="h-4 w-4" /> Rebalance
          </Button>
        )}
      </div>

      <div className="mb-1 text-xs font-bold">{minutesTitle}{minutesChanged ? changedNote : ""}</div>
      <ul className="mb-3 grid grid-cols-3 gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]" aria-label="Planned minutes">
        {minutes.map((m) => (
          <li
            key={m.id}
            className={`flex items-center justify-between gap-1 rounded-md border px-1.5 py-1 text-xs sm:px-2 sm:text-[13px] ${m.change === "up" ? "border-emerald-400 bg-emerald-50" : m.change === "down" ? "border-amber-400 bg-amber-50" : "border-border"}`}
          >
            <span className="min-w-0 truncate">{nameOf(m.id)}</span>
            <span className="shrink-0 font-mono tabular-nums">
              {m.time}
              {m.change && <span aria-label={m.change === "up" ? "more than before" : "less than before"}> {m.change === "up" ? "▲" : "▼"}</span>}
            </span>
          </li>
        ))}
      </ul>
      {planNotes.length > 0 && (
        <ul className="mb-3 list-disc pl-5 text-xs text-muted-foreground">
          {planNotes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      {!unfolded ? (
        <button type="button" onClick={() => setShown(true)} className="flex min-h-12 w-full items-center justify-between rounded-lg border-[1.5px] px-3 text-sm font-bold" aria-expanded={false}>
          Show the plan and locks <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : (
        <div className="overflow-hidden rounded-lg border-[1.5px]">
          {periods.map((per) => (
            <div key={per.period}>
              <div className="flex min-h-12 flex-wrap items-center gap-2 bg-muted px-2.5 py-1.5">
                <span className="eyebrow">{per.name}</span>
                {!readOnly && per.action !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={`ml-auto min-h-11 gap-1.5 ${per.locked ? "border-primary/50 bg-primary/10 text-primary" : ""}`}
                    onClick={() => onLockPeriod(per.period, !per.locked)}
                    disabled={busy}
                  >
                    {per.locked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
                    {per.action ?? `${per.locked ? "Unlock" : "Lock"} ${lower(per.name)}`}
                  </Button>
                )}
              </div>
              {rows.filter((r) => r.period === per.period).map((r) => {
                const kind = r.kind ?? (r.shift === 0 ? "start" : "coming");
                const start = kind !== "coming";
                const held = kind === "start" || kind === "now" || r.locked;
                const isOpen = open === r.shift;
                if (r.flex)
                  return (
                    <div key={r.shift} className="flex min-h-12 items-center gap-2 border-t px-1 pr-2">
                      <span className="w-11 shrink-0" />
                      <span className="w-12 shrink-0 font-mono text-[13px] tabular-nums">{r.clock}</span>
                      <span className="text-sm text-muted-foreground">Flex · coach's pick at the end</span>
                    </div>
                  );
                if (kind === "played")
                  return (
                    <div key={r.shift} className="flex min-h-12 items-center gap-2 border-t px-1 pr-2 text-muted-foreground" data-shift={r.shift} data-kind="played">
                      <span className="w-11 shrink-0" />
                      <span className="w-12 shrink-0 font-mono text-[13px] tabular-nums">{r.clock}</span>
                      <span className="text-sm">Played</span>
                    </div>
                  );
                const status = kind === "now" ? "ON THE FLOOR" : start ? "STARTERS" : r.yours ? "YOURS" : r.locked ? "LOCKED" : "";
                return (
                  <div key={r.shift} className={`border-t ${start ? "" : r.locked ? "bg-primary/[0.06]" : ""}`} data-shift={r.shift} data-kind={kind} data-locked={held} data-yours={r.yours}>
                    <div className="flex min-h-12 items-center gap-1 pl-0.5 pr-1">
                      <button
                        type="button"
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md ${start ? "text-amber-700" : r.locked ? "text-primary" : "text-muted-foreground/60"}`}
                        aria-pressed={held}
                        aria-label={kind === "now" ? `${r.clock}, on the floor now: can't be locked or changed here` : start ? `${r.clock}, the starting five: always held` : `${r.locked ? "Unlock" : "Lock"} the ${r.clock} shift`}
                        disabled={start || readOnly || busy}
                        onClick={() => onLockShift(r.shift, !r.locked)}
                      >
                        {held ? <Lock className="h-5 w-5" fill="currentColor" fillOpacity={0.18} /> : <LockOpen className="h-5 w-5" />}
                      </button>
                      <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1 text-left" aria-expanded={isOpen} aria-label={`${r.clock} shift: ${r.five.map((x) => nameOf(x.id)).join(", ")}. ${isOpen ? "Close" : "Open to change who plays"}`} onClick={() => setOpen(isOpen ? null : r.shift)}>
                        <span className="w-12 shrink-0 font-mono text-[13px] tabular-nums">{r.clock}</span>
                        <span className="min-w-0 flex-1 text-[13px] font-semibold leading-snug sm:text-sm">
                          {r.five.map((x, i) => (
                            <span key={x.id}>
                              {i > 0 && <span className="text-muted-foreground"> · </span>}
                              <span className={r.handMoved.includes(x.id) ? "underline decoration-amber-500 decoration-2 underline-offset-2" : ""}>{nameOf(x.id)}</span>
                            </span>
                          ))}
                        </span>
                        {status && <span className={`shrink-0 text-[11px] font-extrabold tracking-wide ${start ? "text-amber-700" : "text-primary"}`}>{status}</span>}
                        {(r.alerts.length > 0 || r.notes.length > 0) && <AlertTriangle className={`h-4 w-4 shrink-0 ${r.alerts.length ? "text-amber-600" : "text-muted-foreground/60"}`} aria-label="This shift has a note" />}
                        {isOpen ? <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                      </button>
                    </div>
                    {r.alerts.length > 0 && (
                      <ul className="mx-2 mb-2 list-disc rounded-md border border-amber-300 bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900" role="status">
                        {r.alerts.map((a) => <li key={a}>{a}</li>)}
                      </ul>
                    )}
                    {isOpen && (
                      <div className="border-t border-primary/30 bg-primary/[0.03] px-2 pb-3 pt-2">
                        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
                          <span className="min-w-40 flex-1">
                            {kind === "now" ? (
                              <>This five is on the floor now. To change it, use Sub now or Manual sub on the Court tab.</>
                            ) : start ? (
                              <>This is the starting five. Change the starters in the two columns above.</>
                            ) : r.yours && r.locked ? (
                              <><b>You changed this shift</b>, so it is locked. Rebalance will work around it.</>
                            ) : r.yours ? (
                              <><b>You changed this shift.</b> It isn't locked, so Rebalance may change it.</>
                            ) : (
                              <><b>{r.clock}, {lower(per.name)}.</b> Tap a player, then another, to trade. Or hold and drag.</>
                            )}
                          </span>
                          {!start && !readOnly && r.yours && (
                            <Button type="button" variant="outline" size="sm" className="min-h-11 gap-1.5" onClick={() => onLockShift(r.shift, !r.locked)} disabled={busy}>
                              {r.locked ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />} {r.locked ? "Unlock" : "Lock"}
                            </Button>
                          )}
                          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setOpen(null)}>Done</Button>
                        </div>
                        <LineupColumns
                          labels={SHIFT_LABELS}
                          starters={([1, 2, 3, 4, 5] as CourtSpot[]).map((spot) => {
                            const x = r.five.find((f) => f.spot === spot);
                            return x ? { id: x.id, name: nameOf(x.id), yourMove: r.handMoved.includes(x.id) } : null;
                          })}
                          bench={r.sitting.map((id) => ({ id, name: nameOf(id) }))}
                          canTrade={(a, b) => a !== b}
                          onTrade={(a, b) => onTrade(r.shift, a, b)}
                          tradeHint={() => "Tap a player on the floor to trade spots, or a sitting player to trade places."}
                          locked={start || readOnly || busy}
                          benchNote="this shift"
                        />
                        {r.notes.length > 0 && (
                          <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
                            {r.notes.map((n) => <li key={n}>{n}</li>)}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {phone && (
            <button type="button" onClick={() => setShown(false)} className="flex min-h-11 w-full items-center justify-center gap-1 border-t text-sm text-muted-foreground" aria-expanded>
              Hide the plan <ChevronUp className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Under the plan and above the page's own buttons, so it's read before saving. */}
      <div aria-live="polite" className="mt-2" data-testid="plan-message">
        {message ? (
          <div className={`flex gap-2 rounded-lg border px-3 py-2 text-[13px] ${message.tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : message.tone === "ok" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-transparent px-0 text-muted-foreground"}`}>
            {message.tone === "warn" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : message.tone === "ok" ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            <div className="min-w-0">
              {message.title && <b>{message.title}</b>}
              {message.lines.length === 1 && !message.title ? message.lines[0] : message.lines.length > 0 && (
                <ul className={message.title ? "mt-0.5 list-disc pl-4" : "list-disc pl-4"}>{message.lines.map((l) => <li key={l}>{l}</li>)}</ul>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{help ?? "Tap a lock to hold a shift. Tap a shift to change who plays it; a shift you change locks itself. Rebalance reshuffles only the unlocked shifts and never the starting five."}</p>
        )}
      </div>
    </section>
  );
}
