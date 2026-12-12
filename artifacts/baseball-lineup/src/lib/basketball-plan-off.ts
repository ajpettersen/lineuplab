/**
 * Why the game page's plan controls and hand trades are off, in words that are true for the state the game is in.
 * Shown once, in the controls box.
 *
 * `noRealPlay`: the clock was started and stopped with (about) the full first period left and nobody having
 * played. The court display then still takes a new lineup from Edit Lineup (it asks first), so "changes are
 * made on the court display" would not be the whole truth.
 */
export function planOffNote(state: { finished: boolean; noRealPlay: boolean }): string {
  if (state.finished) return "This game is finished, so the plan can't be changed.";
  if (state.noRealPlay) return "The clock has been started, so the plan can't be changed here. Edit Lineup still works: the court display will ask whether to use the new lineup.";
  return "The game has started, so the plan can't be changed here. Changes are made on the court display.";
}
