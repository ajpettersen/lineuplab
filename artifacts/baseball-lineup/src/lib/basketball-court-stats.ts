// The court display's Stats tab (coaches only): each player's minutes per
// game, +/- and points per game, then the best five-player groups. Built on
// lib/basketball-lineups.ts. Pure functions, tested in test/basketball-court-stats.test.ts.

import type { FiveLine, GameLog, PlayerPlusMinus } from "./basketball-lineups.ts";

export type StatsScope = "game" | "season";
export type StatSort = "mpg" | "plusMinus" | "ppg";

export interface StatRow {
  id: string;
  /** Seconds per game played (this game: seconds played). */
  perGameSec: number;
  plusMinus: number;
  /** Points per game where the scorer was said; null when never said. */
  ppg: number | null;
  games: number;
}

/** The season's saved games with this game's log in place of its saved copy (the device's is newer). */
export function withThisGame(saved: GameLog[], live: GameLog | null): GameLog[] {
  if (!live) return saved;
  return [...saved.filter((g) => g.gameId !== live.gameId), live];
}

/** One row per player who played or scored, most minutes per game first (or by `sort`, high to low). */
export function statRows(players: PlayerPlusMinus[], sort: StatSort = "mpg"): StatRow[] {
  const rows = players
    .filter((p) => p.seconds > 0 || p.points > 0)
    .map((p) => ({
      id: p.id,
      perGameSec: p.games ? p.seconds / p.games : 0,
      plusMinus: p.plusMinus,
      ppg: p.pointsGames ? p.points / p.pointsGames : null,
      games: p.games,
    }));
  const value = (r: StatRow) => (sort === "mpg" ? r.perGameSec : sort === "plusMinus" ? r.plusMinus : r.ppg ?? -1);
  return rows.sort((a, b) => value(b) - value(a) || b.perGameSec - a.perGameSec || a.id.localeCompare(b.id));
}

/** Best fives: highest +/- first, then most time together. Groups under `minSec` together are left out. */
export function bestFives(fives: FiveLine[], minSec = 60): FiveLine[] {
  return fives
    .filter((f) => f.seconds >= minSec)
    .sort((a, b) => b.plusMinus - a.plusMinus || b.seconds - a.seconds || a.key.localeCompare(b.key));
}

/** "+3", "−2", "0". */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

/** Time on court as minutes and seconds, "12:30" or "0:12" (rounded to the second). */
export function minutesText(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
