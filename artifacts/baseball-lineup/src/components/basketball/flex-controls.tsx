import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatClock } from "@/lib/basketball-rotation";
import { parseMinutes } from "@/lib/basketball-flex";

/** null = no flex, "shift" = the whole last shift, a number = that many minutes. */
export type FlexChoice = null | "shift" | number;

/** The end of the game left to the coach: off, the last shift, or any length. */
export function FlexLengthField({
  value,
  onChange,
  maxMinutes,
  disabled = false,
  allowShift = true,
}: {
  value: FlexChoice;
  onChange: (value: FlexChoice) => void;
  /** Must be shorter than a period. */
  maxMinutes: number;
  disabled?: boolean;
  allowShift?: boolean;
}) {
  const minutes = typeof value === "number" ? value : null;
  const [text, setText] = useState(minutes === null ? "1:30" : formatClock(minutes));
  useEffect(() => {
    if (minutes !== null) setText(formatClock(minutes));
  }, [minutes]);
  const parsed = parseMinutes(text);
  const valid = parsed !== null && parsed >= 0.25 && parsed < maxMinutes;
  const commit = () => {
    if (valid) {
      setText(formatClock(parsed));
      if (parsed !== minutes) onChange(parsed);
    } else setText(formatClock(minutes ?? 1.5));
  };
  const options: { label: string; on: boolean; pick: () => void }[] = [
    { label: "Off", on: value === null, pick: () => onChange(null) },
    ...(allowShift ? [{ label: "Last shift", on: value === "shift", pick: () => onChange("shift") }] : []),
    { label: "Set time", on: minutes !== null, pick: () => onChange(valid ? parsed : 1.5) },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex overflow-hidden rounded-md border-2" role="radiogroup" aria-label="Flex at the end">
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={o.on}
            disabled={disabled}
            onClick={() => !o.on && o.pick()}
            className={`h-9 px-3 text-sm font-semibold disabled:opacity-60 ${o.on ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {minutes !== null && (
        <label className="flex items-center gap-1.5 text-sm">
          <Input
            value={text}
            disabled={disabled}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              commit();
            }}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Flex length, minutes and seconds"
            aria-invalid={!valid}
            className="h-9 w-20 text-center font-semibold tabular-nums"
          />
          min
        </label>
      )}
    </div>
  );
}

export interface FlexPlayer {
  id: string;
  name: string;
  /** e.g. "18:30" played or planned. */
  detail?: string;
  onCourt?: boolean;
}

function PlayerPicker({ players, ids, most, onToggle }: { players: FlexPlayer[]; ids: string[]; most: number; onToggle: (id: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {players.map((p) => {
        const on = ids.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={!on && ids.length >= most}
            onClick={() => onToggle(p.id)}
            className={`flex min-h-12 items-center gap-2 rounded-md border-2 px-3 text-left disabled:opacity-45 ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
          >
            <Check className={`h-4 w-4 shrink-0 ${on ? "" : "invisible"}`} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{p.name}</span>
              {p.onCourt && <span className="block text-[11px] opacity-80">on court</span>}
            </span>
            {p.detail && <span className="font-mono text-xs tabular-nums opacity-80">{p.detail}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A manual sub: choose who should be on court, any number of changes at
 * once, and put them in now or at the next sub time instead of the plan's.
 */
export function ManualSubDialog({
  players,
  onCourt,
  planned,
  pairsFor,
  nameOf,
  nextAt,
  due,
  onNow,
  onNext,
  onBackToPlan,
  onClose,
}: {
  players: FlexPlayer[];
  /** Who's on now. */
  onCourt: string[];
  /** The five already set for the next sub, if any. */
  planned: string[] | null;
  pairsFor: (ids: string[]) => { in: string; out: string }[];
  nameOf: (id: string) => string;
  /** Clock time of the next planned sub ("10:00"), or null when none is left to change. */
  nextAt: string | null;
  /** A planned sub is waiting: this is that sub. */
  due: boolean;
  onNow: (ids: string[]) => void;
  onNext: (ids: string[]) => void;
  onBackToPlan: () => void;
  onClose: () => void;
}) {
  const here = new Set(players.map((p) => p.id));
  const [ids, setIds] = useState<string[]>(() => (planned ?? onCourt).filter((id) => here.has(id)));
  const most = Math.min(5, players.length);
  const full = ids.length === most;
  const pairs = full ? pairsFor(ids) : [];
  const fresh = players.filter((p) => !p.onCourt).map((p) => p.id).slice(0, most);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Manual sub</DialogTitle>
          <DialogDescription>Tap off whoever comes out, then tap on whoever goes in.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">{full ? `${most} on` : `Pick ${most - ids.length} more`}</span>
          <span className="flex gap-3">
            {fresh.length === most && <button type="button" className="text-primary underline" onClick={() => setIds(fresh)}>All five from the bench</button>}
            <button type="button" className="text-primary underline" onClick={() => setIds(onCourt.filter((id) => here.has(id)))}>Start over</button>
          </span>
        </div>
        <PlayerPicker players={players} ids={ids} most={most} onToggle={(id) => setIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : v.length < most ? [...v, id] : v))} />
        <div className="min-h-12 rounded-md bg-muted/60 px-3 py-2 text-sm" aria-live="polite">
          {!full ? (
            <span className="text-muted-foreground">The number is minutes played so far.</span>
          ) : pairs.length === 0 ? (
            <span className="text-muted-foreground">These five are already on.</span>
          ) : (
            pairs.map((p) => (
              <div key={p.in}><span className="font-bold">{nameOf(p.in)}</span> in for <span className="font-bold">{nameOf(p.out)}</span></div>
            ))
          )}
        </div>
        <div className="grid gap-2">
          <Button className="h-12 text-base" disabled={!full || pairs.length === 0} onClick={() => onNow(ids)}>Put them in now</Button>
          {nextAt && !due && (
            <Button variant="outline" className="h-12 text-base" disabled={!full} onClick={() => onNext(ids)}>
              {full && pairs.length === 0 ? `Keep these five on at ${nextAt}` : `At the next sub (${nextAt})`}
            </Button>
          )}
          {planned && <Button variant="ghost" onClick={onBackToPlan}>Go back to the planned sub</Button>}
        </div>
        <p className="text-center text-xs text-muted-foreground">
          {due ? "This replaces the sub that's waiting." : nextAt ? `If you put them in now, the planned sub at ${nextAt} still comes up.` : "The rest of the plan carries on."}
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Pick the five who finish the game, ahead of the last sub. */
export function FlexFiveDialog({
  players,
  initial,
  suggested,
  detailLabel,
  onSave,
  onClose,
  saving = false,
  length,
  onPutIn,
}: {
  players: FlexPlayer[];
  initial: string[];
  suggested: string[];
  /** What the number next to each name is, e.g. "minutes played so far". */
  detailLabel: string;
  onSave: (ids: string[]) => void;
  onClose: () => void;
  saving?: boolean;
  /** Court display: change the length too, while it still can be. */
  length?: React.ReactNode;
  /** Court display, last period: make the change right away. */
  onPutIn?: (ids: string[]) => void;
}) {
  const here = new Set(players.map((p) => p.id));
  const [ids, setIds] = useState<string[]>(() => initial.filter((id) => here.has(id)).slice(0, 5));
  const most = Math.min(5, players.length);
  const toggle = (id: string) => setIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : v.length < most ? [...v, id] : v));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Closing five</DialogTitle>
          <DialogDescription>
            Who finishes the game. The court display tells you who goes in for whom when the flex starts. You can change it any time before then.
          </DialogDescription>
        </DialogHeader>
        {length}
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">{ids.length} of {most} picked</span>
          <span className="flex gap-3">
            {suggested.length > 0 && <button type="button" className="text-primary underline" onClick={() => setIds(suggested.filter((id) => here.has(id)).slice(0, most))}>Most owed time</button>}
            {ids.length > 0 && <button type="button" className="text-primary underline" onClick={() => setIds([])}>Clear</button>}
          </span>
        </div>
        <PlayerPicker players={players} ids={ids} most={most} onToggle={toggle} />
        <p className="text-xs text-muted-foreground">
          The number is {detailLabel}.{ids.length > 0 && ids.length < most ? ` Any open spot is filled by whoever is already on.` : ""}
        </p>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {onPutIn && <Button variant="secondary" disabled={ids.length === 0} onClick={() => onPutIn(ids)}>Put them in now</Button>}
          <Button disabled={saving} onClick={() => onSave(ids)}>{ids.length === 0 ? "Save with nobody picked" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
