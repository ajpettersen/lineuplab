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
  return readLog(log).baskets;
}

function readLog(log: readonly ScoringTap[]) {
  const made: Basket[] = [];
  /** Which minus taps came off which basket. */
  const taken: { tap: number; basket: number; pts: number }[] = [];
  log.forEach((e, id) => {
    if (e.pts > 0) {
      made.push({ id, team: e.team, pts: e.pts, half: e.half, at: e.at, by: (e.team === "us" && e.by) || null });
      return;
    }
    let off = -e.pts;
    for (let i = made.length - 1; i >= 0 && off > 0; i--) {
      if (made[i].team !== e.team) continue;
      const take = Math.min(off, made[i].pts);
      if (take === 0) continue;
      made[i] = { ...made[i], pts: made[i].pts - take };
      taken.push({ tap: id, basket: made[i].id, pts: take });
      off -= take;
    }
  });
  return { baskets: made.filter((b) => b.pts > 0), taken };
}

/**
 * The log as if a basket never happened. Its entry stays, worth 0, so every
 * other basket keeps its id; minus taps that came off it go with it. Every
 * other basket, and plus/minus for who was on court then, is left right.
 */
export function withoutBasket<T extends ScoringTap>(log: readonly T[], id: number): T[] {
  const back = new Map<number, number>();
  for (const t of readLog(log).taken) if (t.basket === id) back.set(t.tap, (back.get(t.tap) ?? 0) + t.pts);
  return log.map((e, i) => {
    if (i === id) {
      const { by: _, ...rest } = e;
      return { ...rest, pts: 0 } as T;
    }
    return back.has(i) ? { ...e, pts: e.pts + back.get(i)! } : e;
  });
}
