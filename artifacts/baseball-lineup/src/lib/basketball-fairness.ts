// Fairness targets (Settings): how even playing time and starts should be,
// as a split between the player with the most and the player with the least.
// 60/40 means the least-played gets at least 40 for every 60 the most-played
// gets (two thirds as much). Time is compared as a share of the games each
// player was there for, so a missed game doesn't count against anyone.
//
// Pure functions (no React, no fetch), tested in test/basketball-fairness.test.ts.

/** The larger side of each split (60 = 60/40), or null = don't watch it. */
export interface FairnessRule {
  minutes: number | null;
  starts: number | null;
}

export const DEFAULT_FAIRNESS: FairnessRule = { minutes: 60, starts: 60 };
/** What Settings offers. Closer than 55/45 isn't possible with whole shifts. */
export const FAIRNESS_CHOICES = [55, 60, 65, 70, 75] as const;
/** Less than this short (per game) is just how the shifts fall. */
export const FAIRNESS_SLACK_SEC = 60;

export const splitText = (top: number) => `${top}/${100 - top}`;

/** One player's season: what they played and started, out of the games they were there for. */
export interface FairnessLine {
  id: string;
  seconds: number;
  availableSec: number;
  availableGames: number;
  starts: number;
}

export interface FairnessCheck {
  /** The actual split, e.g. [64, 36], or null with nothing to compare. */
  split: [number, number] | null;
  /** The most-played (or most-started) player and the least. */
  topId: string | null;
  lowId: string | null;
  /** Who is under the target, most behind first: seconds a game, or whole starts. */
  short: { id: string; by: number }[];
}

const NOTHING: FairnessCheck = { split: null, topId: null, lowId: null, short: [] };

function check(lines: { id: string; got: number; of: number }[], top: number, behind: (need: number, line: { id: string; of: number }) => number): FairnessCheck {
  const here = lines.filter((l) => l.of > 0);
  if (here.length < 2) return NOTHING;
  const rate = (l: { got: number; of: number }) => l.got / l.of;
  // Someone who was only there for a game or two doesn't set the bar for everyone.
  const most = Math.max(...here.map((l) => l.of));
  const best = here.filter((l) => l.of >= most / 2).reduce((a, b) => (rate(b) > rate(a) ? b : a));
  const low = here.reduce((a, b) => (rate(b) < rate(a) ? b : a));
  if (rate(best) <= 0) return NOTHING;
  const share = Math.min(50, Math.round((100 * rate(low)) / (rate(best) + rate(low))));
  const floor = (rate(best) * (100 - top)) / top;
  return {
    split: [100 - share, share],
    topId: best.id,
    lowId: low.id,
    short: here
      .map((l) => ({ id: l.id, by: behind(floor * l.of - l.got, l) }))
      .filter((x) => x.by > 0)
      .sort((a, b) => b.by - a.by),
  };
}

/** Season playing time against the target; `by` is seconds a game. Null when it isn't watched. */
export function minutesFairness(lines: FairnessLine[], rule: FairnessRule): FairnessCheck | null {
  if (rule.minutes === null) return null;
  const games = new Map(lines.map((l) => [l.id, l.availableGames]));
  return check(
    lines.map((l) => ({ id: l.id, got: l.seconds, of: l.availableSec })),
    rule.minutes,
    (need, l) => {
      const perGame = need / Math.max(1, games.get(l.id) ?? 1);
      return perGame >= FAIRNESS_SLACK_SEC ? Math.round(perGame) : 0;
    },
  );
}

/** Season starts against the target; `by` is whole starts (they can't be shared, so less than one is fine). */
export function startsFairness(lines: FairnessLine[], rule: FairnessRule): FairnessCheck | null {
  if (rule.starts === null) return null;
  return check(
    lines.map((l) => ({ id: l.id, got: l.starts, of: l.availableGames })),
    rule.starts,
    (need) => Math.floor(need + 1e-9),
  );
}

/** One game (planned or projected): everyone in it had the same game to play. */
export function gameFairness(playedSec: Record<string, number>, ids: string[], gameSec: number, rule: FairnessRule): FairnessCheck | null {
  return minutesFairness(ids.map((id) => ({ id, seconds: playedSec[id] ?? 0, availableSec: gameSec, availableGames: 1, starts: 0 })), rule);
}

/** Season lines from /api/basketball-season, leaving out one game (so it isn't counted twice). */
export function fairnessLines(
  players: { playerId: number; perGame: { gameId: number; seconds: number; started: boolean; available: boolean }[] }[],
  games: { gameId: number; gameSec: number }[],
  exceptGameId: number | null = null,
): FairnessLine[] {
  const length = new Map(games.map((g) => [g.gameId, g.gameSec]));
  return players.map((p) => {
    const played = p.perGame.filter((g) => g.gameId !== exceptGameId && g.available);
    return {
      id: String(p.playerId),
      seconds: played.reduce((n, g) => n + g.seconds, 0),
      availableSec: played.reduce((n, g) => n + (length.get(g.gameId) ?? 0), 0),
      availableGames: played.length,
      starts: played.filter((g) => g.started).length,
    };
  });
}

/** The season as it will stand after this game goes to plan. */
export function afterGame(lines: FairnessLine[], plannedSec: Record<string, number>, hereIds: string[], starterIds: string[], gameSec: number): FairnessLine[] {
  const known = new Set(lines.map((l) => l.id));
  const all = [...lines, ...hereIds.filter((id) => !known.has(id)).map((id) => ({ id, seconds: 0, availableSec: 0, availableGames: 0, starts: 0 }))];
  return all.map((l) =>
    hereIds.includes(l.id)
      ? {
          ...l,
          seconds: l.seconds + (plannedSec[l.id] ?? 0),
          availableSec: l.availableSec + gameSec,
          availableGames: l.availableGames + 1,
          starts: l.starts + (starterIds.includes(l.id) ? 1 : 0),
        }
      : l,
  );
}
