// Plus/minus by lineup (Statistics → Lineups, coach-only): from each game's
// court display log, the points for and against while each five-player
// group was on court, how long they played together, and each player's +/-.
// Pure functions, tested in test/basketball-lineups.test.ts.

import { basketsFrom } from "@workspace/scoring/basketball";

export interface LogScore {
  kind?: "score";
  team: "us" | "them";
  pts: number;
  half?: number;
  at: number;
  on: string[];
  /** Our player who scored, when the scorer said. */
  by?: string;
}

export interface LogLineup {
  kind: "lineup";
  at: number;
  on: string[];
}

export type LogEvent = LogScore | LogLineup;

export interface GameLog {
  gameId: number;
  /** Game length in seconds (end of the last lineup's time). */
  gameSec: number;
  events: LogEvent[];
}

export interface FiveLine {
  key: string;
  ids: string[];
  seconds: number;
  pointsFor: number;
  pointsAgainst: number;
  plusMinus: number;
  games: number;
}

export interface PlayerPlusMinus {
  id: string;
  plusMinus: number;
  pointsFor: number;
  pointsAgainst: number;
  /** Seconds on court, from the lineup changes. */
  seconds: number;
  /** Games they were on court in. */
  games: number;
  /** Points they scored (baskets credited to them, minus-button corrections taken off). */
  points: number;
  /**
   * Games they played in where points were kept (at least one of our baskets
   * credited to someone): what points per game divides by.
   */
  pointsGames: number;
}

const keyOf = (ids: string[]) => [...ids].sort().join(",");

export function lineupStats(games: GameLog[]): { fives: FiveLine[]; players: PlayerPlusMinus[] } {
  const fives = new Map<string, FiveLine & { gameIds: Set<number> }>();
  const players = new Map<string, Omit<PlayerPlusMinus, "games" | "pointsGames"> & { gameIds: Set<number> }>();
  const keptGames = new Set<number>();
  const player = (id: string) => {
    let p = players.get(id);
    if (!p) {
      p = { id, plusMinus: 0, pointsFor: 0, pointsAgainst: 0, seconds: 0, points: 0, gameIds: new Set() };
      players.set(id, p);
    }
    return p;
  };
  const five = (ids: string[], gameId: number) => {
    const key = keyOf(ids);
    let line = fives.get(key);
    if (!line) {
      line = { key, ids: [...ids].sort(), seconds: 0, pointsFor: 0, pointsAgainst: 0, plusMinus: 0, games: 0, gameIds: new Set() };
      fives.set(key, line);
    }
    line.gameIds.add(gameId);
    return line;
  };
  for (const game of games) {
    const lineups = game.events.filter((e): e is LogLineup => e.kind === "lineup").sort((a, b) => a.at - b.at);
    lineups.forEach((l, i) => {
      const end = i + 1 < lineups.length ? lineups[i + 1].at : Math.max(l.at, game.gameSec);
      const sec = Math.max(0, end - l.at);
      for (const id of l.on) {
        const p = player(id);
        p.seconds += sec;
        p.gameIds.add(game.gameId);
      }
      if (l.on.length !== 5) return;
      five(l.on, game.gameId).seconds += sec;
    });
    const scores = game.events.filter((e): e is LogScore => e.kind !== "lineup");
    for (const b of basketsFrom(scores.map((e) => ({ ...e, half: e.half ?? 1 })))) {
      if (!b.by) continue;
      player(b.by).points += b.pts;
      keptGames.add(game.gameId);
    }
    for (const e of game.events) {
      if (e.kind === "lineup" || e.pts === 0) continue; // 0: a basket taken back
      const forUs = e.team === "us" ? e.pts : 0;
      const against = e.team === "them" ? e.pts : 0;
      if (e.on.length === 5) {
        const line = five(e.on, game.gameId);
        line.pointsFor += forUs;
        line.pointsAgainst += against;
      }
      for (const id of e.on) {
        const p = player(id);
        p.pointsFor += forUs;
        p.pointsAgainst += against;
        p.plusMinus = p.pointsFor - p.pointsAgainst;
        p.gameIds.add(game.gameId);
      }
    }
  }
  return {
    fives: [...fives.values()].map(({ gameIds, ...line }) => ({ ...line, games: gameIds.size, plusMinus: line.pointsFor - line.pointsAgainst })),
    players: [...players.values()].map(({ gameIds, ...p }) => ({
      ...p,
      games: gameIds.size,
      pointsGames: [...gameIds].filter((id) => keptGames.has(id)).length,
    })),
  };
}
