/**
 * What the rotation table's Sub column says for a shift nobody comes in for.
 *
 * Only the first shift of the game is the starters. A later shift with nobody
 * coming in keeps the five from the shift before (a coach's hand trades can
 * leave two shifts alike, and so can a roster of five): it says so, and says
 * when the same five stand at other spots.
 *
 * `spots` and `before`: player ids at spots 1–5 for this shift and the one
 * before it (null when not known).
 */
export function noSubLabel(shift: number, spots: readonly (string | undefined)[] | null, before: readonly (string | undefined)[] | null): string {
  if (shift <= 0) return "Starters";
  if (!spots || !before) return "Same five";
  // Short-handed, the floor isn't five.
  const same = spots.filter(Boolean).length === 5 ? "Same five" : "Same players";
  const moved = spots.length !== before.length || spots.some((id, k) => id !== before[k]);
  return moved ? `${same}, new spots` : same;
}
