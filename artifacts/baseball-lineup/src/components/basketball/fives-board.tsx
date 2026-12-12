import { useState } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { SpotSelect } from "@/components/basketball/spot-select";
import { openSpot, tradeFives, type Fives } from "@/lib/basketball-fives";
import { SPOT_CODES, type CourtSpot } from "@/lib/basketball-rotation";

function Tile({ id, name, detail, spot, starter, picked, onTap, onSpot }: { id: string; name: string | null; detail?: string; spot?: CourtSpot; starter?: boolean; picked: boolean; onTap: () => void; onSpot: (spot: CourtSpot) => void }) {
  const drag = useDraggable({ id, disabled: name === null });
  const drop = useDroppable({ id });
  const over = drop.isOver && !drag.isDragging;
  return (
    <div
      ref={drop.setNodeRef}
      className={`flex min-h-12 w-full flex-col justify-center rounded-md border-2 p-1 sm:flex-row sm:items-center sm:justify-start sm:gap-1 ${name ? "" : "border-dashed"} ${drag.isDragging ? "opacity-30" : ""} ${
        picked ? "border-primary bg-primary text-primary-foreground" : over ? "border-primary bg-background ring-2 ring-primary" : starter ? "border-primary/40 bg-background" : "border-border bg-background"
      }`}
    >
      {spot &&
        (name ? (
          <SpotSelect spot={spot} name={name} onChange={onSpot} />
        ) : (
          <span className="w-[4.75rem] shrink-0 px-1.5 text-base font-bold text-muted-foreground">{spot} {SPOT_CODES[spot]}</span>
        ))}
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        onClick={onTap}
        aria-pressed={picked}
        aria-label={`${spot ? `${SPOT_CODES[spot]}: ` : ""}${name ?? "open spot"}`}
        className={`min-h-10 min-w-0 flex-1 touch-manipulation select-none px-1 text-left [-webkit-touch-callout:none] ${name ? "cursor-grab" : ""}`}
      >
        <span className={`block leading-tight [overflow-wrap:anywhere] ${name ? "font-bold" : "text-sm text-muted-foreground"}`}>{name ?? "One stays on"}</span>
        {detail && <span className={`block text-xs tabular-nums leading-tight ${picked ? "opacity-90" : "text-muted-foreground"}`}>{detail}</span>}
      </button>
    </div>
  );
}

/**
 * Five in, five out: the two fives side by side by position. Tap two players
 * (or drag one onto the other) and they trade places, whoever they are.
 */
export function FivesBoard({ fives, onChange, nameOf, detailOf }: { fives: Fives; onChange: (next: Fives) => void; nameOf: (id: string) => string; detailOf: (id: string) => string | undefined }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Touch needs a brief hold, so the page still scrolls under a finger.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );
  const trade = (a: string, b: string) => {
    onChange(tradeFives(fives, a, b));
    setPicked(null);
  };
  // Another spot in the same five.
  const toSpot = (id: string, spot: CourtSpot) => {
    const list = fives.first.includes(id) ? fives.first : fives.second;
    trade(id, list[spot - 1] ?? openSpot(spot - 1));
  };
  const tap = (id: string) => (picked === null ? !id.startsWith("open-") && setPicked(id) : picked === id ? setPicked(null) : trade(picked, id));
  const tile = (id: string, spot?: CourtSpot, starter = false) => (
    <Tile key={id} id={id} name={id.startsWith("open-") ? null : nameOf(id)} detail={detailOf(id)} spot={spot} starter={starter} picked={picked === id} onTap={() => tap(id)} onSpot={(s) => toSpot(id, s)} />
  );
  const list = (title: string, note: string, players: (string | null)[], starter: boolean) => (
    <section aria-label={title} className={`grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5 rounded-lg border-2 p-2 sm:p-3 ${starter ? "border-primary bg-primary/5" : "border-border bg-muted/30"}`}>
      <h3 className="leading-tight">
        <span className="block font-display text-lg font-bold uppercase">{title}</span>
        <span className="block text-xs text-muted-foreground">{note}</span>
      </h3>
      {players.map((id, k) => (id === null && starter ? null : tile(id ?? openSpot(k), (k + 1) as CourtSpot, starter)))}
    </section>
  );
  const hasSecond = fives.second.some((id) => id !== null);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e) => setDragging(String(e.active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={({ active, over, delta }) => {
        setDragging(null);
        // A finger resting on a tile a moment longer than a quick tap starts a drag and the click never comes: lifted without moving, it was a tap.
        if (Math.hypot(delta.x, delta.y) < 8) return void tap(String(active.id));
        setPicked(null);
        if (over && over.id !== active.id) trade(String(active.id), String(over.id));
      }}
    >
      {/* Both wordings share one grid cell, so the bar keeps the height of the longer one and no tile moves when a player is picked. */}
      <div className="mb-2 grid text-sm font-semibold" aria-live="polite">
        <p aria-hidden={picked !== null} className={`col-start-1 row-start-1 rounded-md bg-muted px-3 py-2 ${picked ? "invisible" : ""}`}>
          To change it, tap two players and they trade places (or drag one onto the other). Use the spot menu to move someone on the floor.
        </p>
        {picked && <p className="col-start-1 row-start-1 rounded-md bg-primary px-3 py-2 text-primary-foreground">Now tap who {nameOf(picked)} trades places with.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        {list("First five", "Starts the game", fives.first, true)}
        {hasSecond && list("Second five", "In at the first sub", fives.second, false)}
      </div>
      {fives.extras.length > 0 && (
        <section aria-label="Next in" className="mt-2 rounded-lg border-2 p-2 sm:p-3">
          <h3 className="mb-1.5 leading-tight">
            <span className="block font-display text-lg font-bold uppercase">Next in</span>
            <span className="block text-xs text-muted-foreground">First on at the second sub. With more than 10 players the groups shift each time, so everyone plays about the same.</span>
          </h3>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{fives.extras.map((id) => tile(id))}</div>
        </section>
      )}
      {/* Outside the dialog box: its centering would throw the name off the finger. */}
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={100}>
          {dragging && <span className="inline-block rounded-full border-2 border-primary bg-background px-4 py-2 text-lg font-bold shadow-lg">{nameOf(dragging)}</span>}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
