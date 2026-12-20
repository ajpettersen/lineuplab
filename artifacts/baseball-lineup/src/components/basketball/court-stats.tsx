import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FitPages, type PageItem } from "@/components/basketball/fit-pages";
import { lineupStats, type GameLog } from "@/lib/basketball-lineups";
import { bestFives, minutesText, signed, statRows, withThisGame, type StatSort, type StatsScope } from "@/lib/basketball-court-stats";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const tone = (n: number) => (n > 0 ? "text-green-700 dark:text-green-400" : n < 0 ? "text-red-700 dark:text-red-400" : "");
const COLS: { key: StatSort; game: string; season: string; title: string }[] = [
  { key: "mpg", game: "Min", season: "MPG", title: "Minutes per game" },
  { key: "plusMinus", game: "+/-", season: "+/-", title: "Our points minus theirs while on the floor" },
  { key: "ppg", game: "Pts", season: "PPG", title: "Points per game, over the games where you said who scored" },
];
const ROW = "grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_3.5rem] items-center gap-1";

/**
 * The court display's Stats tab (coaches only): each player's minutes per
 * game, +/- and points per game, then the best fives. This game comes from
 * this device, so it's up to the second; the season adds the saved games.
 * Nothing scrolls: both lists page.
 */
export function CourtStats({ live, nameOf }: { live: GameLog | null; nameOf: (id: string) => string }) {
  const [scope, setScope] = useState<StatsScope>("game");
  const [sort, setSort] = useState<StatSort>("mpg");
  const { data, isLoading, error } = useQuery({
    queryKey: ["basketball-lineups"],
    queryFn: async (): Promise<GameLog[]> => {
      const r = await fetch(`${BASE}/api/basketball-lineups`);
      if (!r.ok) throw new Error(`GET /api/basketball-lineups failed (${r.status})`);
      const body = (await r.json()) as { games?: GameLog[] };
      return body.games ?? [];
    },
    enabled: scope === "season",
    staleTime: 60_000,
  });
  const games = useMemo(
    () => (scope === "game" ? (live ? [live] : []) : withThisGame(data ?? [], live)),
    [scope, data, live],
  );
  const stats = useMemo(() => lineupStats(games), [games]);
  const rows = statRows(stats.players, sort);
  const fives = bestFives(stats.fives);
  const head = (key: string, label: string): PageItem => ({
    key,
    heading: true,
    node: <h3 className="pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</h3>,
  });
  const playerItems: PageItem[] = [
    {
      key: "cols",
      heading: true,
      node: (
        <div className={`${ROW} border-b pb-1 text-xs font-semibold uppercase text-muted-foreground`}>
          <span>Player</span>
          {COLS.map((c) => (
            <button
              key={c.key}
              type="button"
              title={c.title}
              aria-pressed={sort === c.key}
              onClick={() => setSort(c.key)}
              className={`h-8 rounded text-right uppercase ${sort === c.key ? "text-foreground underline" : ""}`}
            >
              {scope === "game" ? c.game : c.season}
            </button>
          ))}
        </div>
      ),
    },
    ...rows.map((r) => ({
      key: r.id,
      node: (
        <div className={`${ROW} min-h-9 border-b text-sm last:border-0`}>
          <span className="truncate font-semibold">{nameOf(r.id)}</span>
          <span className="text-right font-mono tabular-nums">{minutesText(r.perGameSec)}</span>
          <span className={`text-right font-bold tabular-nums ${tone(r.plusMinus)}`}>{signed(r.plusMinus)}</span>
          <span className="text-right tabular-nums">{r.ppg === null ? "–" : scope === "game" ? Math.round(r.ppg) : r.ppg.toFixed(1)}</span>
        </div>
      ),
    })),
  ];
  const fiveItems: PageItem[] = fives.map((f, i) => ({
    key: f.key,
    node: (
      <div className="flex min-h-9 items-center gap-2 border-b text-sm">
        <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
        <span className="min-w-0 flex-1 leading-tight">{f.ids.map(nameOf).sort().join(", ")}</span>
        <span className={`w-10 shrink-0 text-right font-bold tabular-nums ${tone(f.plusMinus)}`}>{signed(f.plusMinus)}</span>
        <span className="w-12 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">{minutesText(f.seconds)}m</span>
      </div>
    ),
  }));
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;
  return (
    <main className="flex min-h-0 flex-1 flex-col gap-2 p-2 pad:p-5" aria-label="Stats">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold uppercase">Stats</h2>
        <div className="flex overflow-hidden rounded-md border text-sm font-bold" role="radiogroup" aria-label="This game or the season">
          {(["game", "season"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={scope === s}
              onClick={() => setScope(s)}
              className={`h-9 px-3 ${scope === s ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            >
              {s === "game" ? "This game" : "Season"}
            </button>
          ))}
        </div>
      </div>
      {scope === "season" && isLoading && !data ? (
        note("Loading…")
      ) : scope === "season" && error && !data ? (
        note("Couldn't load the season. Try again when you're online.")
      ) : rows.length === 0 ? (
        note(scope === "game" ? "Nothing yet: stats start with the game." : "No scored games yet.")
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] gap-3 landscape:grid-cols-2 landscape:grid-rows-1">
          <section aria-label="Players" className="flex min-h-0 flex-col">
            <FitPages items={playerItems} label="players" gap={0} resetKey={`${scope}:${sort}`} />
          </section>
          <section aria-label="Best lineups" className="flex min-h-0 flex-col">
            <FitPages
              items={[head("fives-head", "Best lineups"), ...(fiveItems.length ? fiveItems : [{ key: "none", node: note("No five has played a minute together yet.") }])]}
              label="lineups"
              gap={0}
              resetKey={scope}
            />
          </section>
        </div>
      )}
    </main>
  );
}
