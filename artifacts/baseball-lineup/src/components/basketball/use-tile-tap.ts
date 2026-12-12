import { createContext, useRef, type TouchEvent } from "react";

/** A finger may drift this far and still be a tap (the same 8 px the hold-to-drag allows a resting finger). */
const TAP_SLOP_PX = 8;

type Press = { id: string; x: number; y: number; moved: number; handled: boolean; endedAt: number };

/**
 * One press on a lineup tile is one tap, however long the finger stays down.
 *
 * Three things can report the same press: the finger lifting (seen here), a drag that ended where it began (a
 * finger resting 150 ms starts one, and the browser's click is then swallowed), and the browser's own click.
 * Whichever comes first counts, and the others are dropped. A finger that travelled further is a scroll or a
 * drag, never a tap.
 */
export function useTileTap(tap: (id: string) => void) {
  const press = useRef<Press | null>(null);
  const dragMoved = useRef(0);
  const once = (id: string) => {
    const p = press.current;
    if (p && p.id === id) {
      if (p.handled) return;
      p.handled = true;
    }
    tap(id);
  };
  return {
    /** Spread on the tile's button, after the drag listeners. `start` is the drag library's own touch-start. */
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- the drag library types its listeners so
    touch: (id: string, start?: Function) => ({
      onTouchStart: (e: TouchEvent<HTMLElement>) => {
        const t = e.touches[0];
        press.current = e.touches.length === 1 && t ? { id, x: t.clientX, y: t.clientY, moved: 0, handled: false, endedAt: 0 } : null;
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
        if (press.current) press.current = { ...press.current, handled: true, endedAt: Date.now() };
      },
    }),
    /** The browser's click: a mouse, the keyboard, or a finger's tap the page hasn't counted yet. */
    click: (id: string) => {
      const p = press.current;
      if (p && p.id === id && p.handled && Date.now() - p.endedAt < 700) return;
      if (p && p.endedAt) press.current = null;
      tap(id);
    },
    dragStart: () => {
      dragMoved.current = 0;
      // A press that is already over belongs to an earlier touch, not to this drag.
      if (press.current?.endedAt) press.current = null;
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
