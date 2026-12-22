import { useTileTap } from "@/components/basketball/use-tile-tap";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { FitName } from "@/components/basketball/fit-name";
import { SpotSelect } from "@/components/basketball/spot-select";
import { SPOT_CODES, type CourtSpot } from "@/lib/basketball-rotation";

export interface FloorTile {
  id: string;
  name: string;
  note?: string;
  /** At the first sub: comes off, or stays on. */
  mark?: "out" | "stays";
}

export interface BenchTile {
  id: string;
  name: string;
  note?: string;
  /** Goes in at the first sub, at this spot. */
  inSpot?: CourtSpot;
  /** Five at a time: the coach picks where this player comes in. */
  spot?: CourtSpot;
  onSpot?: (spot: CourtSpot) => void;
}

const OUT = "rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-red-800 sm:text-[11px]";
const IN = "rounded border border-emerald-400 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-emerald-900 sm:text-[11px]";
const STAYS = "rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-muted-foreground sm:text-[11px]";

/** One player. Tap to pick, tap another to trade places, or hold and drag onto another. */
function Tile({ id, label, movable, picked, target, dimmed, dragging, onTap, touch, lead, children, after }: { id: string; label: string; movable: boolean; picked: boolean; target: boolean; dimmed: boolean; dragging: boolean; onTap: () => void; touch: (start?: Function) => object; lead: ReactNode; children: ReactNode; after?: ReactNode }) {
  const drag = useDraggable({ id, disabled: !movable });
  const drop = useDroppable({ id, disabled: !movable || dimmed });
  const over = drop.isOver && !drag.isDragging;
  const body = (
    <>
      {lead}
      <span className="min-w-0 flex-1">{children}</span>
    </>
  );
  return (
    <li
      ref={drop.setNodeRef}
      className={`flex min-h-[52px] min-w-0 items-center gap-1 rounded-lg border-[1.5px] bg-background px-1.5 sm:gap-2 sm:px-2 [@media(max-height:500px)]:min-h-11 ${
        picked ? "border-primary ring-2 ring-primary/40" : over ? "border-primary ring-2 ring-primary" : target ? "border-dashed border-primary" : "border-border"
      } ${dragging || dimmed ? "opacity-40" : ""}`}
    >
      {movable ? (
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...touch(drag.listeners?.onTouchStart)}
          onClick={onTap}
          aria-pressed={picked}
          aria-disabled={dimmed || undefined}
          aria-label={label}
          className="flex min-w-0 flex-1 cursor-grab touch-manipulation select-none items-center gap-1.5 self-stretch py-0.5 text-left [-webkit-touch-callout:none] sm:gap-2"
        >
          {body}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch py-0.5 sm:gap-2">{body}</span>
      )}
      {after}
    </li>
  );
}

// The whole name, never cut: it wraps, or is a little smaller. Phones: OUT or STAYS goes under it, not beside it.
const Name = ({ name, note, mark }: { name: string; note?: string; mark?: ReactNode }) => (
  <>
    <FitName text={name} sizes={[15, 14, 13, 12]} shorten={false} className="block w-full break-words font-bold leading-tight" />
    {(note || mark) && (
      <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] leading-tight text-muted-foreground sm:text-xs">
        {note && <span className="whitespace-nowrap">{note}</span>}
        {mark && <span className="leading-none sm:hidden">{mark}</span>}
      </span>
    )}
  </>
);

/**
 * Set Lineup's two columns, the same at any number of subs at a time: the
 * starting five on the left in spot order, the bench on the right in the
 * order they come in. Tap a player then another and they trade places, or
 * hold and drag one onto the other (mouse or finger, as on the baseball
 * lineup board).
 */
export function LineupColumns({ starters, bench, canTrade, onTrade, tradeHint, locked = false, benchNote }: { starters: (FloorTile | null)[]; bench: BenchTile[]; canTrade: (a: string, b: string) => boolean; onTrade: (a: string, b: string) => void; tradeHint: (id: string) => string; locked?: boolean; benchNote: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Touch needs a brief hold, so the window still scrolls under a finger.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );
  const everyone = [...starters.filter((t): t is FloorTile => t !== null), ...bench];
  const nameOf = (id: string) => everyone.find((t) => t.id === id)?.name ?? "";
  // The picked player left (marked away): forget the pick, for good, so ticking them back doesn't bring it back.
  const pick = picked !== null && everyone.some((t) => t.id === picked) ? picked : null;
  useEffect(() => {
    if (picked !== null && pick === null) setPicked(null);
  }, [picked, pick]);
  // Escape with a player picked, or in the middle of a drag, cancels that and nothing else. Marked as handled on the
  // window, before the dialog's own Escape (which closes it and throws away what was changed) sees the key. The key
  // still reaches the drag library, which cancels the drag.
  const busy = pick !== null || dragging !== null;
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setPicked(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy]);
  const active = dragging ?? pick;
  const tap = (id: string) => {
    if (pick === null) setPicked(id);
    else if (pick === id) setPicked(null);
    else if (canTrade(pick, id)) {
      onTrade(pick, id);
      setPicked(null);
    }
  };
  const taps = useTileTap(tap);
  const state = (id: string) => ({
    movable: !locked,
    picked: pick === id,
    target: active !== null && active !== id && canTrade(active, id),
    dimmed: active !== null && active !== id && !canTrade(active, id),
    dragging: dragging === id,
    onTap: () => taps.click(id),
    touch: (start?: Function) => taps.touch(id, start),
  });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      // Off: near the window's bottom edge it slid the list up under the pointer, and the drop landed on whoever had
      // moved under it. The window still scrolls by wheel or finger; a tile that is off screen is reached by scrolling
      // first, or by tapping one player and then the other.
      autoScroll={false}
      onDragStart={(e) => {
        setDragging(String(e.active.id));
        taps.dragStart();
      }}
      onDragMove={({ delta }) => taps.dragMove(delta)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={({ active: a, over, delta }) => {
        setDragging(null);
        // Went nowhere (under the 8 px a resting finger is allowed): a tap.
        if (taps.dragEndWasTap(String(a.id), delta)) return;
        setPicked(null);
        if (over && over.id !== a.id && canTrade(String(a.id), String(over.id))) onTrade(String(a.id), String(over.id));
      }}
    >
      {!locked && everyone.length > 1 && (
        // Always here, pinned to the top of the window while it scrolls, and always as tall as its longest wording
        // (every wording shares one grid cell): picking a player moves no tile, and Cancel stays in reach.
        <div className="sticky top-0 z-10 mb-2 grid bg-background text-sm" aria-live="polite" data-testid="pick-bar">
          {everyone.map((t) => (
            <div key={t.id} aria-hidden="true" className="invisible col-start-1 row-start-1 flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <b>{t.name}</b> picked. <span className="sm:hidden">Tap who they trade with.</span>
                <span className="hidden sm:inline">{tradeHint(t.id)}</span>
              </span>
              <span className="min-h-11 shrink-0 border px-3 font-bold">Cancel</span>
            </div>
          ))}
          <div aria-hidden={pick !== null} className={`col-start-1 row-start-1 flex items-center rounded-lg bg-muted px-3 py-2 ${pick ? "invisible" : ""}`}>
            <span>
              <b>Tap a player, then another, to trade them.</b> <span className="hidden sm:inline">Or hold and drag one onto the other.</span>
            </span>
          </div>
          {pick && (
            <div className="col-start-1 row-start-1 flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-primary-foreground">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <b>{nameOf(pick)}</b> picked. <span className="sm:hidden">Tap who they trade with.</span>
                <span className="hidden sm:inline">{tradeHint(pick)}</span>
              </span>
              <button type="button" onClick={() => setPicked(null)} className="min-h-11 shrink-0 rounded-md border border-primary-foreground/40 px-3 text-sm font-bold">
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 sm:gap-3">
        <section aria-label="Starting five" className="min-w-0">
          <div className="mb-1.5 flex items-baseline gap-2 overflow-hidden whitespace-nowrap">
            <h4 className="eyebrow">Starting five</h4>
            <span className="hidden truncate text-xs text-muted-foreground sm:inline">Spots 1 to 5</span>
          </div>
          <ol className="space-y-1.5 [@media(max-height:500px)]:space-y-1">
            {starters.map((t, k) => {
              const spot = (k + 1) as CourtSpot;
              const badge = (
                <span className={`flex h-9 w-7 shrink-0 flex-col items-center justify-center rounded-md font-display sm:w-9 text-base font-bold leading-none ${t ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`} aria-hidden="true">
                  {spot}
                  <span className="text-[9px] font-medium tracking-wide opacity-85">{SPOT_CODES[spot]}</span>
                </span>
              );
              if (!t)
                return (
                  <li key={`open-${spot}`} className="flex min-h-[52px] items-center gap-2 rounded-lg border-[1.5px] border-dashed [@media(max-height:500px)]:min-h-11 px-2 text-sm text-muted-foreground">
                    {badge} Open
                  </li>
                );
              const mark = t.mark === "out" ? <span className={OUT}>OUT</span> : t.mark === "stays" ? <span className={STAYS}>STAYS</span> : undefined;
              return (
                <Tile
                  key={t.id}
                  id={t.id}
                  label={`${t.name}, starting at ${spot} ${SPOT_CODES[spot]}${t.mark === "out" ? ", out at the first sub" : ""}. Tap, then tap another player to trade places, or hold and drag.`}
                  {...state(t.id)}
                  lead={badge}
                  after={mark && <span className="hidden sm:inline">{mark}</span>}
                >
                  <Name name={t.name} note={t.note} mark={mark} />
                </Tile>
              );
            })}
          </ol>
        </section>
        <section aria-label="Bench" className="min-w-0">
          <div className="mb-1.5 flex items-baseline gap-2 overflow-hidden whitespace-nowrap">
            <h4 className="eyebrow">Bench</h4>
            <span className="hidden truncate text-xs text-muted-foreground sm:inline">{benchNote}</span>
          </div>
          {bench.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nobody on the bench.</p>
          ) : (
            <ol className="space-y-1.5 [@media(max-height:500px)]:space-y-1">
              {bench.map((t, k) => (
                <Tile
                  key={t.id}
                  id={t.id}
                  label={`${t.name}, on the bench${t.inSpot ? `, in at the first sub at ${t.inSpot} ${SPOT_CODES[t.inSpot]}` : ""}. Tap, then tap another player to trade places, or hold and drag.`}
                  {...state(t.id)}
                  lead={
                    <span className={`h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted font-display text-sm font-semibold text-muted-foreground ${t.spot && t.onSpot ? "hidden sm:flex" : "flex"}`} aria-hidden="true">
                      {k + 1}
                    </span>
                  }
                  after={
                    t.spot && t.onSpot && !locked ? (
                      <SpotSelect spot={t.spot} name={t.name} onChange={t.onSpot} className="border-emerald-500/60 max-sm:w-14 max-sm:appearance-none max-sm:px-0 max-sm:text-center max-sm:text-sm max-[359px]:w-11" />
                    ) : t.inSpot ? (
                      <span className={IN}>
                        IN<span className="hidden min-[380px]:inline"> · {t.inSpot} {SPOT_CODES[t.inSpot]}</span>
                      </span>
                    ) : undefined
                  }
                >
                  <Name name={t.name} note={t.note} />
                </Tile>
              ))}
            </ol>
          )}
        </section>
      </div>
      {/* Outside the dialog box: its centering would throw the name off the finger. */}
      {!locked && everyone.length > 1 && (
        // Phones: the bar above stays short, so the longer explanation sits here, under the tiles, in room that is always kept for it.
        <div className="mt-2 grid text-xs text-muted-foreground sm:hidden" data-testid="pick-why">
          {everyone.map((t) => (
            <p key={t.id} aria-hidden={pick !== t.id} className={`col-start-1 row-start-1 ${pick === t.id ? "" : "invisible"}`}>
              {tradeHint(t.id)}
            </p>
          ))}
        </div>
      )}
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={100}>
          {dragging && <span className="inline-block rounded-full border-2 border-primary bg-background px-4 py-2 text-lg font-bold shadow-lg">{nameOf(dragging)}</span>}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
