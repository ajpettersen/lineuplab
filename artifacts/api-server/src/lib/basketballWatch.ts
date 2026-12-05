import { z } from "zod";
import { basketsFrom } from "@workspace/scoring/basketball";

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
});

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

/** Same numbers as the court display: 7 and 10 a half, 5 a quarter. */
function bonusFrom(otherTeamsFouls: number, periods: number): string | null {
  if (periods === 4) return otherTeamsFouls >= 5 ? "Bonus" : null;
  return otherTeamsFouls >= 10 ? "Double bonus" : otherTeamsFouls >= 7 ? "Bonus" : null;
}

interface FamilyPlayer {
  id: number;
  name: string;
  firstName: string;
  lastName: string;
  number: number | null;
}

/**
 * How families see each player: by jersey number, or with names on by first
 * name, plus a last initial when two share one. A last name never goes out.
 */
export function familyLabels(players: FamilyPlayer[], showNames: boolean): (id: string) => string {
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
      if (showNames && p.first) {
        label = p.first;
        if (others.some((o) => same(o.first, p.first))) label = p.initial;
        if (others.some((o) => same(o.initial, p.initial)) && p.number) label = `${p.initial} ${p.number}`;
      }
      return [p.id, label || "A player"];
    }),
  );
  return (id) => labels.get(id) ?? "A player";
}

export function basketballScoreboard(
  game: { status: string; us: number | null; them: number | null },
  raw: ({ updatedAt: Date } & Record<string, unknown>) | null,
  now: Date,
  /** How a player is shown: by name only when the coach allowed names. */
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
  const points = new Map<string, number>();
  for (const b of baskets) if (b.by) points.set(b.by, (points.get(b.by) ?? 0) + b.pts);
  const scorers = [...points].map(([id, n]) => ({ name: playerLabel(id), points: n })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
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
    return { ...empty, status: "final", statusLabel: overtime ? `Final (${periodLabel(live.half, periods)})` : "Final", score: saved ?? live.score, recent, scorers, updatedAt };
  }
  if (live.phase === "pregame") {
    return { ...empty, score: live.score.us || live.score.them ? live.score : null, recent, scorers, updatedAt };
  }

  const period = { number: live.half, label: periodLabel(live.half, periods), overtime: live.half > periods };
  if (live.phase === "halftime") {
    return { ...empty, status: "break", statusLabel: breakLabel(live.half, periods), score: live.score, period, recent, scorers, updatedAt };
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
    bonus: { us: bonusFrom(fouls.them, periods), them: bonusFrom(fouls.us, periods) },
    recent,
    scorers,
    updatedAt,
  };
}
