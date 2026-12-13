/**
 * Keeps a drag's floating copy under the finger.
 *
 * dnd-kit draws the floating copy where the dragged element was, and gives it
 * that element's size. A bench row is several times wider than the name that
 * floats, so grabbing the row by its middle left the name trailing the finger
 * by half the row. This moves the copy's box so its middle is on the pointer;
 * the name inside is centred in that box (see DRAG_COPY_BOX).
 *
 * Pure arithmetic, kept apart from the library so it can be tested.
 */
export interface Box { left: number; top: number; width: number; height: number }
export interface Shift { x: number; y: number }

/** How far to move a box so its middle sits on the point the drag started from (the pointer then carries it). */
export function centreOn(start: Shift | null, box: Box | null): Shift {
  if (!start || !box) return { x: 0, y: 0 };
  return { x: start.x - (box.left + box.width / 2), y: start.y - (box.top + box.height / 2) };
}

/** Class for the element inside the floating copy: the name sits in the middle of the box. */
export const DRAG_COPY_BOX = "flex h-full w-full items-center justify-center";
