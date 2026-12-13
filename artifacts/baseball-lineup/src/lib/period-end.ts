/**
 * What the court display does when its game's clock has run out (the settled view is at halftime or the
 * final, the stored game isn't yet).
 *
 * - "record": this device is the clock device: it stores and shares the end of the period.
 * - "save-final-stats": another display, at the final: it saves the playing time once, now.
 * - "wait": nothing yet.
 *
 * It waits until the page's first read of the server has settled. Before that, a copy stored on this device
 * can be minutes old: opened after the game moved on (paused, reset, started again), its clock runs on from
 * when it was stored and passes zero. And before that read, nobody is known to hold the clock, so every
 * device counts as the clock device. Auditor 3: a follower reopened after A paused with 20 s left sent
 * the old copy as FINAL within 400 ms, over the paused game (and over a new game after a Reset).
 * After the read, a copy that was behind has been replaced by the server's, and only the real clock device
 * records (its own clock may well have run out while it was closed: that end is recorded, once).
 * It also waits while "which game?" is open (the end belongs to the game the coach keeps), and a coach who
 * can't save records nothing.
 */
export type PeriodEndStep = "record" | "save-final-stats" | "wait";

export function periodEndStep(o: {
  /** The page's first read of the server has settled. */
  ready: boolean;
  asked: boolean;
  cantSave: boolean;
  clockOwner: boolean;
  /** This display may save playing time (it can save, or holds totals recorded by someone who could). */
  maySaveStats: boolean;
  statePhase: string;
  viewPhase: string;
  /** The final's playing time was already saved for this stored game. */
  finalStatsSaved: boolean;
}): PeriodEndStep {
  if (o.viewPhase === o.statePhase) return "wait";
  if (!o.ready || o.asked || o.cantSave) return "wait";
  if (o.clockOwner) return "record";
  if (o.viewPhase === "final" && !o.finalStatsSaved && o.maySaveStats) return "save-final-stats";
  return "wait";
}
