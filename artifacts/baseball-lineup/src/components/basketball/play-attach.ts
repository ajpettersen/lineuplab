import { positionsAt, type PlayAction, type PlayData } from "@/lib/basketball-plays";

/** How close a line has to start to a player to be theirs (as when drawing). */
const NEAR = 36;

/**
 * Keep lines on their players when something earlier changes. A step 2 line
 * starts where step 1 left its player, so if step 1 is redrawn or deleted, or
 * the set-up moves, the line's start follows them. Without this the line
 * stays behind and nobody runs it. The line being edited is left alone.
 */
export function keepAttached(before: PlayData, after: PlayData): PlayData {
  const owner = new Map<PlayAction, PlayData["players"][number]["spot"]>();
  const steps = [...new Set(before.actions.map((a) => a.step))];
  for (const step of steps) {
    const { positions } = positionsAt(before, step);
    for (const a of before.actions) {
      if (a.step !== step || a.type === "pen") continue;
      let best = NEAR;
      for (const { spot } of before.players) {
        const d = Math.hypot(positions[spot].x - a.points[0].x, positions[spot].y - a.points[0].y);
        if (d < best) {
          best = d;
          owner.set(a, spot);
        }
      }
    }
  }
  let data = after;
  // In order, since each step starts where the one before ended.
  for (const step of [...new Set(after.actions.map((a) => a.step))].sort((a, b) => a - b)) {
    const { positions } = positionsAt(data, step);
    data = {
      ...data,
      actions: data.actions.map((a) => {
        const spot = a.step === step ? owner.get(a) : undefined;
        if (spot === undefined) return a;
        const at = { x: Math.round(positions[spot].x), y: Math.round(positions[spot].y) };
        const from = a.points[0];
        return at.x === Math.round(from.x) && at.y === Math.round(from.y) ? a : { ...a, points: [at, ...a.points.slice(1)] };
      }),
    };
  }
  return data;
}
