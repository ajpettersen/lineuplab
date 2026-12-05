/**
 * The basketball scoring log as baskets. The court display logs every tap: a
 * basket as a positive entry, the minus button as a negative one. A minus
 * comes off the newest basket that team still has, so "+3" corrected with one
 * minus reads as a 2, and a basket taken all the way back is gone.
 *
 * Shared by the court display and the page families follow along on.
 */
export interface ScoringTap {
  team: "us" | "them";
  pts: number;
  half: number;
  /** Game seconds elapsed. */
  at: number;
  /** Our player who scored (id), when the scorer said. */
  by?: string | null;
}

export interface Basket {
  /** Its place in the log. */
  id: number;
  team: "us" | "them";
  pts: number;
  half: number;
  at: number;
  by: string | null;
}

/** Oldest first. */
export function basketsFrom(log: readonly ScoringTap[]): Basket[] {
  const made: Basket[] = [];
  log.forEach((e, id) => {
    if (e.pts > 0) {
      made.push({ id, team: e.team, pts: e.pts, half: e.half, at: e.at, by: (e.team === "us" && e.by) || null });
      return;
    }
    let off = -e.pts;
    for (let i = made.length - 1; i >= 0 && off > 0; i--) {
      if (made[i].team !== e.team) continue;
      const take = Math.min(off, made[i].pts);
      made[i] = { ...made[i], pts: made[i].pts - take };
      off -= take;
    }
  });
  return made.filter((b) => b.pts > 0);
}
