import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { lineupStats, type FiveLine, type GameLog, type PlayerPlusMinus } from "@/lib/basketball-lineups";
import { shortNames } from "@/lib/short-names";
import { fmtMinutes } from "@/lib/basketball-season";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface LineupsResponse {
  games: (GameLog & { date: string; opponent: string })[];
  players: { id: string; name: string }[];
}

type SortKey = "plusMinus" | "seconds" | "pointsFor" | "pointsAgainst" | "games";
const COLS: { key: SortKey; label: string }[] = [
  { key: "plusMinus", label: "+/-" },
  { key: "seconds", label: "Minutes" },
  { key: "pointsFor", label: "PF" },
  { key: "pointsAgainst", label: "PA" },
  { key: "games", label: "Games" },
];
type PlayerKey = "plusMinus" | "pointsFor" | "pointsAgainst" | "seconds" | "points" | "ppg" | "pointsGames" | "games";
const PLAYER_COLS: { key: PlayerKey; label: string; title: string }[] = [
  { key: "plusMinus", label: "+/-", title: "Our points minus theirs while on the floor" },
  { key: "pointsFor", label: "PF", title: "Our points while on the floor" },
  { key: "pointsAgainst", label: "PA", title: "Their points while on the floor" },
  { key: "seconds", label: "Minutes", title: "Minutes on the floor" },
  { key: "games", label: "Games", title: "Games played" },
  { key: "points", label: "Pts", title: "Points scored (when the scorer said who)" },
  { key: "pointsGames", label: "Pts GP", title: "Games played where you said who scored" },
  { key: "ppg", label: "PPG", title: "Points per game, over the games where you said who scored" },
];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const tone = (n: number) => (n > 0 ? "text-green-700 dark:text-green-400" : n < 0 ? "text-red-700 dark:text-red-400" : "");

/** A column header that sorts, high to low first. */
function SortHeader<K extends string>({ k, label, title, sort, onSort }: { k: K; label: string; title?: string; sort: { key: K; desc: boolean }; onSort: (k: K) => void }) {
  return (
    <th className="px-2 py-2 text-right" aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button type="button" title={title} className="inline-flex min-h-8 items-center gap-0.5 font-semibold uppercase hover:text-foreground" onClick={() => onSort(k)}>
        {label}
        {sort.key === k && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
      </button>
    </th>
  );
}

/**
 * Statistics → Lineups (coaches only): plus/minus, minutes together and
 * points for/against for each five-player group, and each player's +/-,
 * for the season or one game. From the score buttons on the court display.
 */
export function LineupStats() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["basketball-lineups"],
    queryFn: async (): Promise<LineupsResponse> => {
      const r = await fetch(`${BASE}/api/basketball-lineups`);
      if (!r.ok) throw new Error(`GET /api/basketball-lineups failed (${r.status})`);
      const body = (await r.json()) as Partial<LineupsResponse>;
      return { games: body.games ?? [], players: body.players ?? [] };
    },
  });
  const [gameId, setGameId] = useState<number | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "plusMinus", desc: true });
  const [minMinutes, setMinMinutes] = useState(1);
  const games = data?.games ?? [];
  const short = useMemo(() => shortNames(data?.players ?? []), [data]);
  const nameOf = (id: string) => short.get(id) ?? "?";
  const stats = useMemo(() => lineupStats(gameId === "all" ? games : games.filter((g) => g.gameId === gameId)), [games, gameId]);
  const fives = stats.fives
    .filter((f) => f.seconds >= minMinutes * 60 || f.pointsFor + f.pointsAgainst > 0)
    .sort((a, b) => (sort.desc ? -1 : 1) * ((a[sort.key] as number) - (b[sort.key] as number)) || b.seconds - a.seconds);
  const [playerSort, setPlayerSort] = useState<{ key: PlayerKey; desc: boolean }>({ key: "plusMinus", desc: true });
  const fullName = (id: string) => data?.players.find((x) => x.id === id)?.name ?? "?";
  const ppg = (p: PlayerPlusMinus) => (p.pointsGames ? p.points / p.pointsGames : -1);
  const val = (p: PlayerPlusMinus, k: PlayerKey) => (k === "ppg" ? ppg(p) : p[k]);
  const players = [...stats.players]
    .filter((p) => p.seconds > 0 || p.pointsFor + p.pointsAgainst > 0 || p.points > 0)
    .sort((a, b) => (playerSort.desc ? -1 : 1) * (val(a, playerSort.key) - val(b, playerSort.key)) || b.seconds - a.seconds || fullName(a.id).localeCompare(fullName(b.id)));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Lineups (coaches only)</CardTitle>
        <p className="text-sm text-muted-foreground">
          Plus/minus for each player and each five while on the floor, from the score buttons on the court display. Tap a column to sort.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : error ? (
          <p className="text-sm text-muted-foreground">Lineup stats are for coaches.</p>
        ) : games.length === 0 ? (
          <p className="text-sm text-muted-foreground">No scored games yet. Use the +1/+2/+3 buttons on the court display and lineup stats fill in here.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex min-w-0 max-w-full items-center gap-2">
                <span className="shrink-0 text-muted-foreground">Show</span>
                {/* A long opponent name shouldn't make a phone scroll sideways. */}
                <select
                  className="h-9 min-w-0 max-w-full truncate rounded-md border bg-background px-2"
                  value={gameId}
                  onChange={(e) => setGameId(e.target.value === "all" ? "all" : Number(e.target.value))}
                >
                  <option value="all">Full season ({games.length} games)</option>
                  {games.map((g) => (
                    <option key={g.gameId} value={g.gameId}>
                      {format(new Date(g.date), "MMM d")} vs. {g.opponent}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">At least</span>
                <select className="h-9 rounded-md border bg-background px-2" value={minMinutes} onChange={(e) => setMinMinutes(Number(e.target.value))}>
                  {[0, 1, 2, 4, 6].map((n) => <option key={n} value={n}>{n} min together</option>)}
                </select>
              </label>
            </div>
            <section aria-label="Players">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Players</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                      {/* The name stays put when a phone scrolls the numbers sideways. */}
                      <th className="sticky left-0 z-10 bg-card py-2 pr-2 text-left">Player</th>
                      {PLAYER_COLS.map((c) => (
                        <SortHeader key={c.key} k={c.key} label={c.label} title={c.title} sort={playerSort} onSort={(k) => setPlayerSort((s) => ({ key: k, desc: s.key === k ? !s.desc : true }))} />
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {players.map((p: PlayerPlusMinus) => (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="sticky left-0 z-10 max-w-[6.5rem] truncate bg-card sm:max-w-[10rem] py-1.5 pr-2">{fullName(p.id)}</td>
                        <td className={`px-2 py-1.5 text-right font-bold tabular-nums ${tone(p.plusMinus)}`}>{signed(p.plusMinus)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{p.pointsFor}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{p.pointsAgainst}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtMinutes(p.seconds)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{p.games}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{p.points}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{p.pointsGames}</td>
                        <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{p.pointsGames ? (p.points / p.pointsGames).toFixed(1) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Pts counts only baskets where you said who scored. PPG divides by Pts GP: the games they played where you did that.</p>
            </section>
            <section aria-label="Fives" className="overflow-x-auto">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Fives</h3>
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-2 text-left">Five</th>
                    {COLS.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-right">
                        <button
                          type="button"
                          className="inline-flex items-center gap-0.5 font-semibold uppercase hover:text-foreground"
                          onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : true }))}
                        >
                          {c.label}
                          {sort.key === c.key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {fives.slice(0, 25).map((f: FiveLine) => (
                    <tr key={f.key} className="border-b last:border-0">
                      <td className="py-1.5 pr-2">{f.ids.map(nameOf).sort().join(", ")}</td>
                      <td className={`px-2 py-1.5 text-right font-bold tabular-nums ${f.plusMinus > 0 ? "text-green-700 dark:text-green-400" : f.plusMinus < 0 ? "text-red-700 dark:text-red-400" : ""}`}>
                        {signed(f.plusMinus)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtMinutes(f.seconds)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{f.pointsFor}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{f.pointsAgainst}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{f.games}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {fives.length > 25 && <p className="mt-1 text-xs text-muted-foreground">Showing the top 25 of {fives.length} groups.</p>}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
