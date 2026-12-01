import type { ScoringState } from "@workspace/scoring";

/**
 * The box score as it stands, built from the same events as the
 * scoreboard. Its job is to let a coach answer "has Walter had a hit
 * today?" without leaving the game, and to make the post-game
 * screenshot import unnecessary.
 *
 * Only batters who have come to the plate appear: a list of zeros for
 * the bench is noise during a game.
 */
export function LiveBoxScore({
  state,
  nameOf,
  order,
}: {
  state: ScoringState;
  nameOf: (playerId: number) => string;
  order: number[];
}) {
  // Batting order first, then anyone who appeared through a substitution.
  const ids = [...order, ...Object.keys(state.batting).map(Number).filter((id) => !order.includes(id))];
  const lines = ids.map((id) => state.batting[id]).filter((line): line is NonNullable<typeof line> => !!line);
  if (lines.length === 0) return null;

  const totals = lines.reduce(
    (acc, l) => ({
      atBats: acc.atBats + l.atBats,
      hits: acc.hits + l.hits,
      rbi: acc.rbi + l.rbi,
      runs: acc.runs + l.runs,
    }),
    { atBats: 0, hits: 0, rbi: 0, runs: 0 },
  );

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <span className="font-broadcast text-[10px] uppercase tracking-[0.2em] text-accent">Box score</span>
        <span className="font-['Roboto_Mono'] text-[11px] text-white/40">
          {totals.hits}-for-{totals.atBats} · {totals.runs} R · {totals.rbi} RBI
        </span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="font-broadcast text-[10px] uppercase tracking-wider text-white/35">
            <th className="px-3 py-1.5 text-left font-normal">Batter</th>
            {["AB", "H", "R", "RBI", "BB", "K"].map((h) => (
              <th key={h} className="w-9 py-1.5 text-center font-normal">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {lines.map((l) => (
            <tr key={l.playerId} data-testid={`box-row-${l.playerId}`}>
              <td className="truncate px-3 py-1.5">{nameOf(l.playerId)}</td>
              {[l.atBats, l.hits, l.runs, l.rbi, l.walks, l.strikeouts].map((v, i) => (
                <td
                  key={i}
                  className={`py-1.5 text-center font-['Roboto_Mono'] tabular-nums ${v > 0 ? "text-white" : "text-white/25"}`}
                >
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
