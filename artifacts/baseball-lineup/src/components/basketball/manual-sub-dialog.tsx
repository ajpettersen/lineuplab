import { useState } from "react";
import { createPortal } from "react-dom";
import { useTileTap } from "@/components/basketball/use-tile-tap";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { underFinger } from "@/components/basketball/drag-copy";
import { DRAG_COPY_BOX } from "@/lib/drag-under-finger";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { boardFrom, boardPairs, dropOnBoard, type SubPair } from "@/lib/basketball-sub-board";

function Tile({
  id,
  name,
  time,
  note,
  tone,
  picked,
  onTap,
  touch,
}: {
  id: string;
  name: string;
  time: string;
  note: string | null;
  tone: "plain" | "in" | "out";
  picked: boolean;
  onTap: () => void;
  touch: (start?: Function) => object;
}) {
  const drag = useDraggable({ id });
  const drop = useDroppable({ id });
  const over = drop.isOver && !drag.isDragging;
  return (
    <button
      type="button"
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      {...drag.listeners}
      {...touch(drag.listeners?.onTouchStart)}
      onClick={onTap}
      aria-pressed={picked}
      className={`flex min-h-14 w-full cursor-grab touch-none select-none items-center gap-1.5 rounded-md border-2 px-2.5 py-1 text-left [-webkit-touch-callout:none] ${drag.isDragging ? "opacity-30" : ""} ${
        over || picked ? "border-primary ring-2 ring-primary" : tone === "in" ? "border-primary" : "border-border"
      } ${tone === "in" ? "bg-primary text-primary-foreground" : tone === "out" ? "border-dashed bg-muted/60" : "bg-background"}`}
    >
      {tone === "in" && <ArrowUp className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {tone === "out" && <ArrowDown className="h-4 w-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold leading-tight">{name}</span>
        {note && <span className="block truncate text-xs leading-tight opacity-90">{note}</span>}
      </span>
      <span className="shrink-0 font-mono text-xs tabular-nums opacity-80">{time}</span>
    </button>
  );
}

/**
 * A manual sub: drag a bench player onto whoever they go in for (or tap one,
 * then the other), as many as you like, then make the change now or at the
 * next sub time instead of the plan's.
 */
export function ManualSubDialog({
  onCourt: onCourtNow,
  bench: benchSorted,
  nameOf,
  timeOf,
  saved,
  planPairs,
  pairsFor,
  nextAt,
  due,
  onNow,
  onNext,
  onBackToPlan,
  onClose,
}: {
  /** Who's on now, in spot order. */
  onCourt: string[];
  bench: string[];
  nameOf: (id: string) => string;
  /** Minutes played so far. */
  timeOf: (id: string) => string;
  /** The change already set for the next sub, if any. */
  saved: SubPair[] | null;
  /** What the plan has for the next sub. */
  planPairs: SubPair[];
  pairsFor: (ids: string[]) => SubPair[];
  /** Clock time of the next planned sub ("10:00"), or null when none is left to change. */
  nextAt: string | null;
  /** A planned sub is waiting: this is that sub. */
  due: boolean;
  onNow: (ids: string[], pairs: SubPair[]) => void;
  onNext: (ids: string[], pairs: SubPair[]) => void;
  onBackToPlan: () => void;
  onClose: () => void;
}) {
  // Sorted once: the order must not shift under a finger while the clock runs.
  const [bench] = useState(benchSorted);
  const [onCourt] = useState(onCourtNow);
  const [board, setBoard] = useState(() => boardFrom(onCourt, saved ?? []));
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Same feel as the court: touch needs a brief hold.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );
  const pairs = boardPairs(onCourt, board);
  const goingIn = new Set(pairs.map((p) => p.in));
  // Each list keeps its order: whoever comes out takes the bench place of whoever goes in.
  const benchNow = bench.map((id) => pairs.find((p) => p.in === id)?.out ?? id);
  const trade = (a: string, b: string) => {
    setBoard((v) => dropOnBoard(onCourt, v, a, b));
    setPicked(null);
  };
  const tap = (id: string) => (picked === null ? setPicked(id) : picked === id ? setPicked(null) : trade(picked, id));
  // One press is one tap, however long the finger stays down.
  const taps = useTileTap(tap);
  const load = (next: SubPair[]) => {
    setBoard(boardFrom(onCourt, next));
    setPicked(null);
  };
  const tile = (id: string, note: string | null, tone: "plain" | "in" | "out") => (
    <Tile key={id} id={id} name={nameOf(id)} time={timeOf(id)} note={note} tone={tone} picked={picked === id} onTap={() => taps.click(id)} touch={(start) => taps.touch(id, start)} />
  );
  const link = "text-primary underline underline-offset-2 py-1";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[96dvh] max-w-lg gap-3 overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Manual sub</DialogTitle>
          <DialogDescription>Drag a bench player onto whoever they go in for. Or tap one, then the other.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-x-4 text-sm">
          {planPairs.length > 0 && <button type="button" className={link} onClick={() => load(planPairs)}>Start from the plan</button>}
          {bench.length >= onCourt.length && <button type="button" className={link} onClick={() => load(pairsFor(bench.slice(0, onCourt.length)))}>All five</button>}
          {pairs.length > 0 && <button type="button" className={link} onClick={() => load([])}>Clear</button>}
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          // A drag never scrolls the window by itself: near an edge it used to, the row under the finger moved away, and
          // the drop did nothing or landed on the wrong player.
          autoScroll={false}
          onDragStart={(e) => {
            setDragging(String(e.active.id));
            taps.dragStart();
          }}
          onDragMove={({ delta }) => taps.dragMove(delta)}
          onDragCancel={() => setDragging(null)}
          onDragEnd={({ active, over, delta }) => {
            setDragging(null);
            if (taps.dragEndWasTap(String(active.id), delta)) return;
            setPicked(null);
            if (over && over.id !== active.id) trade(String(active.id), String(over.id));
          }}
        >
          <div className="grid grid-cols-2 items-start gap-3">
            <section aria-label="On court" className="grid gap-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">On court</h3>
              {board.map((id, k) => tile(id, goingIn.has(id) ? `for ${nameOf(onCourt[k])}` : null, goingIn.has(id) ? "in" : "plain"))}
            </section>
            <section aria-label="Bench" className="grid gap-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Bench</h3>
              {benchNow.map((id) => tile(id, onCourt.includes(id) ? "coming out" : null, onCourt.includes(id) ? "out" : "plain"))}
            </section>
          </div>
          {/* Outside the dialog box: its centering would throw the name off the finger. The name rides under the finger, wherever the row was grabbed. */}
          {createPortal(
            <DragOverlay dropAnimation={null} zIndex={100} modifiers={[underFinger]}>
              {dragging && <div className={DRAG_COPY_BOX}><span className="inline-block rounded-full border-2 border-primary bg-background px-4 py-2 text-lg font-bold shadow-lg">{nameOf(dragging)}</span></div>}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>
        <div className="grid gap-2">
          <Button className="h-12 text-base" disabled={pairs.length === 0} onClick={() => onNow(board, pairs)}>
            {pairs.length === 1 ? `Put ${nameOf(pairs[0].in)} in now` : "Put them in now"}
          </Button>
          {nextAt && !due && (
            <Button variant="outline" className="h-12 text-base" onClick={() => onNext(board, pairs)}>
              {pairs.length === 0 ? `Keep these five on at ${nextAt}` : `At the next sub (${nextAt})`}
            </Button>
          )}
          {saved && <Button variant="ghost" onClick={onBackToPlan}>Go back to the planned sub</Button>}
        </div>
        <p className="text-center text-xs text-muted-foreground">
          {due ? "This replaces the sub that's waiting." : nextAt ? `If you put them in now, the planned sub at ${nextAt} still comes up.` : "The rest of the plan carries on."}
        </p>
      </DialogContent>
    </Dialog>
  );
}
