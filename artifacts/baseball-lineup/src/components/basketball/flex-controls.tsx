import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatClock } from "@/lib/basketball-rotation";
import { parseMinutes } from "@/lib/basketball-flex";
import { ClosingFiveSuggestion, useClosingFiveSuggestion } from "@/components/basketball/closing-five-suggestion";
import type { SuggestInput } from "@/lib/basketball-suggest";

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

function PlayerPicker({ players, ids, most, onToggle, wide = false }: { players: FlexPlayer[]; ids: string[]; most: number; onToggle: (id: string) => void; wide?: boolean }) {
  return (
    <div className={`grid grid-cols-2 gap-2 ${wide ? "pad:grid-cols-4" : ""}`}>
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
  suggestFrom,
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
  /** Coaches only: the five the +/- numbers point to. Using it only ticks them here. */
  suggestFrom?: { gameId: number } & Omit<SuggestInput, "games" | "availableIds" | "currentIds">;
}) {
  const here = new Set(players.map((p) => p.id));
  const [ids, setIds] = useState<string[]>(() => initial.filter((id) => here.has(id)).slice(0, 5));
  const most = Math.min(5, players.length);
  const { gameId: suggestGameId, ...suggestInput } = suggestFrom ?? { gameId: 0 };
  const card = useClosingFiveSuggestion(suggestGameId, suggestFrom ? { ...suggestInput, availableIds: players.map((p) => p.id), currentIds: initial } : null, players);
  // Wider with more picker columns on iPad while the card shows (or loads), so the dialog still fits.
  const wide = card.state !== "off";
  const toggle = (id: string) => setIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : v.length < most ? [...v, id] : v));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={`max-h-[92dvh] max-w-lg overflow-y-auto ${wide ? "pad:max-w-3xl" : ""}`}>
        <DialogHeader>
          <DialogTitle>Closing five</DialogTitle>
          <DialogDescription>
            Who finishes the game. The court display tells you who goes in for whom when the flex starts. You can change it any time before then.
          </DialogDescription>
        </DialogHeader>
        {length}
        {card.state !== "off" && (
          <ClosingFiveSuggestion
            suggestion={card.suggestion}
            nameOf={card.nameOf}
            pickedIds={ids}
            onUse={(five) => setIds(five.filter((id) => here.has(id)).slice(0, most))}
            onDismiss={card.dismiss}
          />
        )}
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">{ids.length} of {most} picked</span>
          <span className="flex gap-3">
            {suggested.length > 0 && <button type="button" className="text-primary underline" onClick={() => setIds(suggested.filter((id) => here.has(id)).slice(0, most))}>Most owed time</button>}
            {ids.length > 0 && <button type="button" className="text-primary underline" onClick={() => setIds([])}>Clear</button>}
          </span>
        </div>
        <PlayerPicker players={players} ids={ids} most={most} onToggle={toggle} wide={wide} />
        <p className="text-xs text-muted-foreground">
          The number is {detailLabel}.{ids.length > 0 && ids.length < most ? ` Any open spot is filled by whoever is already on.` : ""}
        </p>
        <DialogFooter className="sticky -bottom-4 z-10 -mx-4 -mb-4 gap-2 border-t border-border bg-background px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {onPutIn && <Button variant="secondary" disabled={ids.length === 0} onClick={() => onPutIn(ids)}>Put them in now</Button>}
          <Button disabled={saving} onClick={() => onSave(ids)}>{ids.length === 0 ? "Save with nobody picked" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
