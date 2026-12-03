import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const KEY = "lineuplab:overtime-minutes";
const CHOICES = [1, 2, 3, 4, 5];

/** How long the overtime is (it remembers the last one used). */
export function OvertimeDialog({ onAdd, onClose }: { onAdd: (minutes: number) => void; onClose: () => void }) {
  const [minutes, setMinutes] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(KEY));
      return CHOICES.includes(saved) ? saved : 3;
    } catch {
      return 3;
    }
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Overtime</DialogTitle>
          <DialogDescription>How many minutes? The clock waits until you start it. There are no planned subs: you choose who plays.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Overtime minutes">
          {CHOICES.map((n) => (
            <button key={n} type="button" role="radio" aria-checked={minutes === n} onClick={() => setMinutes(n)} className={`min-h-12 rounded-md border-2 text-xl font-bold ${minutes === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
              {n}
            </button>
          ))}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              try { localStorage.setItem(KEY, String(minutes)); } catch { /* storage unavailable */ }
              onAdd(minutes);
            }}
          >
            Add {minutes} minute{minutes === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Fewer than five are on court: pick who comes in, nobody comes off. */
export function AddPlayerDialog({ onCourt, bench, nameOf, timeOf, onPick, onClose }: { onCourt: number; bench: string[]; nameOf: (id: string) => string; timeOf: (id: string) => string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Who comes in?</DialogTitle>
          <DialogDescription>You have {onCourt} on court. Nobody comes off.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {bench.map((id) => (
            <button key={id} type="button" onClick={() => onPick(id)} className="flex min-h-14 items-center justify-between gap-2 rounded-md border-2 px-3 text-left hover:border-primary">
              <span className="truncate text-lg font-bold">{nameOf(id)}</span>
              <span className="font-mono text-sm tabular-nums text-muted-foreground">{timeOf(id)}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
