import { z } from "zod";
import { basketsFrom, type Basket } from "@workspace/scoring/basketball";

/**
 * The basketball scoreboard families follow along on (routes/watch.ts), built
 * from the court display's live game. Everything is written out field by
 * field: the live game also holds lineups, minutes, plus/minus inputs and
 * who's out, and none of that belongs on a page anyone can open.
 */

/** The parts of the live game this reads. Anything odd in one part only blanks that part. */
const byPeriod = z.record(z.string(), z.number()).catch({});
const LiveZ = z.object({
  updatedAt: z.date(),
  phase: z.enum(["pregame", "live", "halftime", "final"]).catch("pregame"),
  /** The period, counting overtimes after the last one. */
  half: z.number().int().min(1).max(20).catch(1),
  /** Seconds left as of `runningSince`. */
  clockSec: z.number().min(0).catch(0),
  /** Wall-clock ms when the clock was last started; null while stopped. */
  runningSince: z.number().nullable().catch(null),
  score: z.object({ us: z.number(), them: z.number() }).catch({ us: 0, them: 0 }),
  scoreLog: z
    .array(
      z
        .object({ team: z.enum(["us", "them"]), pts: z.number().int(), half: z.number().int().min(1), at: z.number().min(0), by: z.string().nullish().catch(null) })
        .nullable()
        .catch(null),
    )
    .catch([]),
  teamFouls: byPeriod,
  oppFouls: byPeriod,
  timeoutBy: z.enum(["us", "them"]).nullable().catch(null),
  halfMinutes: z.number().positive().catch(20),
  periods: z.literal(4).or(z.literal(2)).catch(2),
  overtimes: z.array(z.number().positive()).catch([]),
  /** The team's bonus numbers when it saved its own (court display: settings.bonus). */
  bonus: z
    .object({ oneAndOne: z.number().int().min(1), double: z.number().int().min(2), quarter: z.number().int().min(1) })
    .refine((b) => b.double > b.oneAndOne)
    .nullable()
    .catch(null),
});

/** Points by period, from the whole scoring log. Only our players who have scored are in it. */
export interface BoxScore {
  /** "1st", "Q1", "OT", …; empty when the log doesn't add up to the score shown (a result fixed by hand), and then every `by` is too. */
  periods: string[];
  /** null: not played yet. */
  us: { by: (number | null)[]; total: number };
  them: { by: (number | null)[]; total: number };
  /** Most points first. */
  scorers: { name: string; by: number[]; total: number }[];
  /** Our points with no scorer picked. */
  uncredited: { by: number[]; total: number } | null;
}

export interface BasketballScoreboard {
  sport: "basketball";
  status: "upcoming" | "live" | "break" | "final" | "cancelled";
  /** "2nd half", "Halftime", "End of Q1", "Final", … */
  statusLabel: string;
  score: { us: number; them: number } | null;
  period: { number: number; label: string; overtime: boolean } | null;
  /** As of `serverTime`; while running, the page counts down from it. */
  clock: { seconds: number; running: boolean } | null;
  timeout: "us" | "them" | null;
  /** Team fouls this period. */
  fouls: { us: number; them: number } | null;
  /** Who shoots free throws off the other team's fouls: "Bonus", "Double bonus". */
  bonus: { us: string | null; them: string | null } | null;
  /** Newest first; `clock` is seconds left in that period, us/them the score after it. */
  recent: { id: number; team: "us" | "them"; points: number; period: string; clock: number; us: number; them: number; by: string | null }[];
  /** Our points by player, most first. */
  scorers: { name: string; points: number }[];
  box: BoxScore | null;
  /** The last change from the court display. */
  updatedAt: string | null;
  serverTime: string;
}

const RECENT = 30;

function periodLabel(period: number, periods: number): string {
  if (period > periods) return period - periods > 1 ? `OT${period - periods}` : "OT";
  if (periods === 4) return `Q${period}`;
  return period === 1 ? "1st half" : "2nd half";
}

function breakLabel(period: number, periods: number): string {
  if (period >= periods) return "Overtime next";
  return period === periods / 2 ? "Halftime" : `End of ${periodLabel(period, periods)}`;
}

type BonusRule = { oneAndOne: number; double: number; quarter: number };
/** Same numbers as the court display: the team's own, else 7 and 10 a half, 5 a quarter. */
export function bonusFrom(otherTeamsFouls: number, periods: number, rule: BonusRule | null = null): string | null {
  const r = rule ?? { oneAndOne: 7, double: 10, quarter: 5 };
  if (periods === 4) return otherTeamsFouls >= r.quarter ? "Bonus" : null;
  return otherTeamsFouls >= r.double ? "Double bonus" : otherTeamsFouls >= r.oneAndOne ? "Bonus" : null;
}

export interface FamilyPlayer {
  id: number;
  name: string;
  firstName: string;
  lastName: string;
  number: number | null;
}

/**
 * How families see each player: first name, plus a last initial when two share
 * one (and the number if that matches too). A last name never goes out.
 */
export function familyLabels(players: FamilyPlayer[]): (id: string) => string {
  const people = players.map((p) => {
    let first = p.firstName.trim();
    let last = p.lastName.trim();
    // Older or quickly typed names are all in one field ("Luke Smith", "Smith, Luke").
    if (!last) {
      const typed = first || p.name.trim();
      const [before, after] = typed.split(",").map((x) => x.trim());
      const words = (after ? `${after} ${before}` : before).split(/\s+/);
      first = words[0];
      last = words.length > 1 ? words[words.length - 1] : "";
    }
    const number = p.number != null ? `#${p.number}` : "";
    return { id: String(p.id), number, first, initial: last ? `${first} ${[...last][0].toUpperCase()}` : first };
  });
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const labels = new Map(
    people.map((p) => {
      const others = people.filter((o) => o !== p);
      let label = p.number;
      if (p.first) {
        label = p.first;
        if (others.some((o) => same(o.first, p.first))) label = p.initial;
        if (others.some((o) => same(o.initial, p.initial)) && p.number) label = `${p.initial} ${p.number}`;
      }
      return [p.id, label || "A player"];
    }),
  );
  return (id) => labels.get(id) ?? "A player";
}

function boxScore(score: { us: number; them: number }, baskets: Basket[], reached: number, periods: number, playerLabel: (id: string) => string): BoxScore {
  const played = Math.max(reached, ...baskets.map((b) => b.half));
  const columns = Array.from({ length: Math.max(periods, played) }, (_, i) => i + 1);
  const row = (of: Basket[]) => ({ by: columns.map((p) => sum(of.filter((b) => b.half === p))), total: sum(of) });
  const ours = baskets.filter((b) => b.team === "us");
  const theirs = baskets.filter((b) => b.team === "them");
  const addsUp = sum(ours) === score.us && sum(theirs) === score.them;
  const team = (of: Basket[], total: number) => ({ by: row(of).by.map((n, i) => (i < played ? n : null)), total });
  const box: BoxScore = {
    periods: columns.map((p) => (p > periods || periods === 4 ? periodLabel(p, periods) : p === 1 ? "1st" : "2nd")),
    us: team(ours, score.us),
    them: team(theirs, score.them),
    scorers: [...new Set(ours.flatMap((b) => b.by ?? []))]
      .map((id) => ({ name: playerLabel(id), ...row(ours.filter((b) => b.by === id)) }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    uncredited: null,
  };
  const credited = box.scorers.reduce((n, p) => n + p.total, 0);
  if (score.us > credited) box.uncredited = { by: row(ours.filter((b) => !b.by)).by, total: score.us - credited };
  if (addsUp) return box;
  const none = <T extends { by: unknown[] }>(x: T) => ({ ...x, by: [] });
  return { periods: [], us: none(box.us), them: none(box.them), scorers: box.scorers.map(none), uncredited: box.uncredited && none(box.uncredited) };
}

const sum = (baskets: Basket[]) => baskets.reduce((n, b) => n + b.pts, 0);

export function basketballScoreboard(
  game: { status: string; us: number | null; them: number | null },
  raw: ({ updatedAt: Date } & Record<string, unknown>) | null,
  now: Date,
  playerLabel: (id: string) => string = () => "A player",
): BasketballScoreboard {
  const serverTime = now.toISOString();
  const saved = game.status === "completed" && game.us !== null && game.them !== null ? { us: game.us, them: game.them } : null;
  const empty: BasketballScoreboard = {
    sport: "basketball",
    status: "upcoming",
    statusLabel: "Not started",
    score: null,
    period: null,
    clock: null,
    timeout: null,
    fouls: null,
    bonus: null,
    recent: [],
    scorers: [],
    box: null,
    updatedAt: null,
    serverTime,
  };
  if (game.status === "cancelled") return { ...empty, status: "cancelled", statusLabel: "Cancelled" };
  const parsed = raw ? LiveZ.safeParse(raw) : null;
  if (!parsed?.success) return saved || game.status === "completed" ? { ...empty, status: "final", statusLabel: "Final", score: saved } : empty;

  const live = parsed.data;
  const { periods } = live;
  // How long a period is, and the game seconds played by the end of it.
  const lengthOf = (p: number) => (p <= periods ? live.halfMinutes : live.overtimes[p - periods - 1] ?? 0) * 60;
  const endOf = (p: number) => Array.from({ length: p }, (_, i) => lengthOf(i + 1)).reduce((a, b) => a + b, 0);

  const total = { us: 0, them: 0 };
  // A dropped entry keeps its place, so the ids still match the court display's.
  const baskets = basketsFrom(live.scoreLog.map((e) => e ?? { team: "us", pts: 0, half: 1, at: 0 }));
  const box = boxScore(saved ?? live.score, baskets, live.phase === "pregame" ? 0 : live.half, periods, playerLabel);
  const scorers = box.scorers.map((p) => ({ name: p.name, points: p.total }));
  const recent = baskets
    .map((b) => {
      total[b.team] += b.pts;
      const clock = Math.max(0, Math.min(lengthOf(b.half), endOf(b.half) - b.at));
      return { id: b.id, team: b.team, points: b.pts, period: periodLabel(b.half, periods), clock: Math.round(clock), ...total, by: b.by ? playerLabel(b.by) : null };
    })
    .slice(-RECENT)
    .reverse();
  const updatedAt = live.updatedAt.toISOString();

  // The coach's saved result is the final, whatever the court display was left at.
  if (game.status === "completed" || live.phase === "final") {
    const overtime = live.phase === "final" && live.half > periods;
    return { ...empty, status: "final", statusLabel: overtime ? `Final (${periodLabel(live.half, periods)})` : "Final", score: saved ?? live.score, recent, scorers, box, updatedAt };
  }
  if (live.phase === "pregame") {
    return { ...empty, score: live.score.us || live.score.them ? live.score : null, recent, scorers, box, updatedAt };
  }

  const period = { number: live.half, label: periodLabel(live.half, periods), overtime: live.half > periods };
  if (live.phase === "halftime") {
    return { ...empty, status: "break", statusLabel: breakLabel(live.half, periods), score: live.score, period, recent, scorers, box, updatedAt };
  }
  // Count the clock down to now. At zero it waits for the court display to say
  // the period is over: if the gym lost its connection, the clock may have stopped.
  const ran = live.runningSince === null ? 0 : Math.max(0, (now.getTime() - live.runningSince) / 1000);
  const seconds = Math.max(0, live.clockSec - ran);
  // Fouls carry into overtime from the last period.
  const key = String(Math.min(live.half, periods));
  const fouls = { us: live.teamFouls[key] ?? 0, them: live.oppFouls[key] ?? 0 };
  return {
    ...empty,
    status: "live",
    statusLabel: period.label,
    score: live.score,
    period,
    clock: { seconds: Math.round(seconds * 10) / 10, running: live.runningSince !== null && seconds > 0 },
    timeout: live.runningSince === null ? live.timeoutBy : null,
    fouls,
    bonus: { us: bonusFrom(fouls.them, periods, live.bonus), them: bonusFrom(fouls.us, periods, live.bonus) },
    recent,
    scorers,
    box,
    updatedAt,
  };
}

/**
 * What families call a player on the season page. Show names off (the
 * default): their number, or "A player". On: first names, as on a game's
 * own link. A last name never goes out either way.
 */
export function seasonLabels(showNames: boolean) {
  return (players: FamilyPlayer[]) => {
    if (showNames) return familyLabels(players);
    const numbers = new Map(players.map((p) => [String(p.id), p.number != null ? `#${p.number}` : "A player"]));
    return (id: string) => numbers.get(id) ?? "A player";
  };
}

/** A game this long past its start time is still the "next" game until it's played. */
const STARTS_LATE_MS = 3 * 60 * 60 * 1000;
/** How long a court display still counts as live after its last change: a gym that lost its connection. */
export const LIVE_FOR_MS = 6 * 60 * 60 * 1000;
/** How long a game that just ended stays up before the next one takes over. */
const FINAL_FOR_MS = 2 * 60 * 60 * 1000;
/** Only a game from today counts as just ended: not an old one whose stats a coach fixed. */
const SAME_DAY_MS = 12 * 60 * 60 * 1000;

export interface SeasonGame {
  id: number;
  gameDate: Date;
  status: string;
}

/** A game's court display, as far as the season page cares. */
export interface SeasonCourt {
  gameId: number;
  phase: unknown;
  updatedAt: Date;
}

/**
 * Which game the season page shows: the one live now (the most recently
 * changed, if a coach left two running); then one that ended in the last
 * couple of hours, so the final doesn't vanish at the buzzer; then the next
 * one; then the most recent. Cancelled games only when there's nothing else.
 */
export function pickSeasonGame<G extends SeasonGame>(games: G[], courts: SeasonCourt[], now: Date): G | null {
  const t = now.getTime();
  const byId = new Map(games.map((g) => [g.id, g]));
  const recent = [...courts].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const open = (g: G | undefined) => !!g && g.status !== "cancelled" && g.status !== "completed";
  const live = recent.find((c) => t - c.updatedAt.getTime() <= LIVE_FOR_MS && (c.phase === "live" || c.phase === "halftime") && open(byId.get(c.gameId)));
  if (live) return byId.get(live.gameId)!;
  const ended = recent.find((c) => {
    const g = byId.get(c.gameId);
    if (!g || g.status === "cancelled" || t - g.gameDate.getTime() > SAME_DAY_MS) return false;
    return t - c.updatedAt.getTime() <= FINAL_FOR_MS && (c.phase === "final" || g.status === "completed");
  });
  if (ended) return byId.get(ended.gameId)!;
  const soon = games
    .filter((g) => open(g) && g.gameDate.getTime() >= t - STARTS_LATE_MS)
    .sort((a, b) => a.gameDate.getTime() - b.gameDate.getTime())[0];
  if (soon) return soon;
  const latest = (of: G[]) => of.filter((g) => g.gameDate.getTime() <= t).sort((a, b) => b.gameDate.getTime() - a.gameDate.getTime())[0];
  return latest(games.filter((g) => g.status !== "cancelled")) ?? latest(games) ?? null;
}
