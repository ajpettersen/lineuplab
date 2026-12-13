import type { Modifier } from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import { centreOn } from "@/lib/drag-under-finger";

/** For a DragOverlay's `modifiers`: the floating copy stays centred under the finger or mouse. */
export const underFinger: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  const by = centreOn(activatorEvent ? getEventCoordinates(activatorEvent) : null, draggingNodeRect);
  return { ...transform, x: transform.x + by.x, y: transform.y + by.y };
};
