// Lineup suggestions from plus/minus (coach-only, like all +/-).
//
// From the tracked games' logs (what actually happened on the court display),
// suggest a closing five: the five-player groups with the best +/-, but only
// once they've played enough together to mean something. A suggestion is only
// shown with its numbers; the coach accepts it (setFlexIds) or not, and
// nothing here changes the rotation or anyone's minutes.
//
// AJ's rules (2026-12-06):
//   - A five is shown at 12 minutes together, in 2 games, at +3 or better.
//   - "Solid" needs 25 minutes, 3 games and a +/- beyond ordinary luck.
//   - One five is called better than another only when the gap is bigger
//     than luck; otherwise there is "no clear best" and both are shown.
//   - The closing five is about winning: nothing is skipped or reordered for
//     minutes. Each player's minutes are carried as information only.
//   - Only fives whose players are all here count. Nobody is swapped into a
//     five while keeping the five's numbers.
//   - When no five qualifies, a five is built from pairs (strictly), and
//     labelled as that. Per-player +/- is never used.
//
// Pure functions, tested in test/basketball-suggest.test.ts.

import { lineupStats, type FiveLine, type GameLog } from "./basketball-lineups.ts";
import { asCourtSpot, placeFive, type OutOfRange } from "./basketball-placement.ts";
import type { CourtSpot } from "./basketball-rotation.ts";

/** A five is shown at this much time together… */
export const FIVE_MIN_SEC = 12 * 60;
/** …in this many games… */
export const FIVE_MIN_GAMES = 2;
/** …at this +/- or better. */
export const FIVE_MIN_PLUS_MINUS = 3;
/** "Solid" needs this much time together… */
export const SOLID_MIN_SEC = 25 * 60;
/** …in this many games (and a +/- beyond luck). */
export const SOLID_MIN_GAMES = 3;
/** A pair counts at this much time together… */
export const PAIR_MIN_SEC = 20 * 60;
/** …in this many games. */
export const PAIR_MIN_GAMES = 2;
/** A five built from pairs needs this many of its 10 pairs to count. */
export const PAIRS_NEEDED = 8;
/** Neutral minutes added to every group before ranking, so a short hot streak can't win. */
const NEUTRAL_MIN = 10;
/** At most this many candidates are returned. */
const MAX_CANDIDATES = 3;

export interface PairLine {
  key: string;
  ids: [string, string];
  seconds: number;
  pointsFor: number;
  pointsAgainst: number;
  plusMinus: number;
  games: number;
}

const keyOf = (ids: string[]) => [...ids].sort().join(",");

function pairsOf(ids: string[]): [string, string][] {
  const sorted = [...new Set(ids)].sort();
  const out: [string, string][] = [];
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) out.push([sorted[i], sorted[j]]);
  return out;
}

/**
 * Every pair of players: their time on court together, the points for and
 * against in that time, and the games they shared the floor in. Counted the
 * same way as lineupStats counts fives (a taken-back basket counts for nothing).
 */
export function pairStats(games: GameLog[]): PairLine[] {
  const pairs = new Map<string, Omit<PairLine, "games" | "plusMinus"> & { gameIds: Set<number> }>();
  const pair = (ids: [string, string], gameId: number) => {
    const key = ids.join(",");
    let line = pairs.get(key);
    if (!line) {
      line = { key, ids, seconds: 0, pointsFor: 0, pointsAgainst: 0, gameIds: new Set() };
      pairs.set(key, line);
    }
    line.gameIds.add(gameId);
    return line;
  };
  for (const game of games) {
    const lineups = game.events.filter((e): e is Extract<typeof e, { kind: "lineup" }> => e.kind === "lineup").sort((a, b) => a.at - b.at);
    lineups.forEach((l, i) => {
      const end = i + 1 < lineups.length ? lineups[i + 1].at : Math.max(l.at, game.gameSec);
      const sec = Math.max(0, end - l.at);
      for (const ids of pairsOf(l.on)) pair(ids, game.gameId).seconds += sec;
    });
    for (const e of game.events) {
      if (e.kind === "lineup" || e.pts === 0) continue;
      for (const ids of pairsOf(e.on)) {
        const line = pair(ids, game.gameId);
        if (e.team === "us") line.pointsFor += e.pts;
        else line.pointsAgainst += e.pts;
      }
    }
  }
  return [...pairs.values()].map(({ gameIds, ...p }) => ({ ...p, plusMinus: p.pointsFor - p.pointsAgainst, games: gameIds.size }));
}

/**
 * How big a +/- swing is ordinary luck over this many points (scored by both
 * teams while the group was on): about 1.5 × the square root. ±11 at 55
 * points, ±5 at 12.
 */
export function luckMargin(points: number): number {
  return 1.5 * Math.sqrt(Math.max(0, points));
}

/** The ranking score: +/- per 10 minutes after adding 10 neutral minutes. Only for ordering; the coach sees the real numbers. */
function cautiousScore(plusMinus: number, seconds: number): number {
  return (plusMinus * 10) / (seconds / 60 + NEUTRAL_MIN);
}

/** +/- per 10 minutes, to one decimal (0 with no time together). */
function per10Of(plusMinus: number, seconds: number): number {
  return seconds > 0 ? Math.round((plusMinus / (seconds / 600)) * 10) / 10 : 0;
}

export interface SuggestedMinutes {
  id: string;
  playedSec: number;
  targetSec: number;
}

/** A group's numbers, as shown to the coach. */
export interface GroupNumbers {
  /** These five together. */
  plusMinus: number;
  pointsFor: number;
  pointsAgainst: number;
  /** Time on court together, in seconds (can be 0 for a five built from pairs). */
  seconds: number;
  /** Games they were on court together in. */
  games: number;
  /** +/- per 10 minutes, to one decimal: the real figure, not the ranking score. */
  per10: number;
  /** How big a +/- swing is ordinary luck over the points they've seen, in points. */
  luck: number;
  /** Their +/- is beyond that luck. */
  clear: boolean;
}

export interface SuggestedFive extends GroupNumbers {
  /** The five, guards first when roles are given (otherwise by id). */
  ids: string[];
  /** "five": these five have played together enough. "pairs": built from pairs who have. */
  basis: "five" | "pairs";
  /** "solid": 25 minutes, 3 games and beyond luck. Otherwise an early read. */
  confidence: "early" | "solid";
  /** Only for a five built from pairs: how many of its 10 pairs count, and those pairs' totals. */
  pairs?: { counted: number; plusMinus: number; seconds: number };
  /** Each player's minutes in this game, when given: information only, never used to choose. */
  minutes?: SuggestedMinutes[];
  /**
   * Only when home spots are given and someone in the five has one: where
   * each of the five would stand (the same placement the court uses when the
   * five is accepted), and who would be more than a step from home. Like the
   * minutes, information only: it never drops or reorders a five.
   */
  spots?: { spot: CourtSpot; id: string }[];
  outOfRange?: OutOfRange[];
}

export interface FiveSuggestion {
  purpose: "closing";
  /**
   * "ok": the first candidate is the suggestion: it's the only one, or it's
   *   better beyond luck than every other candidate shown. (Fives built from
   *   pairs are always "ok": see suggestClosingFive.)
   * "no-clear-best": the candidates can't be told apart beyond luck; show them all.
   * "cannot-compare": there are tracked games, but no five of the players here
   *   (as a five or from pairs) has played together enough.
   * "not-enough-games": fewer than 2 tracked games.
   */
  status: "ok" | "no-clear-best" | "cannot-compare" | "not-enough-games";
  /** Up to 3, best first. Empty unless the status is "ok" or "no-clear-best". */
  candidates: SuggestedFive[];
  /**
   * Could a mixed five (one that isn't a qualifying five already) be judged
   * from pairs among the players here? False when the team mostly plays set
   * fives: "mixed fives haven't played together enough to compare".
   */
  mixedComparable: boolean;
  /** The best five on record, when it's better than anything here but someone in it isn't here. */
  skipped?: GroupNumbers & { ids: string[]; missingIds: string[] };
  /** The five planned for that spot now (when given), with the same numbers, for a side-by-side. */
  current?: GroupNumbers & { ids: string[] };
}

export interface SuggestInput {
  /** The tracked games' logs (GET /api/basketball-lineups). */
  games: GameLog[];
  /** Who's here: in this game and not taken out. */
  availableIds: string[];
  /** Guard or front, per player: orders the five, and keeps a five built from pairs to the spots. */
  roles?: Record<string, "guard" | "front" | undefined>;
  /** Guard and front spots on court (Settings). Used only with roles. */
  guardSpots?: number;
  frontSpots?: number;
  /** Each player's minutes so far and target in this game: carried on the candidates as information. */
  minutes?: Record<string, { playedSec: number; targetSec: number }>;
  /** The five planned for the close now, for a side-by-side. */
  currentIds?: string[];
  /**
   * Home spots for this game (lib/basketball-live.ts homeIn: the coach's
   * placement, else the player's own). Carried on the candidates as
   * information; with none, nothing changes.
   */
  homes?: Record<string, CourtSpot | null | undefined>;
  /** Each group's spots by role key (groupsFor), so a player with no home spot counts as fine anywhere in their group. */
  groupSpots?: Record<string, CourtSpot[]>;
}

function numbers(line: Pick<FiveLine, "plusMinus" | "pointsFor" | "pointsAgainst" | "seconds" | "games">): GroupNumbers {
  const luck = luckMargin(line.pointsFor + line.pointsAgainst);
  return {
    plusMinus: line.plusMinus,
    pointsFor: line.pointsFor,
    pointsAgainst: line.pointsAgainst,
    seconds: line.seconds,
    games: line.games,
    per10: per10Of(line.plusMinus, line.seconds),
    luck: Math.round(luck * 10) / 10,
    clear: Math.abs(line.plusMinus) > luck,
  };
}

const EMPTY = { plusMinus: 0, pointsFor: 0, pointsAgainst: 0, seconds: 0, games: 0 };

function qualifies(f: FiveLine): boolean {
  // Five different players: a logged lineup with someone twice isn't a five.
  if (f.ids.length !== 5 || new Set(f.ids).size !== 5) return false;
  return f.seconds >= FIVE_MIN_SEC && f.games >= FIVE_MIN_GAMES && f.plusMinus >= FIVE_MIN_PLUS_MINUS;
}

/**
 * Is `a` better than `b` beyond luck? Their gap in +/- per minute has to be
 * bigger than both luck margins (per minute) put together.
 */
export function clearlyBetter(a: GroupNumbers, b: GroupNumbers): boolean {
  if (a.seconds <= 0 || b.seconds <= 0) return false;
  const gap = a.plusMinus / a.seconds - b.plusMinus / b.seconds;
  return gap > luckMargin(a.pointsFor + a.pointsAgainst) / a.seconds + luckMargin(b.pointsFor + b.pointsAgainst) / b.seconds;
}

function combos(ids: string[], k: number): string[][] {
  if (k === 0) return [[]];
  const out: string[][] = [];
  ids.forEach((id, i) => {
    for (const rest of combos(ids.slice(i + 1), k - 1)) out.push([id, ...rest]);
  });
  return out;
}

/** Suggest a closing five from the tracked games, among the players here. */
export function suggestClosingFive(input: SuggestInput): FiveSuggestion {
  const available = [...new Set(input.availableIds)];
  const here = new Set(available);
  const { fives } = lineupStats(input.games);
  const byKey = new Map(fives.map((f) => [f.key, f]));
  const role = (id: string) => input.roles?.[id];
  const ordered = (ids: string[]) =>
    [...ids].sort((a, b) => Number(role(b) === "guard") - Number(role(a) === "guard") || a.localeCompare(b));
  const minutesOf = (ids: string[]): Pick<SuggestedFive, "minutes"> =>
    input.minutes ? { minutes: ids.map((id) => ({ id, playedSec: input.minutes![id]?.playedSec ?? 0, targetSec: input.minutes![id]?.targetSec ?? 0 })) } : {};
  // Where the five would stand under the home-spot rule, and who'd be out of range: information only.
  const placedOf = (ids: string[]): Pick<SuggestedFive, "spots" | "outOfRange"> => {
    if (!input.homes || !ids.some((id) => asCourtSpot(input.homes![id]) !== null)) return {};
    const placed = placeFive({ players: ids.map((id) => ({ id, home: asCourtSpot(input.homes![id]), groupSpots: input.groupSpots?.[role(id) ?? ""] })) });
    return {
      spots: placed.spots.flatMap((x) => (x.spot ? [{ spot: x.spot, id: x.id }] : [])),
      outOfRange: placed.outOfRange,
    };
  };
  const current =
    input.currentIds && new Set(input.currentIds).size === 5
      ? { current: { ids: ordered(input.currentIds), ...numbers(byKey.get(keyOf(input.currentIds)) ?? EMPTY) } }
      : {};
  const score = (f: Pick<FiveLine, "plusMinus" | "seconds">) => cautiousScore(f.plusMinus, f.seconds);
  const byScore = (a: FiveLine, b: FiveLine) => score(b) - score(a) || b.seconds - a.seconds || a.key.localeCompare(b.key);

  // Fives that have played together enough, best first: all on record, and those all here.
  const onRecord = fives.filter(qualifies).sort(byScore);
  const allHere = onRecord.filter((f) => f.ids.every((id) => here.has(id)));

  // A five built from pairs, among the players here.
  const pairLines = new Map(pairStats(input.games).map((p) => [p.key, p]));
  const counts = (p: PairLine | undefined): p is PairLine => !!p && p.seconds >= PAIR_MIN_SEC && p.games >= PAIR_MIN_GAMES;
  const fromPairs = (): SuggestedFive[] => {
    let groups = combos([...available].sort(), 5);
    if (input.roles && input.guardSpots != null && input.frontSpots != null) {
      const fits = groups.filter((g) => g.filter((id) => role(id) === "guard").length === input.guardSpots && g.filter((id) => role(id) === "front").length === input.frontSpots);
      // Deliberate: when the players here can't fill the guard and front spots
      // as set (short of guards today), any five is allowed, as on court that
      // day. When at least one five fits the spots, only fives that fit count.
      if (fits.length > 0) groups = fits;
    }
    const built: { ids: string[]; counted: number; plusMinus: number; seconds: number; total: number }[] = [];
    for (const ids of groups) {
      const mine = pairsOf(ids).map((p) => pairLines.get(p.join(","))).filter(counts);
      if (mine.length < PAIRS_NEEDED) continue;
      const plusMinus = mine.reduce((n, p) => n + p.plusMinus, 0);
      const total = mine.reduce((n, p) => n + cautiousScore(p.plusMinus, p.seconds), 0);
      if (total <= 0 || plusMinus <= 0) continue;
      built.push({ ids, counted: mine.length, plusMinus, seconds: mine.reduce((n, p) => n + p.seconds, 0), total });
    }
    built.sort((a, b) => b.total - a.total || b.counted - a.counted || keyOf(a.ids).localeCompare(keyOf(b.ids)));
    return built.slice(0, MAX_CANDIDATES).map((b) => ({
      ids: ordered(b.ids),
      basis: "pairs" as const,
      confidence: "early" as const,
      ...numbers(byKey.get(keyOf(b.ids)) ?? EMPTY),
      // The five's own +/- isn't the evidence here, so it's never "clear".
      clear: false,
      pairs: { counted: b.counted, plusMinus: b.plusMinus, seconds: b.seconds },
      ...minutesOf(ordered(b.ids)),
      ...placedOf(ordered(b.ids)),
    }));
  };
  const built = fromPairs();
  // Mixed fives: is there one from pairs that isn't simply a five that qualifies already?
  const mixedComparable = built.some((b) => !onRecord.some((f) => f.key === keyOf(b.ids)));

  // The best five on record, when someone in it isn't here and it's better than anything here.
  const best = onRecord[0];
  const skipped =
    best && best.ids.some((id) => !here.has(id)) && (allHere.length === 0 || score(best) > score(allHere[0]))
      ? { skipped: { ids: ordered(best.ids), ...numbers(best), missingIds: best.ids.filter((id) => !here.has(id)) } }
      : {};

  const tracked = input.games.filter((g) => g.events.some((e) => e.kind === "lineup" && e.on.length === 5 && new Set(e.on).size === 5)).length;
  const base = { purpose: "closing" as const, mixedComparable, ...skipped, ...current };
  if (tracked < FIVE_MIN_GAMES) return { ...base, status: "not-enough-games", candidates: [], mixedComparable: false };

  if (allHere.length > 0) {
    const candidates: SuggestedFive[] = allHere.slice(0, MAX_CANDIDATES).map((f) => {
      const n = numbers(f);
      const ids = ordered(f.ids);
      return {
        ids,
        basis: "five",
        confidence: f.seconds >= SOLID_MIN_SEC && f.games >= SOLID_MIN_GAMES && n.clear ? "solid" : "early",
        ...n,
        ...minutesOf(ids),
        ...placedOf(ids),
      };
    });
    // "ok" only when the first is better beyond luck than every other one shown,
    // not just the second: a short-lived five further down can be too close to call.
    const clearBest = candidates.slice(1).every((c) => clearlyBetter(candidates[0], c));
    return { ...base, status: clearBest ? "ok" : "no-clear-best", candidates };
  }
  // Deliberate: fives built from pairs always come back as "ok", with up to 3
  // listed best first. They share most of their pairs, so there's no honest
  // luck test between them; instead every one is marked basis "pairs" and
  // confidence "early" (never "clear"), and the others are there as alternatives.
  if (built.length > 0) return { ...base, status: "ok", candidates: built };
  return { ...base, status: "cannot-compare", candidates: [] };
}
