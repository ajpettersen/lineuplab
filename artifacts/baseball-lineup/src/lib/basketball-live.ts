// Live basketball game state for the court display (pages/basketball-court-display.tsx).
//
// Same rotation as the Bench Sheet (lib/basketball-rotation.ts): one circular
// queue per position group, and the on-court players are a window over each
// that moves forward on each sub. Following every sub reproduces the printed
// sheet exactly. Changes made on the fly stay inside that model, so the
// rotation keeps going from wherever the game actually is:
//   - swap two players  → they trade places in the queues
//   - take a player out → they leave the queue; the next in line fills in
//   - put them back     → they rejoin as the next player to go in
//   - jump ahead        → make the next sub now (it counts for the coming sub time)
//   - undo              → put the lineup back as it was before the last change
// Playing time is counted from the game clock while a player is on court,
// including when the clock is set by hand.
//
// Pure functions over plain JSON, so the state can live in localStorage and be
// tested with plain Node (test/basketball-live.test.ts).

import { placeInSpots, rebalance, type RebalanceResult, type RebalanceRules } from "./basketball-rebalance.ts";
import {
  CUSTOM_GROUP,
  gameLength,
  groupsFor,
  minutesBefore,
  periodLength,
  periodsOf,
  shiftSlots,
  startingQueues,
  stickySpots,
  spotTurns,
  subSplit,
  tradeSpots,
  type CourtSpot,
  type BasketballPlayer,
  type BasketballRole,
  type BasketballSettings,
  type PositionGroup,
  type RotationInput,
} from "./basketball-rotation.ts";

export type { CourtSpot } from "./basketball-rotation.ts";

export type LivePhase = "pregame" | "live" | "halftime" | "final";

/** The coach's own five for one coming sub, and who they said goes in for whom. */
export interface NextFive {
  shift: number;
  ids: string[];
  pairs?: { in: string; out: string }[];
}

interface Lineup {
  /** One queue per group (same order as `groups`), player ids. */
  queues: string[][];
  /** Where each queue's on-court window starts. */
  starts: number[];
  /** Subs made so far (planned or jumped ahead). */
  subsMade: number;
  /** Kept so Undo can step back over a Rebalance (which switches to a plan). */
  groups?: PositionGroup[];
  script?: string[][] | null;
  /** Kept so Undo also takes back "the lineup changed from the plan" and a used-up pick for the next sub. */
  offPlan?: boolean;
  nextFive?: NextFive | null;
  /** The coach's own fives: where each player plays. One queue, five at a time. */
  homes?: Record<string, CourtSpot>;
  /** The coach traded spots on the floor: where these five play while they're the five on court. */
  spotsSet?: Record<string, CourtSpot> | null;
  /** Who was out of the game, so Undo knows a player who was out from one who wasn't here yet. */
  outIds?: string[];
}

export interface LiveState extends Lineup {
  version: 2;
  settings: BasketballSettings;
  groups: PositionGroup[];
  /** Roster snapshot taken at the start of the game (everyone who was here). */
  players: BasketballPlayer[];
  /** Players taken out of the game (injured, fouled out, left). */
  outIds: string[];
  phase: LivePhase;
  /** Current period (1–2 halves, or 1–4 quarters). "halftime" phase = a break between periods. */
  half: number;
  /** Game clock remaining in this half, in seconds, as of `runningSince`. */
  clockSec: number;
  /** Wall-clock ms when the clock was last started, or null while stopped. */
  runningSince: number | null;
  /** Seconds each player has been on court. */
  playedSec: Record<string, number>;
  /** Which lineup and setup this game came from, so a change before tip-off is noticed (withLatestLineup). */
  from?: string;
  /** Earlier lineups, newest last, for Undo. */
  undo: Lineup[];
  /** Who was on court when the game started (for the Starts stat). */
  starterIds?: string[];
  /**
   * The coach's own plan (per planned shift, ids at spots 1–5), when the game
   * has one. Then there is one group, its queue's first five are on court in
   * spot order, and each sub brings on the plan's next five.
   */
  script?: string[][] | null;
  /** The coach's picks for the flex at the end (up to five), chosen ahead of time or during the game. */
  flexIds?: string[] | null;
  /**
   * The coach's own five for one coming sub, instead of the planned one.
   * Only counts for that shift, so it can't linger after it's made or skipped.
   */
  nextFive?: NextFive | null;
  /** Which side our bench is on in the first half, facing our basket (it flips when teams switch baskets). */
  benchSide?: "left" | "right";
  /** Personal fouls this game, by player id. */
  fouls?: Record<string, number>;
  /** Our team fouls by half ("1", "2"); they reset each half. */
  teamFouls?: Record<string, number>;
  /** The other team's fouls by half (puts us in the bonus). */
  oppFouls?: Record<string, number>;
  score?: { us: number; them: number };
  /**
   * Every scoring change with who was on court for us, for plus/minus by
   * lineup. `at` is game seconds elapsed; a correction is a negative `pts`.
   */
  scoreLog?: ScoreEvent[];
  /** Our timeouts by period ("1", "2", …), and the other team's. */
  timeouts?: Record<string, number>;
  oppTimeouts?: Record<string, number>;
  /** Who called the timeout the clock is stopped for (cleared when it starts again). */
  timeoutBy?: "us" | "them" | null;
  /**
   * When each player's current stretch on court (or on the bench) began, in
   * game seconds, for the rebalance limits. Kept up to date by trackStints.
   */
  stints?: Record<string, { on: boolean; since: number }>;
  /**
   * The coach's fives at 1–4 a time (or changed to that during the game):
   * whoever comes in takes the spot of whoever they're in for, and `spotsSet`
   * always holds where the five on court stand. False = the fives at five at a
   * time, until that's changed. Missing = started before this existed (or not
   * the coach's fives): that game keeps the way it started.
   */
  bySpot?: boolean;
  /** True after a change the plan didn't call for (offers Rebalance). */
  offPlan?: boolean;
  /** Each time our five on court changed (game seconds), for minutes together by lineup. */
  lineupLog?: { at: number; on: string[] }[];
}

export interface ScoreEvent {
  team: "us" | "them";
  pts: number;
  half: number;
  at: number;
  on: string[];
}

/** Fouls that put a player out of the game. */
export const FOUL_OUT = 5;

/**
 * Team fouls that put the other team in the bonus. Halves: one-and-one at 7,
 * two shots at 10. Quarters: two shots from the 5th foul each quarter.
 * Team fouls reset every period.
 */
export const BONUS_AT = 7;
export const DOUBLE_BONUS_AT = 10;
export const QUARTER_BONUS_AT = 5;

/**
 * Add (or with -1, take back) a personal foul; it counts as a team foul this
 * half. The fifth fouls the player out: they leave the game (the next one in
 * line covers) and the rest of the plan goes on without them. Taking the
 * fifth back brings them back.
 */
export function addFoul(s: LiveState, id: string, delta: 1 | -1 = 1, now = Date.now()): LiveState {
  const current = s.fouls?.[id] ?? 0;
  const next = Math.max(0, Math.min(FOUL_OUT, current + delta));
  if (next === current) return s;
  const half = foulPeriod(s);
  let out: LiveState = {
    ...s,
    fouls: { ...(s.fouls ?? {}), [id]: next },
    teamFouls: { ...(s.teamFouls ?? {}), [half]: Math.max(0, (s.teamFouls?.[half] ?? 0) + (next - current)) },
  };
  if (next >= FOUL_OUT && !out.outIds.includes(id)) out = takeOut(out, now, id);
  if (current >= FOUL_OUT && next < FOUL_OUT && out.outIds.includes(id)) {
    const player = out.players.find((p) => p.id === id);
    if (player) out = putBack(out, now, player);
  }
  return out;
}

export function teamFoulsOf(s: LiveState, who: "us" | "them" = "us"): number {
  return (who === "us" ? s.teamFouls : s.oppFouls)?.[foulPeriod(s)] ?? 0;
}

/** The other team's fouls (a tap per foul; −1 to correct). */
export function addOppFoul(s: LiveState, delta: 1 | -1 = 1): LiveState {
  const half = foulPeriod(s);
  return { ...s, oppFouls: { ...(s.oppFouls ?? {}), [half]: Math.max(0, (s.oppFouls?.[half] ?? 0) + delta) } };
}

/** "Bonus" / "Double bonus" for whoever is shooting free throws off these fouls, or null. */
export function bonusLabel(teamFouls: number, periods = 2): string | null {
  if (periods === 4) return teamFouls >= QUARTER_BONUS_AT ? "Bonus" : null;
  return teamFouls >= DOUBLE_BONUS_AT ? "Double bonus" : teamFouls >= BONUS_AT ? "Bonus" : null;
}

/** Periods in this game: 2 halves or 4 quarters, plus any overtimes. */
export function periodsIn(s: Pick<LiveState, "settings">): number {
  return periodsOf(s.settings) + (s.settings.overtimes?.length ?? 0);
}

/** Team fouls carry into overtime from the last period. */
const foulPeriod = (s: LiveState) => String(Math.min(s.half, periodsOf(s.settings)));

/**
 * Note who just went on or off court (call after every change). Players
 * whose status didn't change keep their stretch.
 */
export function trackStints(next: LiveState): LiveState {
  const at = elapsedGameSec(next);
  const on = new Set(onCourtIds(next));
  const stints = { ...(next.stints ?? {}) };
  let changed = false;
  for (const p of next.players) {
    const isOn = on.has(p.id) && !next.outIds.includes(p.id);
    const cur = stints[p.id];
    if (!cur || cur.on !== isOn) {
      stints[p.id] = { on: isOn, since: at };
      changed = true;
    }
  }
  // Log the five whenever it changes (plus/minus and minutes by lineup).
  const five = [...on].filter((id) => !next.outIds.includes(id)).sort();
  const log = next.lineupLog ?? [];
  const last = log[log.length - 1];
  const fiveChanged = !last || last.on.join(",") !== five.join(",");
  if (fiveChanged && next.phase !== "pregame") {
    // Two changes at the same moment: keep only the latest five.
    const kept = last && last.at === at ? log.slice(0, -1) : log;
    return { ...next, stints: changed ? stints : next.stints, lineupLog: [...kept, { at, on: five }] };
  }
  return changed ? { ...next, stints } : next;
}

/** Seconds into the current stretch on court / on the bench. */
export function stintSec(s: LiveState, id: string): number {
  const st = s.stints?.[id];
  return st ? Math.max(0, elapsedGameSec(s) - st.since) : 0;
}

/** How many timeouts each team gets. */
export interface TimeoutRule {
  count: number;
  per: "half" | "game";
}
type Team = "us" | "them";
const timeoutKey = (team: Team) => (team === "us" ? "timeouts" : "oppTimeouts");

/** The period a timeout counts for now: during a break, the one coming up. */
const timeoutPeriod = (s: LiveState) => Math.min(periodsIn(s), s.phase === "halftime" ? s.half + 1 : s.half);

/** The periods that share one allowance right now: this half's (a half is two quarters), or the whole game's. */
function timeoutPeriods(s: LiveState, per: TimeoutRule["per"]): number[] {
  const all = Array.from({ length: periodsIn(s) }, (_, i) => i + 1);
  // Overtime goes with the last half.
  const halfOf = (period: number) => Math.min(2, Math.ceil(period / (periodsOf(s.settings) / 2)));
  return per === "game" ? all : all.filter((p) => halfOf(p) === halfOf(timeoutPeriod(s)));
}

/** Timeout: stop the clock and count it for whoever called it. The clock stays stopped until Start/Resume. */
export function callTimeout(s: LiveState, now: number, team: Team = "us"): LiveState {
  return { ...addTimeout(stopClock(s, now), team), timeoutBy: team };
}

/** Count a timeout that was missed, without touching the clock. */
export function addTimeout(s: LiveState, team: Team): LiveState {
  const key = timeoutKey(team);
  const period = String(timeoutPeriod(s));
  return { ...s, [key]: { ...(s[key] ?? {}), [period]: (s[key]?.[period] ?? 0) + 1 } };
}

/** Take back the latest timeout counted for a team in this half (or this game). */
export function takeBackTimeout(s: LiveState, team: Team, per: TimeoutRule["per"] = "half"): LiveState {
  const key = timeoutKey(team);
  const period = timeoutPeriods(s, per).reverse().find((p) => (s[key]?.[String(p)] ?? 0) > 0);
  if (!period) return s;
  return { ...s, timeoutBy: s.timeoutBy === team ? null : s.timeoutBy, [key]: { ...s[key], [String(period)]: s[key]![String(period)] - 1 } };
}

/** Timeouts a team has used this half (or this game). */
export function timeoutsOf(s: LiveState, team: Team = "us", per: TimeoutRule["per"] = "half"): number {
  return timeoutPeriods(s, per).reduce((sum, p) => sum + (s[timeoutKey(team)]?.[String(p)] ?? 0), 0);
}

/** Timeouts a team has left under the rule (never below 0). Each overtime adds one to what was left. */
export function timeoutsLeft(s: LiveState, team: Team, rule: TimeoutRule): number {
  const extra = Math.max(0, timeoutPeriod(s) - periodsOf(s.settings));
  return Math.max(0, rule.count + extra - timeoutsOf(s, team, rule.per));
}

/** Game seconds elapsed (both halves). */
export function elapsedGameSec(s: LiveState): number {
  if (s.phase === "pregame") return 0;
  if (s.phase === "final") return gameLength(s.settings) * 60;
  if (s.phase === "halftime") return minutesBefore(s.settings, s.half + 1) * 60;
  return (minutesBefore(s.settings, s.half) + periodLength(s.settings, s.half)) * 60 - s.clockSec;
}

/** Points for us or them (negative to correct), logged with who was on court. */
export function addPoints(s: LiveState, team: "us" | "them", pts: number, now = Date.now()): LiveState {
  const x = settle(s, now);
  const score = { us: x.score?.us ?? 0, them: x.score?.them ?? 0 };
  const nextScore = Math.max(0, score[team] + pts);
  const applied = nextScore - score[team];
  if (applied === 0) return s;
  return {
    ...x,
    score: { ...score, [team]: nextScore },
    scoreLog: [...(x.scoreLog ?? []), { team, pts: applied, half: x.half, at: Math.round(elapsedGameSec(x)), on: onCourtIds(x) }],
  };
}

export function foulsOf(s: LiveState, id: string): number {
  return s.fouls?.[id] ?? 0;
}

const EPS = 1e-6;

/** Index of the first flex shift, or null when nothing is left to the coach. */
export function firstFlexShift(s: Pick<LiveState, "settings">): number | null {
  const i = shiftSlots(s.settings).findIndex((x) => x.flex);
  return i < 0 ? null : i;
}

/** Start a game from the Bench Sheet / game lineup (same inputs as buildRotation). */
/**
 * A game touched on the court display before tip-off (a score, a swap) is
 * saved from then on. If the lineup was changed after that, use the new one
 * and keep the score, fouls, timeouts, clock and bench side. A game saved
 * before `from` existed counts as changed. Once it has started, nothing does.
 */
export function withLatestLineup(saved: LiveState | null, latest: LiveState | null): LiveState | null {
  if (!saved || !latest || saved.phase !== "pregame" || saved.from === latest.from) return saved;
  const five = onCourtIds(latest);
  const full = latest.settings.halfMinutes * 60;
  const clockMoved = saved.clockSec !== saved.settings.halfMinutes * 60;
  return {
    ...latest,
    clockSec: clockMoved ? Math.min(saved.clockSec, full) : full,
    score: saved.score,
    scoreLog: saved.scoreLog?.map((e) => ({ ...e, on: five })),
    fouls: saved.fouls,
    teamFouls: saved.teamFouls,
    oppFouls: saved.oppFouls,
    timeouts: saved.timeouts,
    oppTimeouts: saved.oppTimeouts,
    timeoutBy: saved.timeoutBy,
    benchSide: saved.benchSide ?? latest.benchSide,
  };
}

/** A few seconds on the clock is a tap on Start, not a game. */
const NO_PLAY_SEC = 5;

/** Started, but stopped with the first period's clock (about) full and nobody having really played. */
export function startedWithoutPlay(s: LiveState): boolean {
  return (
    s.phase === "live" && s.half === 1 && s.runningSince === null &&
    elapsedGameSec(s) <= NO_PLAY_SEC && Object.values(s.playedSec).every((sec) => sec <= NO_PLAY_SEC)
  );
}

/**
 * The game was started with no real play and Set Lineup is different now.
 * It could be a real game paused right after tip-off, so the coach is asked.
 * Returns the game back before tip-off with the new lineup, or null.
 */
export function newLineupOffer(saved: LiveState | null, latest: LiveState | null): LiveState | null {
  if (!saved || !latest || !startedWithoutPlay(saved)) return null;
  const plan = (s: LiveState) => JSON.stringify([s.queues, s.script ?? null, s.settings.subSize, s.settings.shiftMinutes, s.settings.halfMinutes]);
  // Games saved before `from` existed: compare the lineups themselves.
  if (saved.from ? saved.from === latest.from : plan(saved) === plan(latest)) return null;
  return withLatestLineup({ ...saved, from: undefined, phase: "pregame", clockSec: saved.settings.halfMinutes * 60 }, latest);
}

export function startState(input: RotationInput): LiveState {
  const start = startingQueues(input);
  const { present } = start;
  const absent = new Set(input.absentIds ?? []);
  const players = input.players.filter((p) => !absent.has(p.id));
  const script = input.customShifts?.length ? input.customShifts.map((shift) => [...shift]) : null;
  let groups = start.groups;
  let queues = start.queues.map((q) => q.map((p) => p.id));
  if (script) {
    const here = present.map((p) => p.id);
    const starters = (script[0] ?? []).filter((id) => here.includes(id)).slice(0, 5);
    groups = [CUSTOM_GROUP];
    queues = [[...starters, ...here.filter((id) => !starters.includes(id))]];
  }
  return {
    version: 2,
    settings: { ...input.settings },
    groups,
    script,
    players: players.map((p) => present.find((x) => x.id === p.id) ?? p),
    queues,
    starts: queues.map(() => 0),
    subsMade: 0,
    outIds: [],
    flexIds: input.flexIds?.length ? [...input.flexIds] : null,
    ...(!script && (input.homes ?? input.starterSpots) ? { homes: { ...(input.homes ?? input.starterSpots) } } : {}),
    ...(!script && input.homes ? { bySpot: (input.settings.subSize ?? 2) < 5 } : {}),
    phase: "pregame",
    half: 1,
    clockSec: input.settings.halfMinutes * 60,
    runningSince: null,
    playedSec: Object.fromEntries(players.map((p) => [p.id, 0])),
    from: JSON.stringify(input),
    undo: [],
  };
}

/** How many of each group are on court (fewer if the group is short). */
export function spotsOf(s: Pick<LiveState, "groups" | "queues">): number[] {
  return s.groups.map((g, i) => Math.min(g.spots.length, s.queues[i]?.length ?? 0));
}

function windowOf(queue: string[], start: number, spots: number): string[] {
  if (queue.length <= spots) return [...queue];
  return Array.from({ length: spots }, (_, j) => queue[(((start + j) % queue.length) + queue.length) % queue.length]);
}

/** On court, by group (same order as `s.groups`). */
export function onCourt(s: LiveState): string[][] {
  const spots = spotsOf(s);
  return s.queues.map((q, i) => windowOf(q, s.starts[i], spots[i]));
}

/** Everyone on court. */
export function onCourtIds(s: LiveState): string[] {
  return onCourt(s).flat();
}

export function bench(s: LiveState): string[] {
  const on = new Set(onCourtIds(s));
  return s.queues.flat().filter((id) => !on.has(id));
}

/** The group a player is in for this game (after any fill-ins), or null if they're out. */
export function groupOf(s: LiveState, id: string): PositionGroup | null {
  const i = s.queues.findIndex((q) => q.includes(id));
  return i >= 0 ? s.groups[i] : null;
}

/** Count clock time up to `now`: run the clock down and credit on-court players. */
export function settle(s: LiveState, now: number): LiveState {
  if (s.runningSince === null || s.phase !== "live") return s;
  const elapsed = Math.max(0, Math.min((now - s.runningSince) / 1000, s.clockSec));
  const playedSec = { ...s.playedSec };
  for (const id of onCourtIds(s)) playedSec[id] = (playedSec[id] ?? 0) + elapsed;
  const clockSec = s.clockSec - elapsed;
  if (clockSec <= EPS) {
    return {
      ...s,
      playedSec,
      clockSec: 0,
      runningSince: null,
      phase: s.half < periodsIn(s) ? "halftime" : "final",
    };
  }
  return { ...s, playedSec, clockSec, runningSince: now };
}

export function startClock(s: LiveState, now: number): LiveState {
  if (s.phase === "final") return s;
  if (s.phase === "halftime") {
    return { ...s, timeoutBy: null, phase: "live", half: s.half + 1, clockSec: periodLength(s.settings, s.half + 1) * 60, runningSince: now };
  }
  const starterIds = s.phase === "pregame" ? onCourtIds(s) : s.starterIds;
  return { ...s, phase: "live", runningSince: s.runningSince ?? now, starterIds, timeoutBy: null };
}

export function stopClock(s: LiveState, now: number): LiveState {
  const settled = settle(s, now);
  return { ...settled, runningSince: null };
}

/**
 * Set the clock (seconds left in this half); keeps it running if it was.
 * Moving it is treated as game time passing (or being taken back) for the
 * players on the floor right now: winding it down credits them, adding time
 * back takes it off (never below zero).
 *
 * After a period has ended (halftime or final), putting time back reopens that
 * period with the clock stopped, and takes the time off the five who finished
 * it. Left alone, the game just goes on to the next period.
 */
export function setClock(s: LiveState, now: number, clockSec: number): LiveState {
  const settled = settle(s, now);
  const max = periodLength(s.settings, s.half) * 60;
  const value = Math.max(0, Math.min(max, clockSec));
  if (settled.phase === "halftime" || settled.phase === "final") {
    if (value <= EPS) return settled;
    const before = elapsedGameSec(settled);
    const finished = (settled.lineupLog ?? []).filter((l) => l.at < before - EPS).pop()?.on ?? onCourtIds(settled);
    const playedSec = { ...settled.playedSec };
    for (const id of finished) playedSec[id] = Math.max(0, (playedSec[id] ?? 0) - value);
    // A change made during the break now happened before the time that's left.
    const lineupLog = settled.lineupLog?.filter((l) => l.at <= before - value);
    return { ...withoutUnplayedOvertime(settled), phase: "live", clockSec: value, playedSec, runningSince: null, ...(lineupLog ? { lineupLog } : {}) };
  }
  const passed = settled.clockSec - value;
  const playedSec = { ...settled.playedSec };
  for (const id of onCourtIds(settled)) playedSec[id] = Math.max(0, (playedSec[id] ?? 0) + passed);
  return { ...settled, clockSec: value, playedSec, runningSince: settled.runningSince === null ? null : now };
}

/** Overtimes that were added but haven't started are taken off again. */
function withoutUnplayedOvertime(s: LiveState): LiveState {
  const played = Math.max(0, s.half - periodsOf(s.settings));
  if ((s.settings.overtimes?.length ?? 0) <= played) return s;
  const settings = { ...s.settings, overtimes: s.settings.overtimes!.slice(0, played) };
  return { ...s, settings, subsMade: Math.min(s.subsMade, shiftSlots(settings).length - 1) };
}

/**
 * The game ended tied: one more period of `minutes`. It waits (like halftime)
 * until the clock is started. Whoever is on stays on and there are no planned
 * subs; the coach subs by hand.
 */
export function addOvertime(s: LiveState, minutes: number): LiveState {
  if (s.phase !== "final" || !(minutes > 0)) return s;
  const settings = { ...s.settings, overtimes: [...(s.settings.overtimes ?? []), minutes] };
  return { ...s, settings, phase: "halftime", subsMade: shiftSlots(settings).length - 1, nextFive: null };
}

/** Waiting for an overtime to start? */
export function overtimeIsNext(s: LiveState): boolean {
  return s.phase === "halftime" && s.half >= periodsOf(s.settings);
}

/** No overtime after all: back to the final. */
export function cancelOvertime(s: LiveState): LiveState {
  return overtimeIsNext(s) ? { ...withoutUnplayedOvertime(s), phase: "final" } : s;
}

/** Move the clock by `deltaSec` (positive adds time back, negative runs it down). */
export function nudgeClock(s: LiveState, now: number, deltaSec: number): LiveState {
  return setClock(s, now, settle(s, now).clockSec + deltaSec);
}

/** Which shift of the game the clock is in (0-based, across both halves). */
export function currentShift(s: LiveState): number {
  const slots = shiftSlots(s.settings);
  if (s.phase === "pregame") return 0;
  if (s.phase === "halftime") return slots.findIndex((x) => x.period === s.half + 1); // the next period's first shift is next
  const elapsed = periodLength(s.settings, s.half) * 60 - s.clockSec;
  let index = slots.findIndex((x) => x.period === s.half);
  slots.forEach((x, i) => {
    if (x.period === s.half && elapsed >= x.startMin * 60 - EPS) index = i;
  });
  return index;
}

export function totalShifts(s: LiveState): number {
  return shiftSlots(s.settings).length;
}

/** True from the first flex shift on: the coach picks, no planned subs. */
export function isFlexShift(s: LiveState, shift: number): boolean {
  return !!shiftSlots(s.settings)[shift]?.flex;
}

/**
 * Is the next change the flex? True once every planned sub is done, or when
 * the clock is already in the flex. (False after the flex group went in.)
 */
export function flexIsNext(s: LiveState): boolean {
  const first = firstFlexShift(s);
  if (first === null || s.subsMade >= first) return false;
  return s.subsMade + 1 >= first || currentShift(s) >= first;
}

/** True once the flex group went in, or the coach skipped it. */
export function flexDone(s: LiveState): boolean {
  const first = firstFlexShift(s);
  return first !== null && s.subsMade >= first;
}

/**
 * Our bench, left or right as you face the basket we shoot at. Teams switch
 * baskets at halftime, so it's on the other side after that. During the
 * halftime break it's already the second half's side.
 */
export function benchSideNow(s: Pick<LiveState, "half" | "phase" | "settings">, firstHalf: "left" | "right" | null | undefined): "left" | "right" | null {
  if (!firstHalf) return null;
  const period = s.phase === "halftime" ? s.half + 1 : s.half;
  return period > periodsOf(s.settings) / 2 ? (firstHalf === "left" ? "right" : "left") : firstHalf;
}

/** Seconds of game clock until the flex starts, when it's in this period and hasn't begun. */
export function secondsToFlex(s: LiveState): number | null {
  if (s.phase !== "live" && s.phase !== "pregame") return null;
  const slot = shiftSlots(s.settings).find((x) => x.flex);
  if (!slot || slot.period !== s.half) return null;
  const left = slot.startMin * 60 - (s.settings.halfMinutes * 60 - s.clockSec);
  return left > EPS ? left : null;
}

/**
 * The five for the flex, in spot order, from the coach's picks: anyone who
 * left the game, or a spot left open, is covered by whoever is on court,
 * then the least time. Empty when nobody is picked.
 */
export function flexFive(s: LiveState): string[] {
  const five = coverFive(s, s.flexIds ?? []);
  const role = (id: string) => s.players.find((p) => p.id === id)?.role ?? null;
  return five.length ? placeInSpots(fiveBySpot(s), five, groupsFor(s.settings), role) : [];
}

/** The coach's picks made up to a full five: open spots go to whoever is on court, then the least time. */
function coverFive(s: LiveState, ids: string[]): string[] {
  const inGame = s.queues.flat();
  const picks = [...new Set(ids)].filter((id) => inGame.includes(id)).slice(0, 5);
  if (picks.length === 0) return [];
  const on = onCourtIds(s);
  const fill = inGame
    .filter((id) => !picks.includes(id))
    .sort((a, b) => Number(on.includes(b)) - Number(on.includes(a)) || (s.playedSec[a] ?? 0) - (s.playedSec[b] ?? 0));
  return [...picks, ...fill].slice(0, 5);
}

// ── Manual sub: the coach's own five, mid game ───────────────────────────

/**
 * Who goes in for whom to get this five on court: as the coach paired them
 * (`chosen`), then a guard for a guard where possible, then whoever is left.
 */
export function pairsForFive(s: LiveState, ids: string[], chosen: { in: string; out: string }[] = []): { in: string; out: string }[] {
  const on = fiveBySpot(s);
  const five = coverFive(s, ids);
  if (five.length === 0) return [];
  const role = (id: string) => s.players.find((p) => p.id === id)?.role;
  const outs = on.filter((id) => !five.includes(id));
  const ins = five.filter((id) => !on.includes(id));
  const pairs: { in: string; out: string }[] = [];
  for (const p of chosen) {
    if (!outs.includes(p.out) || !ins.includes(p.in)) continue;
    pairs.push({ in: p.in, out: p.out });
    outs.splice(outs.indexOf(p.out), 1);
    ins.splice(ins.indexOf(p.in), 1);
  }
  const match = (same: (a: string, b: string) => boolean) => {
    for (const out of [...outs]) {
      const i = ins.findIndex((id) => same(id, out));
      if (i < 0) continue;
      pairs.push({ in: ins.splice(i, 1)[0], out });
      outs.splice(outs.indexOf(out), 1);
    }
  };
  // The coach's fives: the same spot in the other five first.
  if (usesSpots(s)) {
    const at = spotMap(s);
    match((a, b) => !!s.homes![a] && s.homes![a] === at[b]);
    return [...pairs, ...tradeSpots(outs, ins, (id) => at[id], s.homes!, s.players, s.settings)];
  }
  if (s.homes) match((a, b) => !!s.homes![a] && s.homes![a] === s.homes![b]);
  match((a, b) => role(a) === role(b));
  outs.forEach((out, i) => ins[i] && pairs.push({ in: ins[i], out }));
  return pairs;
}

/** Following the coach's fives, spot by spot (see `bySpot`)? Not once a plan, the flex or a Rebalance takes over. */
function usesSpots(s: LiveState): boolean {
  return !!s.bySpot && !!s.homes && !s.script && s.groups.length === 1;
}

/** Where everyone on court stands. */
function spotMap(s: LiveState): Record<string, CourtSpot> {
  return Object.fromEntries(courtSpots(s).flatMap((x) => (x.spot ? [[x.id, x.spot]] : [])));
}

/** Where they stand after a change: whoever stays keeps their spot, each one going in takes the spot of who they're in for. */
function spotsAfter(before: LiveState, after: LiveState, pairs?: { in: string; out: string }[]): Record<string, CourtSpot> {
  const at = spotMap(before);
  const on = onCourtIds(after);
  const spots: Record<string, CourtSpot> = Object.fromEntries(on.flatMap((id) => (at[id] ? [[id, at[id]]] : [])));
  const outs = Object.keys(at).filter((id) => !on.includes(id));
  const ins = on.filter((id) => !at[id]);
  for (const p of pairs ?? tradeSpots(outs, ins, (id) => at[id], after.homes!, after.players, after.settings)) if (at[p.out]) spots[p.in] = at[p.out];
  // Nobody to take over from (short-handed before): their own spot, or any open one.
  const free = () => ([1, 2, 3, 4, 5] as CourtSpot[]).filter((x) => !Object.values(spots).includes(x));
  for (const id of on) if (!spots[id]) spots[id] = free().find((x) => x === after.homes![id]) ?? free()[0];
  return spots;
}

/** The same spots with each pair's traded (only when the coach set the fives). */
function tradeHomes(s: LiveState, pairs: { in: string; out: string }[]): Pick<Lineup, "homes"> {
  if (!s.homes) return {};
  const homes = { ...s.homes };
  for (const p of pairs) {
    for (const [id, from] of [[p.in, p.out], [p.out, p.in]]) {
      const spot = s.homes[from];
      if (spot) homes[id] = spot;
      else delete homes[id];
    }
  }
  return { homes };
}

/** The queues once this five is on: each pair trades places, so the rotation carries on from the new group. */
function queuesWith(s: LiveState, ids: string[], chosen?: { in: string; out: string }[]): Pick<Lineup, "queues" | "homes" | "spotsSet"> {
  const pairs = pairsForFive(s, ids, chosen);
  const trade = new Map(pairs.flatMap((p) => [[p.in, p.out], [p.out, p.in]] as [string, string][]));
  const next = { queues: s.queues.map((q) => q.map((id) => trade.get(id) ?? id)), ...tradeHomes(s, pairs) };
  return usesSpots(s) ? { ...next, spotsSet: spotsAfter(s, { ...s, ...next }, pairs) } : next;
}

/**
 * Put the coach's five in now, as one sub (one Undo). When a planned sub is
 * waiting, this is that sub; otherwise the next one still comes at its time.
 */
export function manualSub(s: LiveState, now: number, ids: string[], chosen?: { in: string; out: string }[]): LiveState {
  if (pairsForFive(s, ids).length === 0) return s;
  const due = settle(s, now);
  const waiting = due.phase !== "pregame" && due.subsMade < currentShift(due);
  return offPlanChange(s, now, (x) => ({
    ...x,
    ...queuesWith(x, ids, chosen),
    subsMade: waiting ? currentShift(x) : x.subsMade,
    nextFive: waiting ? null : x.nextFive ?? null,
  }));
}

/** Use this five at the next planned sub instead of the plan's (empty = back to the plan). */
export function setNextFive(s: LiveState, ids: string[], chosen?: { in: string; out: string }[]): LiveState {
  if (flexIsNext(s) || flexDone(s)) return s;
  return { ...s, nextFive: ids.length ? { shift: s.subsMade + 1, ids: [...new Set(ids)].slice(0, 5), ...(chosen?.length ? { pairs: chosen } : {}) } : null };
}

/**
 * The coach's five for the coming sub, or null when the plan decides. If it's
 * the five already on (keep them on through this one), it ends with that shift.
 */
export function nextFiveIds(s: LiveState): string[] | null {
  const next = s.nextFive;
  if (!next || next.shift !== s.subsMade + 1 || flexIsNext(s) || flexDone(s)) return null;
  if (pairsForFive(s, next.ids).length === 0 && currentShift(s) > next.shift) return null;
  return next.ids;
}

/** Pick (or clear) the flex group. Nothing changes on court until the flex sub is made. */
export function setFlexIds(s: LiveState, ids: string[]): LiveState {
  const unique = [...new Set(ids)].slice(0, 5);
  return { ...s, flexIds: unique.length ? unique : null };
}

/**
 * Change how long the flex is. Only before the last period starts: after
 * that it would move subs that already happened.
 */
export function canSetFlexMinutes(s: LiveState): boolean {
  return s.phase !== "final" && s.half < periodsOf(s.settings);
}
export function setFlexMinutes(s: LiveState, minutes: number | null): LiveState {
  if (!canSetFlexMinutes(s)) return s;
  const ok = minutes !== null && minutes > 0 && minutes < s.settings.halfMinutes;
  return { ...s, settings: { ...s.settings, flexMinutes: ok ? minutes : null } };
}

/** Put the flex group in now; any planned subs left are done with. */
export function applyFlex(s: LiveState, now: number): LiveState {
  const first = firstFlexShift(s);
  if (first === null || flexFive(s).length === 0) return s;
  return withUndo(s, now, (x) => {
    const five = flexFive(x);
    return {
      ...x,
      groups: [CUSTOM_GROUP],
      script: [five],
      queues: [[...five, ...x.queues.flat().filter((id) => !five.includes(id))]],
      starts: [0],
      subsMade: Math.max(first, currentShift(x)),
      offPlan: false,
    };
  });
}

/** Who a change to exactly this five brings in and takes out, by spot where possible. */
function pairsTo(before: string[], after: string[]): { in: string; out: string }[] {
  const outs = before.filter((id) => !after.includes(id));
  const pairs: { in: string; out: string }[] = [];
  const left: string[] = [];
  after.forEach((id, k) => {
    if (before.includes(id)) return;
    if (outs.includes(before[k])) pairs.push({ in: id, out: before[k] });
    else left.push(id);
  });
  const free = outs.filter((id) => !pairs.some((p) => p.out === id));
  left.forEach((id, j) => free[j] && pairs.push({ in: id, out: free[j] }));
  return pairs;
}

/**
 * With a coach's plan: the queue after the next sub. The plan's next five go
 * on at their spots; a planned player who isn't available is covered by the
 * bench player with the least time.
 */
function scriptedNext(s: LiveState): string[] {
  const script = s.script!;
  const queue = s.queues[0] ?? [];
  const now = queue.slice(0, 5);
  const target = script[Math.min(s.subsMade + 1, script.length - 1)] ?? now;
  const result: (string | null)[] = [null, null, null, null, null];
  target.slice(0, 5).forEach((id, k) => {
    if (queue.includes(id) && !result.includes(id)) result[k] = id;
  });
  const fill = queue
    .filter((id) => !result.includes(id))
    .sort((a, b) => {
      // Keep whoever is already on first (fewest changes), then least time.
      const onA = now.includes(a) ? 0 : 1;
      const onB = now.includes(b) ? 0 : 1;
      return onA - onB || (s.playedSec[a] ?? 0) - (s.playedSec[b] ?? 0);
    });
  for (let k = 0; k < 5 && k < queue.length; k++) if (result[k] === null) result[k] = fill.shift() ?? null;
  const five = result.filter((id): id is string => id !== null);
  return [...five, ...queue.filter((id) => !five.includes(id))];
}

/** Window starts after the next planned sub (`subSize` players, split as on the Bench Sheet). */
function advanced(s: LiveState): number[] {
  const spots = spotsOf(s);
  const split = subSplit(
    s.subsMade + 1,
    s.settings.subSize ?? 2,
    s.queues.map((q, i) => ({ queue: q.length, spots: spots[i] })),
  );
  return s.starts.map((start, i) => start + split[i]);
}

/**
 * The next planned sub as pairs: who goes in for whom. Pairs stay inside a
 * group (a guard for a guard, a center for a center); within a group, the one
 * who has been on longest is replaced by the one who has sat longest.
 */
export function nextSubPairs(s: LiveState): { in: string; out: string }[] {
  if (flexDone(s)) return [];
  if (flexIsNext(s)) {
    const five = flexFive(s);
    return five.length ? pairsTo(fiveBySpot(s), five) : [];
  }
  const mine = nextFiveIds(s);
  if (mine) return pairsForFive(s, mine, s.nextFive?.pairs);
  if (s.script) {
    // Who comes in takes the spot of whoever was there, when they're coming off.
    const before = (s.queues[0] ?? []).slice(0, 5);
    const after = scriptedNext(s).slice(0, 5);
    const ins = after.map((id, k) => ({ id, k })).filter((x) => !before.includes(x.id));
    const outs = before.filter((id) => !after.includes(id));
    const pairs: { in: string; out: string }[] = [];
    const left = [...ins];
    for (const x of ins) {
      if (outs.includes(before[x.k]) && !pairs.some((p) => p.out === before[x.k])) {
        pairs.push({ in: x.id, out: before[x.k] });
        left.splice(left.indexOf(x), 1);
      }
    }
    const freeOuts = outs.filter((id) => !pairs.some((p) => p.out === id));
    left.forEach((x, j) => freeOuts[j] && pairs.push({ in: x.id, out: freeOuts[j] }));
    return pairs;
  }
  const to = advanced(s);
  if (usesSpots(s)) {
    const after = onCourtIds({ ...s, starts: to });
    const before = onCourtIds(s);
    const at = spotMap(s);
    return tradeSpots(before.filter((id) => !after.includes(id)), after.filter((id) => !before.includes(id)), (id) => at[id], s.homes!, s.players, s.settings);
  }
  const spots = spotsOf(s);
  const pairs: { in: string; out: string }[] = [];
  s.queues.forEach((queue, i) => {
    if (queue.length <= spots[i]) return;
    const before = windowOf(queue, s.starts[i], spots[i]);
    const after = windowOf(queue, to[i], spots[i]);
    const out = before.filter((id) => !after.includes(id));
    const inn = after.filter((id) => !before.includes(id));
    out.forEach((id, j) => inn[j] && pairs.push({ in: inn[j], out: id }));
  });
  return pairs;
}

/** Change how many players sub at a time for the rest of the game. */
export function setSubSize(s: LiveState, subSize: number): LiveState {
  const next = { ...s, settings: { ...s.settings, subSize: Math.max(1, Math.min(5, Math.floor(subSize))) } };
  // From the fives trading places to a few at a time: from here on, spot by spot.
  if (s.bySpot !== false || !s.homes || s.script || next.settings.subSize === 5) return next;
  const on = onCourtIds(s);
  const queue = s.queues[0];
  const line = on.length < queue.length ? queue.map((_, j) => queue[(s.starts[0] + on.length + j) % queue.length]).slice(0, queue.length - on.length) : [];
  const at = spotMap(s);
  const turns = spotTurns([...on, ...line], at, s.homes!, s.players, next.settings);
  // Whoever has been on (or sat) longest still goes first; the ones level with them go by spot.
  const turn = (spot: CourtSpot | undefined) => (spot ? turns.indexOf(spot) : turns.length);
  const since = (id: string) => s.stints?.[id]?.since ?? 0;
  const sorted = (ids: string[], spotOf: Record<string, CourtSpot>) => [...ids].sort((a, b) => since(a) - since(b) || turn(spotOf[a]) - turn(spotOf[b]));
  return { ...next, bySpot: true, queues: [[...sorted(on, at), ...sorted(line, s.homes!)]], starts: [0], spotsSet: at };
}

/** Who the next planned sub brings in and takes out. */
export function nextSub(s: LiveState): { in: string[]; out: string[] } {
  if (flexDone(s)) return { in: [], out: [] };
  const before = new Set(onCourtIds(s));
  if (flexIsNext(s)) {
    // The flex is the coach's call: only a change if they've picked who's in.
    const five = flexFive(s);
    if (five.length === 0) return { in: [], out: [] };
    return { in: five.filter((id) => !before.has(id)), out: [...before].filter((id) => !five.includes(id)) };
  }
  const mine = nextFiveIds(s);
  if (mine) {
    const pairs = pairsForFive(s, mine, s.nextFive?.pairs);
    return { in: pairs.map((p) => p.in), out: pairs.map((p) => p.out) };
  }
  const after = new Set(s.script ? scriptedNext(s).slice(0, 5) : onCourtIds({ ...s, starts: advanced(s) }));
  return { in: [...after].filter((id) => !before.has(id)), out: [...before].filter((id) => !after.has(id)) };
}

/**
 * Is a planned sub waiting? It is once the clock reaches a new shift that
 * hasn't had its sub yet (jumping ahead counts for the next one). The flex
 * has one only when the coach has picked who's in.
 */
export function subDue(s: LiveState): boolean {
  if (s.phase === "pregame" || s.phase === "final") return false;
  return s.subsMade < currentShift(s) && nextSub(s).in.length > 0;
}

/** Seconds of game clock until the next sub time in this half, or null if none is left. */
export function secondsToNextSub(s: LiveState): number | null {
  if (s.phase !== "live" && s.phase !== "pregame") return null;
  const elapsed = periodLength(s.settings, s.half) * 60 - s.clockSec;
  const next = shiftSlots(s.settings).find((x) => x.period === s.half && x.startMin * 60 > elapsed + EPS);
  if (!next || (next.flex && !s.flexIds?.length)) return null;
  return next.startMin * 60 - elapsed;
}

function lineup(s: LiveState): Lineup {
  return { queues: s.queues, starts: s.starts, subsMade: s.subsMade, groups: s.groups, script: s.script ?? null, offPlan: s.offPlan ?? false, nextFive: s.nextFive ?? null, homes: s.homes, spotsSet: s.spotsSet ?? null, outIds: s.outIds };
}

function withUndo(s: LiveState, now: number, change: (s: LiveState) => LiveState): LiveState {
  const settled = settle(s, now);
  let next = change(settled);
  // The coach's fives: where the new five stand, unless the change said so itself.
  if (usesSpots(settled) && usesSpots(next) && !spotsNow(next)) next = { ...next, spotsSet: spotsAfter(settled, next) };
  return { ...next, undo: [...settled.undo, lineup(settled)].slice(-30) };
}

/** A change the plan didn't call for, so Rebalance is offered. */
function offPlanChange(s: LiveState, now: number, change: (s: LiveState) => LiveState): LiveState {
  return withUndo(s, now, (x) => ({ ...change(x), offPlan: true }));
}

/** Make the next planned sub (when it's due, or early to jump ahead). */
export function makeSub(s: LiveState, now: number): LiveState {
  if (flexDone(s)) return s;
  if (flexIsNext(s)) return applyFlex(s, now);
  const mine = nextFiveIds(s);
  if (mine) return offPlanChange(s, now, (x) => ({ ...x, ...queuesWith(x, mine, x.nextFive?.pairs), subsMade: x.subsMade + 1, nextFive: null }));
  return withUndo(s, now, (x) =>
    x.script ? { ...x, queues: [scriptedNext(x)], starts: [0], subsMade: x.subsMade + 1 } : { ...x, starts: advanced(x), subsMade: x.subsMade + 1 },
  );
}

/** Skip a due sub without changing anyone (e.g. it's flex time or the coach wants to wait). */
export function skipSub(s: LiveState, now: number): LiveState {
  return withUndo(s, now, (x) => ({ ...x, subsMade: Math.max(x.subsMade + 1, currentShift(x)) }));
}

/** Trade two players' places (on court ↔ bench, or across groups). */
export function swapPlayers(s: LiveState, now: number, a: string, b: string): LiveState {
  if (a === b) return s;
  return offPlanChange(s, now, (x) => {
    const queues = x.queues.map((q) => [...q]);
    const find = (id: string): [number, number] | null => {
      for (let i = 0; i < queues.length; i++) {
        const j = queues[i].indexOf(id);
        if (j >= 0) return [i, j];
      }
      return null;
    };
    const pa = find(a);
    const pb = find(b);
    if (!pa || !pb) return x;
    queues[pa[0]][pa[1]] = b;
    queues[pb[0]][pb[1]] = a;
    return { ...x, queues, ...tradeHomes(x, [{ in: a, out: b }]) };
  });
}

/** How many more could be on court: fewer than five are on and someone is on the bench. */
export function openSpots(s: LiveState): number {
  const spots = s.groups.reduce((n, g) => n + g.spots.length, 0);
  return Math.min(Math.max(0, spots - onCourtIds(s).length), bench(s).length);
}

/**
 * Put a bench player on court without taking anyone off, when a group has run
 * out of players (two guards out, say). They play with that group from then on.
 */
export function addToCourt(s: LiveState, now: number, id: string): LiveState {
  if (openSpots(s) === 0 || !bench(s).includes(id)) return s;
  return offPlanChange(s, now, (x) => {
    const to = x.groups.findIndex((g, i) => (x.queues[i]?.length ?? 0) < g.spots.length);
    if (to < 0) return x;
    const moved = x.queues.map((q, i) => removeFrom(q, x.starts[i], id));
    return {
      ...x,
      queues: moved.map((m, i) => (i === to ? [...m.queue, id] : m.queue)),
      starts: moved.map((m) => m.start),
    };
  });
}

function removeFrom(queue: string[], start: number, id: string): { queue: string[]; start: number } {
  const index = queue.indexOf(id);
  if (index < 0) return { queue, start };
  const next = queue.filter((x) => x !== id);
  // Players before the window move down one place; keep the window on the same people.
  let newStart = ((start % queue.length) + queue.length) % queue.length;
  if (index < newStart) newStart -= 1;
  return { queue: next, start: next.length ? newStart % next.length : 0 };
}

/**
 * The coach's fives, 1–4 at a time: whoever plays this player's spot (else one
 * from the same group, else the next in line) trades places with them in the
 * queue, so they're on court once the player is gone.
 */
function coverSpot(s: LiveState, id: string): LiveState {
  const at = spotMap(s);
  const queue = s.queues[0];
  const on = onCourtIds(s);
  const line = queue.map((_, j) => queue[(s.starts[0] + on.length + j) % queue.length]).filter((x) => !on.includes(x));
  const cover = tradeSpots([id], line, (x) => at[x], s.homes!, s.players, s.settings)[0]?.in;
  return cover ? { ...s, queues: [queue.map((x) => (x === id ? cover : x === cover ? id : x))] } : s;
}

/** Take a player out of the game; the next player in line fills their spot. */
export function takeOut(s: LiveState, now: number, id: string): LiveState {
  return offPlanChange(s, now, (x) => {
    if (x.script) {
      // Whoever has played least on the bench takes their spot.
      const queue = [...(x.queues[0] ?? [])];
      const at = queue.indexOf(id);
      if (at < 0) return x;
      const benchIds = queue.slice(5).filter((b) => b !== id);
      if (at < 5 && benchIds.length) {
        const sub = [...benchIds].sort((p, q) => (x.playedSec[p] ?? 0) - (x.playedSec[q] ?? 0))[0];
        queue[at] = sub;
        queue.splice(queue.indexOf(sub, 5), 1);
      } else {
        queue.splice(at, 1);
      }
      return { ...x, queues: [queue], starts: [0], outIds: [...new Set([...x.outIds, id])] };
    }
    const from = usesSpots(x) && onCourtIds(x).includes(id) ? coverSpot(x, id) : x;
    const moved = from.queues.map((q, i) => removeFrom(q, from.starts[i], id));
    return {
      ...from,
      queues: moved.map((m) => m.queue),
      starts: moved.map((m) => m.start),
      outIds: [...new Set([...x.outIds, id])],
    };
  });
}

/** Bring a player back (or add a late arrival) into their group; they're next to go in. */
export function putBack(s: LiveState, now: number, player: BasketballPlayer, role?: BasketballRole): LiveState {
  return offPlanChange(s, now, (x) => {
    const asRole = role ?? player.role;
    const players = x.players.some((p) => p.id === player.id) ? x.players : [...x.players, player];
    let gi = x.groups.findIndex((g) => g.key === asRole);
    if (gi < 0) gi = 0;
    const spots = spotsOf(x);
    const queues = x.queues.map((q) => [...q]);
    const starts = [...x.starts];
    const queue = queues[gi];
    if (!queue.includes(player.id)) {
      if (queue.length < x.groups[gi].spots.length || queue.length === 0) {
        queue.push(player.id);
      } else {
        // Right after the on-court window = the next one in.
        const start = ((starts[gi] % queue.length) + queue.length) % queue.length;
        queue.splice(start + Math.min(spots[gi], queue.length), 0, player.id);
        starts[gi] = start;
      }
    }
    return {
      ...x,
      players,
      queues,
      starts,
      outIds: x.outIds.filter((o) => o !== player.id),
      playedSec: { ...x.playedSec, [player.id]: x.playedSec[player.id] ?? 0 },
    };
  });
}

export function undoLast(s: LiveState, now: number): LiveState {
  if (s.undo.length === 0) return s;
  const settled = settle(s, now);
  const previous = settled.undo[settled.undo.length - 1];
  const inQueues = new Set(previous.queues.flat());
  // Players this takes back out of the game. Someone who was out before goes
  // back to being out. Someone who'd only just been added (a late arrival) and
  // hasn't done anything is forgotten, so they can be added again.
  const leaving = settled.queues.flat().filter((id) => !inQueues.has(id));
  const unused = (id: string) =>
    !!previous.outIds && !previous.outIds.includes(id) && !(settled.playedSec[id] > 0) && !settled.fouls?.[id];
  const forgotten = new Set(leaving.filter(unused));
  const without = <T>(byId: Record<string, T>) => Object.fromEntries(Object.entries(byId).filter(([id]) => !forgotten.has(id)));
  const nextFive = settled.nextFive ?? previous.nextFive ?? null;
  return {
    ...settled,
    ...previous,
    // In overtime there are no planned subs to go back to.
    ...(overtimeIsNext(settled) || settled.half > periodsOf(settled.settings) ? { subsMade: settled.subsMade } : {}),
    players: settled.players.filter((p) => !forgotten.has(p.id)),
    playedSec: without(settled.playedSec),
    ...(settled.stints ? { stints: without(settled.stints) } : {}),
    flexIds: settled.flexIds?.filter((id) => !forgotten.has(id)) ?? settled.flexIds,
    nextFive: nextFive?.ids.some((id) => forgotten.has(id)) ? null : nextFive,
    outIds: [...new Set([...settled.outIds, ...leaving])].filter((id) => !inQueues.has(id) && !forgotten.has(id)),
    undo: settled.undo.slice(0, -1),
  };
}

/** The spots the coach traded to, while those five are the ones on court. */
export function spotsNow(s: LiveState): Record<string, CourtSpot> | null {
  if (!s.spotsSet || s.script) return null;
  const on = onCourtIds(s);
  return on.length === Object.keys(s.spotsSet).length && on.every((id) => s.spotsSet![id]) ? s.spotsSet : null;
}

/**
 * Move a player on court to another spot; whoever has it takes theirs. Only
 * where they stand changes, not the sub order. `current` is the five as drawn.
 */
export function moveOnCourt(s: LiveState, now: number, current: { spot: CourtSpot | null; id: string }[], id: string, to: CourtSpot): LiveState {
  const before = Object.fromEntries(current.flatMap((x) => (x.spot ? [[x.id, x.spot]] : []))) as Record<string, CourtSpot>;
  const from = before[id];
  if (!from || from === to) return s;
  if (s.script) {
    return withUndo(s, now, (x) => {
      const queue = [...x.queues[0]];
      // Short-handed there may be nobody at that spot to trade with.
      if (to > Math.min(5, queue.length)) return x;
      [queue[from - 1], queue[to - 1]] = [queue[to - 1], queue[from - 1]];
      return { ...x, queues: [queue] };
    });
  }
  const other = Object.keys(before).find((x) => before[x] === to);
  const after = { ...before, [id]: to, ...(other ? { [other]: from } : {}) };
  const moved = { [id]: to, ...(other ? { [other]: from } : {}) };
  // Undo goes back to exactly the spots before, so those are set too.
  return withUndo({ ...s, spotsSet: before }, now, (x) => ({ ...x, spotsSet: after, homes: { ...x.homes, ...moved } }));
}

/** The on-court players at the 1–5 spots, keeping spots from `previous` where they can. */
export function courtSpots(s: LiveState, previous: Map<string, CourtSpot> | null = null): { spot: CourtSpot | null; id: string }[] {
  // The coach's plan says who plays where.
  if (s.script) return (s.queues[0] ?? []).slice(0, 5).map((id, k) => ({ spot: (k + 1) as CourtSpot, id }));
  const on = onCourt(s);
  const set = spotsNow(s);
  if (set) return Object.entries(set).map(([id, spot]) => ({ spot, id })).sort((a, b) => a.spot - b.spot);
  // Spot by spot, the spots are kept with the game (the same on every device), not by what this screen showed last.
  return stickySpots(s.groups.map((g, i) => ({ ids: on[i], spots: g.spots })), s.players, s.bySpot ? null : previous, s.homes ?? null);
}

/**
 * Everyone's time at the end if the game goes as planned from here: subs on
 * time (a waiting one now), the next-sub pick and the closing five included.
 * `openSec` is flex time with nobody picked yet, which isn't in anyone's total.
 */
export function projectMinutes(s: LiveState): { sec: Record<string, number>; openSec: number; flexAtSec: number | null } {
  const sec = { ...s.playedSec };
  const slots = shiftSlots(s.settings);
  const startOf = (i: number) => (minutesBefore(s.settings, slots[i].period) + slots[i].startMin) * 60;
  const firstFlex = firstFlexShift(s);
  const flexAtSec = firstFlex === null ? null : startOf(firstFlex);
  let openSec = 0;
  if (s.phase === "final") return { sec, openSec, flexAtSec };
  const from = currentShift(s);
  const elapsed = elapsedGameSec(s);
  let x: LiveState = { ...s, runningSince: null, undo: [] };
  for (let i = Math.max(0, from); i < slots.length; i++) {
    const at = Math.max(elapsed, startOf(i));
    x = { ...x, phase: "live", half: slots[i].period, clockSec: minutesBefore(s.settings, slots[i].period + 1) * 60 - at, undo: [] };
    for (let made = -1; x.subsMade < i && made !== x.subsMade; ) {
      made = x.subsMade;
      x = makeSub(x, 0);
    }
    const left = startOf(i) + slots[i].minutes * 60 - at;
    if (slots[i].flex && !flexDone(x)) openSec += left;
    else for (const id of onCourtIds(x)) sec[id] = (sec[id] ?? 0) + left;
  }
  return { sec, openSec, flexAtSec };
}

// ── Rebalance rest of game ───────────────────────────────────────────────

/** Shift index where a rebalanced plan starts, and seconds left in the current one. */
function planStart(s: LiveState): { first: number; currentLeftSec: number } {
  const cur = currentShift(s);
  if (s.phase === "halftime") return { first: cur, currentLeftSec: 0 };
  const slot = shiftSlots(s.settings)[cur];
  const end = (minutesBefore(s.settings, slot.period) + slot.startMin + slot.minutes) * 60;
  return { first: cur + 1, currentLeftSec: Math.max(0, end - elapsedGameSec(s)) };
}

/** The current five in spot order (spot 1 first). */
function fiveBySpot(s: LiveState): string[] {
  return courtSpots(s)
    .slice()
    .sort((a, b) => (a.spot ?? 9) - (b.spot ?? 9))
    .map((x) => x.id);
}

/**
 * Plan the rest of the game from where it is now. `targets` are this game's
 * minute targets (lib/basketball-targets.ts). Returns the plan for preview;
 * applyRebalance switches the game to it.
 */
export function planRebalance(
  s: LiveState,
  targets: Map<string, { targetSec: number }>,
  rules: RebalanceRules,
  nameOf: (id: string) => string = (id) => id,
): RebalanceResult & { firstShift: number } {
  const { first, currentLeftSec } = planStart(s);
  const planned = shiftSlots(s.settings).filter((x, i) => i >= first && !x.flex).map((x) => x.minutes * 60);
  const on = new Set(onCourtIds(s));
  // One queue (a plan or the coach's fives): go by the players' own groups.
  const ownRoles = !!s.script || (s.groups.length === 1 && s.groups[0].key === CUSTOM_GROUP.key);
  const groups = ownRoles ? groupsFor(s.settings) : s.groups;
  const available = s.players.filter((p) => !s.outIds.includes(p.id));
  const result = rebalance(
    {
      players: available.map((p) => ({
        id: p.id,
        group: ownRoles ? p.role : groupOf(s, p.id)?.key ?? p.role,
        playedSec: s.playedSec[p.id] ?? 0,
        targetSec: targets.get(p.id)?.targetSec ?? 0,
        on: on.has(p.id) && s.phase !== "halftime" ? true : on.has(p.id),
        stintSec: stintSec(s, p.id),
      })),
      spotOrder: fiveBySpot(s),
      currentLeftSec,
      shifts: planned,
      groups,
      rules,
    },
    nameOf,
  );
  return { ...result, firstShift: first };
}

/** Switch the game to a rebalanced plan (Undo steps back to before it). */
export function applyRebalance(s: LiveState, now: number, plan: { shifts: string[][]; firstShift: number }): LiveState {
  return withUndo(s, now, (x) => {
    const five = fiveBySpot(x);
    const available = x.players.filter((p) => !x.outIds.includes(p.id)).map((p) => p.id);
    const script = [...Array.from({ length: plan.firstShift }, () => five), ...plan.shifts];
    return {
      ...x,
      groups: [CUSTOM_GROUP],
      script,
      queues: [[...five, ...available.filter((id) => !five.includes(id))]],
      starts: [0],
      subsMade: plan.firstShift - 1,
      nextFive: null,
      offPlan: false,
    };
  });
}
