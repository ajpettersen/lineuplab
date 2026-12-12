import { createContext, useRef, type TouchEvent } from "react";

/**
 * A finger that drifts less than this is counted as a tap the moment it lifts (the same 8 px the hold-to-drag
 * allows a resting finger). From here up to the browser's own limit for a tap (about 15 px) the press still
 * counts, through the browser's click, and always for the player who was pressed. Further is a scroll or a drag.
 */
const TAP_SLOP_PX = 8;
/** The browser's click for a press arrives within about a third of a second of the finger lifting. */
const CLICK_AFTER_PRESS_MS = 700;

type Press = { id: string; x: number; y: number; moved: number; handledAt: number; endedAt: number };

/**
 * One press on a lineup tile is one tap, however long the finger stays down.
 *
 * Three things can report the same press: the finger lifting (seen here), a drag that ended where it began (a
 * finger resting 150 ms starts one, and the browser's click is then swallowed), and the browser's own click.
 * Whichever comes first counts, and the others are dropped. A finger that travelled further is a scroll or a
 * drag, never a tap.
 *
 * The browser's click for a press that was already counted is dropped WHICHEVER tile it lands on: counting the
 * press can redraw the tiles at once (two players trade places), and the click then lands on the player who is
 * now under the finger, not on the one who was pressed.
 */
export function useTileTap(tap: (id: string) => void) {
  const press = useRef<Press | null>(null);
  const dragMoved = useRef(0);
  const once = (id: string) => {
    const p = press.current;
    if (p && p.id === id) {
      if (p.handledAt) return;
      p.handledAt = Date.now();
    }
    tap(id);
  };
  return {
    /** Spread on the tile's button, after the drag listeners. `start` is the drag library's own touch-start. */
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- the drag library types its listeners so
    touch: (id: string, start?: Function) => ({
      onTouchStart: (e: TouchEvent<HTMLElement>) => {
        const t = e.touches[0];
        press.current = e.touches.length === 1 && t ? { id, x: t.clientX, y: t.clientY, moved: 0, handledAt: 0, endedAt: 0 } : null;
        start?.(e);
      },
      onTouchMove: (e: TouchEvent<HTMLElement>) => {
        const p = press.current;
        const t = e.touches[0];
        if (p && t) p.moved = Math.max(p.moved, Math.hypot(t.clientX - p.x, t.clientY - p.y));
      },
      onTouchEnd: (e: TouchEvent<HTMLElement>) => {
        const p = press.current;
        if (!p || p.endedAt) return;
        p.endedAt = Date.now();
        const t = e.changedTouches[0];
        if (t) p.moved = Math.max(p.moved, Math.hypot(t.clientX - p.x, t.clientY - p.y));
        if (p.moved < TAP_SLOP_PX) once(id);
      },
      // The browser took the touch over (a scroll): not a tap, and no click of its own counts either.
      onTouchCancel: () => {
        if (press.current) press.current = { ...press.current, handledAt: Date.now(), endedAt: Date.now() };
      },
    }),
    /** The browser's click: a mouse, the keyboard, or a finger's tap the page hasn't counted yet. */
    click: (id: string) => {
      const p = press.current;
      // Not by player: see above. A mouse or the keyboard has no press before it, so its click always counts.
      if (p && p.handledAt && Date.now() - Math.max(p.handledAt, p.endedAt) < CLICK_AFTER_PRESS_MS) return;
      if (p && p.endedAt) press.current = null;
      tap(id);
    },
    dragStart: () => {
      dragMoved.current = 0;
      // A press that ended a while ago belongs to an earlier touch, not to this drag. One that ended just now IS
      // this drag's press: the finger rested just long enough to start a drag and lifted before the drag began.
      // It was already counted, so it is kept, and the drag ending where it began is not counted again.
      const p = press.current;
      if (p?.endedAt && Date.now() - p.endedAt >= CLICK_AFTER_PRESS_MS) press.current = null;
    },
    dragMove: (delta: { x: number; y: number }) => {
      dragMoved.current = Math.max(dragMoved.current, Math.hypot(delta.x, delta.y));
    },
    /** True when the drag went nowhere and was counted as a tap. */
    dragEndWasTap: (id: string, delta: { x: number; y: number }) => {
      if (Math.max(dragMoved.current, Math.hypot(delta.x, delta.y), press.current?.id === id ? press.current.moved : 0) >= TAP_SLOP_PX) return false;
      once(id);
      return true;
    },
  };
}

/** For screens whose tiles sit several components down (the court display): the page's taps, handed to each tile. */
export const TileTaps = createContext<Pick<ReturnType<typeof useTileTap>, "touch" | "click"> | null>(null);
