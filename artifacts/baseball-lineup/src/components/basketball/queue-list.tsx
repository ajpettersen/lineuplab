import { useState, type ReactNode, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { underFinger } from "@/components/basketball/drag-copy";
import { DRAG_COPY_BOX } from "@/lib/drag-under-finger";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTileTap } from "@/components/basketball/use-tile-tap";
import { SpotSelect } from "@/components/basketball/spot-select";
import type { BasketballPlayer, CourtSpot } from "@/lib/basketball-rotation";

/** One player's tile: tap it to pick it, or hold and drag it. The drop target is the whole row. */
function Row({ id, name, starter, picked, dragging, canMove, onTap, touch, before, children, after }: { id: string; name: string; starter: boolean; picked: boolean; dragging: boolean; canMove: boolean; onTap: () => void; touch: (start?: Function) => object; before: ReactNode; children: ReactNode; after: ReactNode }) {
  const drag = useDraggable({ id, disabled: !canMove });
  const drop = useDroppable({ id, disabled: !canMove });
  const over = drop.isOver && !drag.isDragging;
  return (
    <li
      ref={drop.setNodeRef}
      className={`flex items-center gap-1 rounded-md border px-2 py-1 sm:gap-2 ${
        picked ? "border-primary bg-primary/10 ring-2 ring-primary" : over ? "border-primary bg-background ring-2 ring-primary" : starter ? "border-primary bg-primary/5" : "bg-background"
      } ${dragging ? "opacity-40" : ""}`}
    >
      {before}
      {canMove ? (
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...touch(drag.listeners?.onTouchStart)}
          onClick={onTap}
          aria-pressed={picked}
          aria-label={`${name}. Tap, then tap another player to trade places, or hold and drag.`}
          className="ml-1 flex min-h-10 min-w-0 flex-1 cursor-grab touch-manipulation select-none flex-wrap items-center gap-x-2 text-left [-webkit-touch-callout:none] sm:ml-0"
        >
          {children}
        </button>
      ) : (
        <span className="ml-1 flex min-w-0 flex-1 flex-wrap items-center gap-x-2 sm:ml-0">{children}</span>
      )}
      {after}
    </li>
  );
}

/**
 * One starting-order queue. Tap a player, then another, and they trade
 * places; hold and drag a player to move them; or use the arrows. Works the
 * same with a finger as with a mouse (the lineup board for baseball and the
 * two fives do it the same way).
 */
export function QueueList({ title, players, onReorder, spots, onSpot, disabled = false }: { title: string; players: BasketballPlayer[]; onReorder: (ids: number[]) => void; /** The starters' spots on the floor (they're marked as starting). */ spots?: Record<string, CourtSpot>; onSpot?: (id: string, spot: CourtSpot) => void; /** Show the order without the controls. */ disabled?: boolean }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Touch needs a brief hold, so the page still scrolls under a finger.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );
  const move = (from: number, to: number) => {
    if (to < 0 || to >= players.length) return;
    const ids = players.map((p) => Number(p.id));
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    onReorder(ids);
  };
  const trade = (a: string, b: string) => {
    const ids = players.map((p) => Number(p.id));
    const i = players.findIndex((p) => p.id === a);
    const j = players.findIndex((p) => p.id === b);
    if (i < 0 || j < 0) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onReorder(ids);
  };
  const tap = (id: string) => {
    if (picked === null) setPicked(id);
    else if (picked === id) setPicked(null);
    else {
      trade(picked, id);
      setPicked(null);
    }
  };
  // The picked player left this list (marked away, or moved to another group).
  const pickedPlayer = players.find((p) => p.id === picked) ?? null;
  const taps = useTileTap(tap);
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? "";

  return (
    <div>
      <div className="eyebrow mb-2 text-muted-foreground">{title}</div>
      {/* This line's room is always there, and the "now tap" line lies on top of it: picking a player must not move
          any tile by a pixel, or the next tap in the same place lands on another player. */}
      {!disabled && players.length > 0 && (
        <div className="relative mb-1.5 flex min-h-14 items-center rounded-md bg-muted px-2.5 py-1 text-xs leading-tight text-muted-foreground">
          <p className={pickedPlayer ? "invisible" : ""} aria-hidden={!!pickedPlayer}>Tap two players to trade places, or hold and drag.</p>
          <p className={`absolute inset-0 flex items-center overflow-hidden rounded-md bg-primary px-2.5 py-0.5 text-sm font-semibold leading-tight text-primary-foreground ${pickedPlayer ? "" : "invisible"}`} aria-live="polite">
            <span className="line-clamp-3 [overflow-wrap:anywhere]">{pickedPlayer ? `Now tap who ${pickedPlayer.name} trades places with.` : ""}</span>
          </p>
        </div>
      )}
      {players.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Nobody here.</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          // A drag never scrolls the page by itself: near an edge it used to, the row under the finger moved away, and
          // the drop did nothing or landed on the wrong player.
          autoScroll={false}
          onDragStart={(e) => {
            setDragging(String(e.active.id));
            taps.dragStart();
          }}
          onDragMove={({ delta }) => {
            taps.dragMove(delta);
          }}
          onDragCancel={() => setDragging(null)}
          onDragEnd={({ active, over, delta }) => {
            setDragging(null);
            // Went nowhere (under the 8 px a resting finger is allowed): a tap.
            if (taps.dragEndWasTap(String(active.id), delta)) return;
            setPicked(null);
            if (!over || over.id === active.id) return;
            const from = players.findIndex((p) => p.id === String(active.id));
            const to = players.findIndex((p) => p.id === String(over.id));
            if (from >= 0 && to >= 0) move(from, to);
          }}
        >
          <ol className="space-y-1.5">
            {players.map((p, i) => (
              <Row
                key={p.id}
                id={p.id}
                name={p.name}
                starter={!!spots?.[p.id]}
                picked={pickedPlayer?.id === p.id}
                dragging={dragging === p.id}
                canMove={!disabled}
                onTap={() => taps.click(p.id)}
                touch={(start) => taps.touch(p.id, start)}
                before={
                  <>
                    {!disabled && <GripVertical className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />}
                    <span className="w-4 shrink-0 text-right text-xs font-bold tabular-nums text-muted-foreground">{i + 1}</span>
                  </>
                }
                after={
                  <>
                    {spots?.[p.id] && onSpot && <SpotSelect spot={spots[p.id]} name={p.name} onChange={(s) => onSpot(p.id, s)} />}
                    {!disabled && (
                      <>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${p.name} up`}>
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => move(i, i + 1)} disabled={i === players.length - 1} aria-label={`Move ${p.name} down`}>
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </>
                }
              >
                <span className="min-w-0 max-w-full font-medium leading-tight [overflow-wrap:anywhere]">{p.name}</span>
                {p.big && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">Big</span>}
                {p.position && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">{p.position}</span>}
              </Row>
            ))}
          </ol>
          {/* Outside any dialog box: its centering would throw the name off the finger. The name rides under the finger, wherever the row was grabbed. */}
          {createPortal(
            <DragOverlay dropAnimation={null} zIndex={100} modifiers={[underFinger]}>
              {dragging && <div className={DRAG_COPY_BOX}><span className="inline-block rounded-full border-2 border-primary bg-background px-4 py-2 text-lg font-bold shadow-lg">{nameOf(dragging)}</span></div>}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>
      )}
    </div>
  );
}
