// The Manual sub board, the pure part: five places on court, each with who
// will be in it, and everyone else on the bench. Whoever stays on is always
// in their own place, so every changed place reads "X in for Y".
// Tested in test/basketball-sub-board.test.ts.

export interface SubPair {
  in: string;
  out: string;
}

/** Who'll be in each place once these pairs are made. */
export function boardFrom(onCourt: string[], pairs: SubPair[]): string[] {
  return onCourt.map((id) => pairs.find((p) => p.out === id)?.in ?? id);
}

export function boardPairs(onCourt: string[], board: string[]): SubPair[] {
  return onCourt.flatMap((out, k) => (board[k] === out ? [] : [{ in: board[k], out }]));
}

/**
 * Drop one player on another (either way round):
 * - bench on court: in for whoever's place that is
 * - a player going in on another place: they go in there instead (two going in trade places)
 * - someone coming out, back on court: they stay on, and whoever was going in
 *   for them goes in for the player they were dropped on
 * Two on the bench, or two staying on, is no change.
 */
export function dropOnBoard(onCourt: string[], board: string[], a: string, b: string): string[] {
  const ka = board.indexOf(a);
  const kb = board.indexOf(b);
  if (a === b || (ka < 0 && kb < 0)) return board;
  const next = [...board];
  if (ka >= 0 && kb >= 0) {
    const aStays = onCourt[ka] === a;
    const bStays = onCourt[kb] === b;
    if (aStays && bStays) return board;
    // Whoever's place is left without someone going in gets its own player back.
    next[ka] = bStays ? onCourt[ka] : b;
    next[kb] = aStays ? onCourt[kb] : a;
    return next;
  }
  const bench = ka < 0 ? a : b;
  const k = ka < 0 ? kb : ka;
  const own = onCourt.indexOf(bench);
  if (own >= 0 && own !== k) {
    next[k] = board[own];
    next[own] = bench;
  } else {
    next[k] = bench;
  }
  return next;
}
