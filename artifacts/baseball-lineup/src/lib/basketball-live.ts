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

import { basketsFrom, withoutBasket, type Basket } from "@workspace/scoring/basketball";
import { placeInSpots, rebalance, type RebalanceResult, type RebalanceRules } from "./basketball-rebalance.ts";
import { anyOwnHome, asCourtSpot, fitsTheRule, homeSpotOf, type PlacementPlayer } from "./basketball-placement.ts";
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
  subSplit,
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
  /**
   * Where the players on court stand, as last drawn: saved at Start and after
   * every change, so a reload, a second device, the Subs page and the next-sub
   * line all start from the same floor and carry it forward (whoever stays on
   * keeps their spot). Only trusted while it names exactly the players on
   * court (floorNow); a game saved without it is drawn as before until its
   * next change.
   */
  floor?: Record<string, CourtSpot> | null;
  /** Who was out of the game, so Undo knows a player who was out from one who wasn't here yet. */
  outIds?: string[];
  /** The coach's locks and hand moves, so Undo takes them back with the plan they sit on. Null = none; missing = an older snapshot. */
  lockedShifts?: number[] | null;
  handMoves?: { shift: number; playerId: string }[] | null;
  /**
   * The plan as it stood before the coach's own subs during this shift. Those
   * change only the rest of the shift: at the next sub the plan's five come
   * on, and the plan carries on as if they hadn't happened.
   */
  planned?: PlannedLineup | null;
}

/** The plan for one shift (`shift` = subsMade), kept while the coach's own five are on. */
export interface PlannedLineup {
  shift: number;
  queues: string[][];
  starts: number[];
  script: string[][] | null;
  homes?: Record<string, CourtSpot>;
  /** Whether the game was off the plan before (so the banner goes once the plan's five are back on). */
  offPlan: boolean;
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
  /** True after a change the plan didn't call for (offers Rebalance). */
  offPlan?: boolean;
  /**
   * The last changes saved from the game page, by id. Every device keeps them
   * when it changes the game, so a copy without one was saved by a device that
   * never heard of that change (lib/basketball-live-edit.ts).
   */
  pageEdits?: string[];
  /** Shifts the coach locked before the game (numbers as in shiftSlots): Rebalance keeps their five and counts their minutes. */
  lockedShifts?: number[];
  /** Players the coach placed by hand in a shift of the plan (before the game, or for a shift still ahead): shown as the coach's move. */
  handMoves?: { shift: number; playerId: string }[];
  /** Each time our five on court changed (game seconds), for minutes together by lineup. */
  lineupLog?: { at: number; on: string[] }[];
}

export interface ScoreEvent {
  team: "us" | "them";
  pts: number;
  half: number;
  at: number;
  on: string[];
  /** Our player who scored, when the scorer said (setScorer). Never changes the score or plus/minus. */
  by?: string;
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

/** The baskets so far, oldest first, with the minus button's corrections taken off (the newest one still standing first). */
export function baskets(s: Pick<LiveState, "scoreLog">): Basket[] {
  return basketsFrom(s.scoreLog ?? []);
}

/** Say (or change, or with null take back) who scored one of our baskets; `id` is from `baskets`. */
export function setScorer(s: LiveState, id: number, playerId: string | null): LiveState {
  const basket = baskets(s).find((b) => b.id === id);
  if (!basket || basket.team !== "us" || basket.by === playerId) return s;
  if (playerId !== null && !s.players.some((p) => p.id === playerId)) return s;
  const scoreLog = s.scoreLog!.map((e, i) => {
    if (i !== id) return e;
    const { by: _, ...rest } = e;
    return playerId === null ? rest : { ...rest, by: playerId };
  });
  return { ...s, scoreLog };
}

/** The newest basket still standing, either team's: what undoLastBasket takes back. */
export function lastBasket(s: Pick<LiveState, "scoreLog">): Basket | null {
  return baskets(s).at(-1) ?? null;
}

/**
 * Take back a basket: the points, who scored it, plus/minus and the families'
 * page. Nothing else changes (not subs, fouls, timeouts or the clock), so it
 * works in any phase. Pass the basket the button showed: if another device has
 * scored since, theirs stays, and if that basket has already changed or gone,
 * nothing happens.
 */
export function undoLastBasket(s: LiveState, seen: Basket | null = lastBasket(s)): LiveState {
  const b = seen && baskets(s).find((x) => x.id === seen.id);
  if (!b || b.team !== seen.team || b.pts !== seen.pts || b.half !== seen.half || b.at !== seen.at) return s;
  const score = { us: s.score?.us ?? 0, them: s.score?.them ?? 0 };
  return { ...s, score: { ...score, [b.team]: Math.max(0, score[b.team] - b.pts) }, scoreLog: withoutBasket(s.scoreLog!, b.id) };
}

/** Points by player, for the baskets someone was credited with. */
export function playerPoints(s: Pick<LiveState, "scoreLog">): Record<string, number> {
  const points: Record<string, number> = {};
  for (const b of baskets(s)) if (b.by) points[b.by] = (points[b.by] ?? 0) + b.pts;
  return points;
}

/**
 * Plus/minus by player so far this game: our points minus theirs while each
 * player was on court. Worked out from the score log the same way as
 * Statistics → Lineups (the first five on court, corrections and Undo included).
 */
export function playerPlusMinus(s: Pick<LiveState, "scoreLog">): Record<string, number> {
  const pm: Record<string, number> = {};
  for (const e of s.scoreLog ?? []) {
    if (e.pts === 0) continue;
    const d = e.team === "us" ? e.pts : -e.pts;
    for (const id of e.on.slice(0, 5)) pm[id] = (pm[id] ?? 0) + d;
  }
  return pm;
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
    ...(input.lockedShifts?.length ? { lockedShifts: [...input.lockedShifts] } : {}),
    ...(input.handMoves?.length ? { handMoves: input.handMoves.map((m) => ({ ...m })) } : {}),
    ...(!script && (input.homes ?? input.starterSpots) ? { homes: { ...(input.homes ?? input.starterSpots) } } : {}),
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
  // At Start the floor as drawn is saved, so every device and every later sub starts from it.
  const floor = s.phase === "pregame" && !s.script && !floorNow(s) ? { floor: asFloor(spotsAsIs(s)) } : {};
  return { ...s, ...floor, phase: "live", runningSince: s.runningSince ?? now, starterIds, timeoutBy: null };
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
  return five.length ? placeInSpots(fiveBySpot(s), five, groupsFor(s.settings), role, (id) => homeIn(s, id), (id) => coachSpotIn(s, id)) : [];
}

/**
 * A player's home spot in this game: where the coach put them, else their
 * own; null = none. Always null on a team where no player has a home spot of
 * their own: there the home-spot rule is off, and everything that asks this
 * works as it did before there were home spots.
 */
export function homeIn(s: Pick<LiveState, "players" | "homes">, id: string): CourtSpot | null {
  if (!anyOwnHome(s.players)) return null;
  const player = s.players.find((p) => p.id === id);
  return player ? homeSpotOf(player, s.homes) : asCourtSpot(s.homes?.[id]);
}

/** Where the coach put this player in this game (a starter spot, the fives, a move on court); null = nowhere. */
function coachSpotIn(s: Pick<LiveState, "homes">, id: string): CourtSpot | null {
  return asCourtSpot(s.homes?.[id]);
}

/** The players as the home-spot rule sees them (free within their own group without a home spot). */
function forPlacement(s: LiveState, ids: string[]): PlacementPlayer[] {
  const groups = groupsFor(s.settings);
  return ids.map((id) => {
    const role = s.players.find((p) => p.id === id)?.role;
    return { id, home: homeIn(s, id), groupSpots: groups.find((g) => g.key === role)?.spots };
  });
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
  // With home spots: an open place goes to the first of them who can play it within a step of home.
  if (![...picks, ...fill].some((id) => homeIn(s, id) !== null)) return [...picks, ...fill].slice(0, 5);
  const five = [...picks];
  while (five.length < 5 && fill.length) {
    const k = Math.max(0, fill.findIndex((id) => fitsTheRule({ players: forPlacement(s, [...five, id]) })));
    five.push(...fill.splice(k, 1));
  }
  return five;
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
  if (s.homes) match((a, b) => !!s.homes![a] && s.homes![a] === s.homes![b]);
  // Home spots: whoever comes in takes the place of someone at their own spot, then one next to it.
  const spotOf = (id: string) => (on.length === 5 ? on.indexOf(id) + 1 : 0);
  const stepsTo = (a: string, b: string) => {
    const home = homeIn(s, a);
    return home !== null && spotOf(b) > 0 ? Math.abs(home - spotOf(b)) : null;
  };
  match((a, b) => role(a) === role(b) && stepsTo(a, b) === 0);
  match((a, b) => role(a) === role(b) && stepsTo(a, b) === 1);
  match((a, b) => role(a) === role(b));
  match((a, b) => stepsTo(a, b) === 0);
  match((a, b) => stepsTo(a, b) === 1);
  outs.forEach((out, i) => ins[i] && pairs.push({ in: ins[i], out }));
  return pairs;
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

/** The game with its plan as planned (before the coach's own subs this shift), for working out the next subs. */
function asPlanned(s: LiveState): LiveState {
  const p = s.planned;
  if (!p || p.shift !== s.subsMade) return s;
  return { ...s, queues: p.queues, starts: p.starts, script: p.script, homes: p.homes, offPlan: p.offPlan, planned: null };
}

/** Keep this plan for the shift, unless one is kept already. */
function keepPlan(s: LiveState, plan: LiveState, shift: number): PlannedLineup {
  if (s.planned && s.planned.shift === shift) return s.planned;
  return { shift, queues: plan.queues, starts: plan.starts, script: plan.script ?? null, ...(plan.homes ? { homes: plan.homes } : {}), offPlan: plan.offPlan ?? false };
}

/** The next planned sub changes nobody: the plan keeps the five that are on (the coach's own pick doesn't count). */
function plannedNoChange(x: LiveState): boolean {
  if (nextFiveIds(x) || flexIsNext(x) || flexDone(x)) return false;
  const five = plannedNextFive(asPlanned(x));
  const on = onCourtIds(x);
  return five.length === on.length && five.every((id) => on.includes(id));
}

/** That sub, made quietly. */
function quietSub(x: LiveState): LiveState {
  const p = asPlanned(x);
  return { ...p, ...planAdvanced(p), subsMade: x.subsMade + 1, planned: null };
}

/**
 * Sub times that have come and change nobody, made quietly so the plan
 * doesn't fall behind (and the later subs still come): the coach already put
 * the plan's five on early, or the plan (e.g. after Rebalance or an edit)
 * keeps the same five on.
 */
function caughtUp(s: LiveState): LiveState {
  let x = s;
  while (x.subsMade < currentShift(x) && plannedNoChange(x)) x = quietSub(x);
  return x;
}

/**
 * Also the sub times still to come in this period that change nobody, when a
 * later sub in this period comes after them: so "next sub" (and Sub now) is
 * the next real change. If nothing changes for the rest of the period, it's
 * left as it is: no more subs this half.
 */
function skipAhead(s: LiveState): LiveState {
  let x = caughtUp(s);
  if (x.phase === "final") return x;
  const slots = shiftSlots(x.settings);
  const period = x.phase === "halftime" ? x.half + 1 : x.half;
  while (slots[x.subsMade + 1]?.period === period && slots[x.subsMade + 2]?.period === period && plannedNoChange(x)) x = quietSub(x);
  return x;
}

/**
 * A change to who's in the game (out, back in, added to court, a trade): made
 * to the game, and the same way to the plan kept for this shift, so an early
 * sub still changes only the rest of the shift afterwards.
 */
function alsoOnPlan(x: LiveState, change: (y: LiveState) => LiveState): LiveState {
  const next = change(x);
  const kept = x.planned;
  if (!kept || kept.shift !== x.subsMade) return next;
  const plan = change(asPlanned(x));
  return { ...next, planned: { ...kept, queues: plan.queues, starts: plan.starts, script: plan.script ?? null, ...(plan.homes ? { homes: plan.homes } : {}) } };
}

/** The plan once its next sub is made (as Sub made does, without the coach's pick). */
function planAdvanced(p: LiveState): Pick<Lineup, "queues" | "starts"> {
  return p.script ? { queues: [scriptedNext(p)], starts: [0] } : { queues: p.queues, starts: advanced(p) };
}

/**
 * The coach's own five on court for the rest of this shift. Who comes in
 * takes the place of who goes out, but only until the next sub: the plan is
 * kept, so at the next sub its five come on (someone who came in early and is
 * planned for that shift just stays on) and later subs don't change. With
 * `asSub` this is also the shift's sub, made the coach's way.
 */
function coachFive(x: LiveState, ids: string[], chosen: { in: string; out: string }[] | undefined, asSub: boolean): LiveState {
  const plan = asPlanned(x);
  if (!asSub) {
    return { ...x, ...queuesWith(x, ids, chosen), planned: keepPlan(x, plan, x.subsMade) };
  }
  // The shift's planned sub, made as planned, then the coach's five in place of the plan's.
  const subsMade = currentShift(x);
  const made: LiveState = { ...plan, ...planAdvanced(plan), subsMade };
  return { ...made, ...queuesWith(made, ids, chosen), subsMade, planned: keepPlan({ ...x, planned: null }, made, subsMade) };
}

/** The queues once this five is on: each pair trades places, so the rotation carries on from the new group. */
function queuesWith(s: LiveState, ids: string[], chosen?: { in: string; out: string }[]): Pick<Lineup, "queues" | "homes"> {
  const pairs = pairsForFive(s, ids, chosen);
  const trade = new Map(pairs.flatMap((p) => [[p.in, p.out], [p.out, p.in]] as [string, string][]));
  return { queues: s.queues.map((q) => q.map((id) => trade.get(id) ?? id)), ...tradeHomes(s, pairs) };
}

/**
 * Put the coach's five in now, as one sub (one Undo). When a planned sub is
 * waiting, this is that sub; otherwise the next one still comes at its time.
 */
export function manualSub(s: LiveState, now: number, ids: string[], chosen?: { in: string; out: string }[]): LiveState {
  if (pairsForFive(s, ids).length === 0) return s;
  const due = caughtUp(settle(s, now));
  const waiting = due.phase !== "pregame" && due.subsMade < currentShift(due);
  if (due.phase === "pregame") {
    // Before tip-off the coach's five are the starters, and the plan carries on from them.
    return offPlanChange(s, now, (x) => ({ ...x, ...queuesWith(x, ids, chosen) }), (x) => pairsForFive(x, ids, chosen));
  }
  return offPlanChange(s, now, (x) => ({
    ...coachFive(x, ids, chosen, waiting),
    nextFive: waiting ? null : x.nextFive ?? null,
  }), (x) => pairsForFive(x, ids, chosen));
}

/** Use this five at the next planned sub instead of the plan's (empty = back to the plan). */
export function setNextFive(s: LiveState, ids: string[], chosen?: { in: string; out: string }[]): LiveState {
  if (flexIsNext(s) || flexDone(s)) return s;
  // For the next sub that changes someone (the one the next-sub line shows).
  const shift = skipAhead({ ...s, nextFive: null }).subsMade + 1;
  return { ...s, nextFive: ids.length ? { shift, ids: [...new Set(ids)].slice(0, 5), ...(chosen?.length ? { pairs: chosen } : {}) } : null };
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
      planned: null,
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
export function nextSubPairs(given: LiveState): { in: string; out: string }[] {
  const s = skipAhead(given);
  if (flexDone(s)) return [];
  if (flexIsNext(s)) {
    const five = flexFive(s);
    return five.length ? pairsTo(fiveBySpot(s), five) : [];
  }
  const mine = nextFiveIds(s);
  if (mine) return pairsForFive(s, mine, s.nextFive?.pairs);
  if (s.script && asPlanned(s) === s) return planPairs(s);
  // Read off the floor: whoever comes on is paired with whoever has the spot they take.
  return pairsBySpot(s, makeSub({ ...s, runningSince: null, undo: [] }, 0), planPairs(s));
}

/** The plan's next sub as pairs, before looking at where anyone stands. */
function planPairs(s: LiveState): Pair[] {
  const plan = asPlanned(s);
  if (plan !== s) return pairsForFive(s, plannedNextFive(plan));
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

/** The five the plan puts on at its next sub. */
function plannedNextFive(p: LiveState): string[] {
  return p.script ? scriptedNext(p).slice(0, 5) : onCourtIds({ ...p, starts: advanced(p) });
}

/** Change how many players sub at a time for the rest of the game. */
export function setSubSize(s: LiveState, subSize: number): LiveState {
  return { ...s, settings: { ...s.settings, subSize: Math.max(1, Math.min(5, Math.floor(subSize))) } };
}

/** Who the next planned sub brings in and takes out. */
export function nextSub(given: LiveState): { in: string[]; out: string[] } {
  const s = skipAhead(given);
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
  const after = new Set(plannedNextFive(asPlanned(s)));
  return { in: [...after].filter((id) => !before.has(id)), out: [...before].filter((id) => !after.has(id)) };
}

/**
 * Is a planned sub waiting? It is once the clock reaches a new shift that
 * hasn't had its sub yet (jumping ahead counts for the next one). The flex
 * has one only when the coach has picked who's in.
 */
export function subDue(s: LiveState): boolean {
  if (s.phase === "pregame" || s.phase === "final") return false;
  const x = caughtUp(s);
  return x.subsMade < currentShift(x) && nextSub(x).in.length > 0;
}

/**
 * Seconds of game clock until the next sub that will really happen in this
 * half, or null if none is left. A sub time where nobody changes is skipped:
 * after an early Sub now the next shift's sub was already made, and if the
 * coach already put the next five on it's made quietly. The flex counts only
 * once the coach has picked who's in.
 */
export function secondsToNextSub(s: LiveState): number | null {
  if (s.phase !== "live" && s.phase !== "pregame") return null;
  const length = periodLength(s.settings, s.half) * 60;
  const elapsed = length - s.clockSec;
  for (const x of shiftSlots(s.settings)) {
    if (x.period !== s.half || x.startMin * 60 <= elapsed + EPS) continue;
    if (subDue({ ...s, phase: "live", clockSec: length - x.startMin * 60 })) return x.startMin * 60 - elapsed;
  }
  return null;
}

function lineup(s: LiveState): Lineup {
  return { queues: s.queues, starts: s.starts, subsMade: s.subsMade, groups: s.groups, script: s.script ?? null, offPlan: s.offPlan ?? false, nextFive: s.nextFive ?? null, homes: s.homes, spotsSet: s.spotsSet ?? null, floor: s.floor ?? null, outIds: s.outIds, planned: s.planned ?? null, lockedShifts: s.lockedShifts ?? null, handMoves: s.handMoves ?? null };
}

/** A state with these marks (none = the fields left off, as a game without locks has them). */
function withMarks<T extends { lockedShifts?: unknown; handMoves?: unknown }>(x: T, lockedShifts: number[] | null | undefined, handMoves: { shift: number; playerId: string }[] | null | undefined): T {
  const { lockedShifts: _l, handMoves: _h, ...rest } = x;
  return { ...rest, ...(lockedShifts?.length ? { lockedShifts } : {}), ...(handMoves?.length ? { handMoves } : {}) } as T;
}

/**
 * Every change to the lineup goes through here: Undo gets the lineup before
 * it, and the floor is carried forward to the players now on court.
 * `inFor`: who the coach said goes in for whom (they take that spot).
 */
function withUndo(s: LiveState, now: number, change: (s: LiveState) => LiveState, inFor?: (s: LiveState) => Pair[]): LiveState {
  // Sub times that came and changed nobody are made first, so a change is made to the plan as it is now.
  const settled = caughtUp(settle(s, now));
  const pairs = inFor ? inFor(settled) : [];
  return { ...carryFloor(settled, change(settled), pairs), undo: [...settled.undo, lineup(settled)].slice(-30) };
}

/** A change the plan didn't call for, so Rebalance is offered. */
function offPlanChange(s: LiveState, now: number, change: (s: LiveState) => LiveState, inFor?: (s: LiveState) => Pair[]): LiveState {
  return withUndo(s, now, (x) => ({ ...change(x), offPlan: true }), inFor);
}

/** Make the next planned sub (when it's due, or early to jump ahead). */
export function makeSub(s: LiveState, now: number): LiveState {
  // Decided on the game as it is now, with the subs that change nobody made quietly (see skipAhead).
  const c = skipAhead(settle(s, now));
  if (flexDone(c)) return s;
  if (flexIsNext(c)) return applyFlex(s, now);
  const mine = nextFiveIds(c);
  // From the plan as planned: the coach's own subs this shift were only for this shift.
  if (mine) {
    return offPlanChange(s, now, (x) => {
      const p = asPlanned(skipAhead(x));
      return { ...p, ...queuesWith(p, mine, x.nextFive?.pairs), subsMade: p.subsMade + 1, nextFive: null, planned: null };
    }, (x) => pairsForFive(x, mine, x.nextFive?.pairs));
  }
  // After the coach traded spots on the floor, the plan's usual spots don't fit these five:
  // whoever comes on takes the spot of who they come on for, and nobody who stays is moved.
  return withUndo(s, now, (x) => {
    const p = asPlanned(skipAhead(x));
    return { ...p, ...planAdvanced(p), subsMade: p.subsMade + 1, planned: null };
  }, (x) => (spotsNow(x) ? planPairs(skipAhead(x)) : []));
}

/** Skip a due sub without changing anyone (e.g. it's flex time or the coach wants to wait). */
export function skipSub(s: LiveState, now: number): LiveState {
  return withUndo(s, now, (x) => {
    const subsMade = Math.max(x.subsMade + 1, currentShift(x));
    // Nobody changes now; the plan the coach's own subs were kept against carries on from here.
    const planned = x.planned && x.planned.shift === x.subsMade ? { ...x.planned, shift: subsMade } : x.planned ?? null;
    return { ...x, subsMade, planned };
  });
}

/** Trade two players' places (on court ↔ bench, or across groups). */
export function swapPlayers(s: LiveState, now: number, a: string, b: string): LiveState {
  if (a === b) return s;
  const on = onCourtIds(s);
  const due = caughtUp(settle(s, now));
  // A sub is waiting: the tap changes that sub's five (and the plan), as it always has.
  const waiting = due.phase !== "pregame" && due.subsMade < currentShift(due);
  if (s.phase !== "pregame" && !waiting && on.includes(a) !== on.includes(b) && [a, b].every((id) => s.queues.some((q) => q.includes(id)))) {
    // On court ↔ bench mid-shift: a sub for the rest of this shift, like Manual sub.
    const [out, inn] = on.includes(a) ? [a, b] : [b, a];
    return offPlanChange(s, now, (x) => coachFive(x, onCourtIds(x).map((id) => (id === out ? inn : id)), [{ in: inn, out }], false), () => [{ in: inn, out }]);
  }
  // Otherwise the two trade places, in the plan kept for this shift too.
  return offPlanChange(s, now, (y) => alsoOnPlan(y, (x) => {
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
  }), () => [{ in: a, out: b }, { in: b, out: a }]);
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
  return offPlanChange(s, now, (y) => alsoOnPlan(y, (x) => {
    // The group that's short; with a home spot, the short group nearest to it.
    const short = x.groups.map((g, i) => ({ g, i })).filter(({ g, i }) => (x.queues[i]?.length ?? 0) < g.spots.length);
    const home = homeIn(x, id);
    const far = (g: PositionGroup) => (home === null ? 0 : Math.min(...g.spots.map((spot) => Math.abs(spot - home))));
    const to = short.length ? short.reduce((a, b) => (far(b.g) < far(a.g) ? b : a)).i : -1;
    if (to < 0) return x;
    const moved = x.queues.map((q, i) => removeFrom(q, x.starts[i], id));
    return {
      ...x,
      queues: moved.map((m, i) => (i === to ? [...m.queue, id] : m.queue)),
      starts: moved.map((m) => m.start),
    };
  }));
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

/** Take a player out of the game; the next player in line fills their spot. */
export function takeOut(s: LiveState, now: number, id: string): LiveState {
  return offPlanChange(s, now, (y) => alsoOnPlan(y, (x) => {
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
    const moved = x.queues.map((q, i) => removeFrom(q, x.starts[i], id));
    return {
      ...x,
      queues: moved.map((m) => m.queue),
      starts: moved.map((m) => m.start),
      outIds: [...new Set([...x.outIds, id])],
    };
  }));
}

/** Bring a player back (or add a late arrival) into their group; they're next to go in. */
export function putBack(s: LiveState, now: number, player: BasketballPlayer, role?: BasketballRole): LiveState {
  return offPlanChange(s, now, (y) => alsoOnPlan(y, (x) => {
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
  }));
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
  // Locks and hand moves go back with the plan (a snapshot from before they were kept leaves them as they are).
  const marked = "lockedShifts" in previous ? withMarks(settled, previous.lockedShifts, previous.handMoves) : settled;
  const { lockedShifts: _l, handMoves: _h, ...before } = previous;
  return {
    ...marked,
    ...before,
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
  return fitsCourt(s, s.spotsSet) ? s.spotsSet : null;
}

type Pair = { in: string; out: string };
type Floor = Record<string, CourtSpot>;

/** Do these spots name exactly the players on court, each at a spot of their own? */
function fitsCourt(s: LiveState, spots: Floor): boolean {
  const on = onCourtIds(s);
  const ids = Object.keys(spots);
  return on.length === ids.length && on.every((id) => spots[id]) && new Set(Object.values(spots)).size === ids.length;
}

const sameSpots = (a: Floor, b: Floor) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((id) => a[id] === b[id]);

/**
 * The saved floor, while it's for exactly the players on court; null when
 * there is none to trust (a game saved before floors were, or a page from
 * before then changed who's on) and the floor is drawn as it was before.
 * A page from before then that moves a player writes only `spotsSet`: this
 * code always writes the two the same, so when they differ that move is newer.
 */
export function floorNow(s: LiveState): Floor | null {
  if (s.script || !s.floor || !fitsCourt(s, s.floor)) return null;
  const set = spotsNow(s);
  return set && !sameSpots(set, s.floor) ? set : s.floor;
}

const asFloor = (spots: { spot: CourtSpot | null; id: string }[]): Floor | null =>
  spots.length > 0 && spots.every((x) => x.spot !== null) ? Object.fromEntries(spots.map((x) => [x.id, x.spot as CourtSpot])) : null;

/**
 * The game after a change, with its floor carried forward from the one
 * before: whoever stays on keeps their spot, whoever the coach sent in for
 * someone (`pairs`) takes theirs, and the rest are placed the way the game
 * page places them (stickySpots, as spotsByShift calls it). Then every reader
 * of the saved game agrees with the game page and with each other.
 */
function carryFloor(before: LiveState, after: LiveState, pairs: Pair[] = []): LiveState {
  // The change set the floor itself (the coach moved a player).
  if (after.floor !== before.floor) return after;
  if (after.script) return { ...after, floor: asFloor(spotsAsIs(after)), spotsSet: null };
  const was = asFloor(spotsAsIs(before)) ?? {};
  const on = onCourt(after);
  const ids = on.flat();
  const previous = new Map<string, CourtSpot>(ids.flatMap((id) => (was[id] ? [[id, was[id]] as [string, CourtSpot]] : [])));
  for (const p of pairs) {
    const spot = was[p.out];
    if (spot && ids.includes(p.in) && !ids.includes(p.out) && !previous.has(p.in) && ![...previous.values()].includes(spot)) previous.set(p.in, spot);
  }
  // Everyone is accounted for (the coach said who goes in for whom): exactly those spots, nobody else moves.
  const told = pairs.length > 0 && ids.length > 0 && ids.every((id) => previous.has(id)) && new Set(previous.values()).size === ids.length;
  const floor = told
    ? Object.fromEntries(previous)
    : asFloor(stickySpots(after.groups.map((g, i) => ({ ids: on[i] ?? [], spots: g.spots })), after.players, previous, after.homes ?? null));
  const sameFive = ids.length === Object.keys(was).length && ids.every((id) => was[id]);
  // The coach's traded spots were for the five who were on: the floor carries them on from here.
  return { ...after, floor, ...(sameFive ? {} : { spotsSet: null }) };
}

/**
 * Who goes in for whom between two floors: each player coming on with
 * whoever had the spot they take, then the rest in `fallback`'s order.
 */
function pairsBySpot(before: LiveState, after: LiveState, fallback: Pair[]): Pair[] {
  const was = spotsAsIs(before);
  const now = spotsAsIs(after);
  const outs = was.map((x) => x.id).filter((id) => !now.some((x) => x.id === id));
  const ins = now.filter((x) => !was.some((y) => y.id === x.id));
  if (ins.some((x) => x.spot === null) || was.some((x) => x.spot === null)) return fallback;
  const pairs: Pair[] = [];
  const left: string[] = [];
  for (const x of [...ins].sort((a, b) => (a.spot ?? 9) - (b.spot ?? 9))) {
    const out = was.find((y) => y.spot === x.spot)?.id;
    if (out && outs.includes(out)) pairs.push({ in: x.id, out });
    else left.push(x.id);
  }
  const free = outs.filter((id) => !pairs.some((p) => p.out === id));
  const rank = (id: string) => { const k = fallback.findIndex((p) => p.in === id); return k < 0 ? fallback.length : k; };
  left.sort((a, b) => rank(a) - rank(b)).forEach((id, j) => free[j] && pairs.push({ in: id, out: free[j] }));
  // In the order the line always listed them, where it can.
  const order = (p: Pair) => { const k = fallback.findIndex((q) => q.out === p.out); return k < 0 ? fallback.length : k; };
  return pairs.sort((a, b) => order(a) - order(b));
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
      const other = queue[to - 1];
      [queue[from - 1], queue[to - 1]] = [queue[to - 1], queue[from - 1]];
      // With home spots: remembered as their spots for this game, so a later Rebalance keeps them there.
      if (!anyOwnHome(x.players)) return { ...x, queues: [queue] };
      return { ...x, queues: [queue], homes: { ...x.homes, [id]: to, ...(other ? { [other]: from } : {}) } };
    });
  }
  const other = Object.keys(before).find((x) => before[x] === to);
  const after = { ...before, [id]: to, ...(other ? { [other]: from } : {}) };
  const moved = { [id]: to, ...(other ? { [other]: from } : {}) };
  // Undo goes back to exactly the spots before, so those are set too.
  return withUndo({ ...s, spotsSet: before, floor: before }, now, (x) => ({ ...x, spotsSet: after, floor: after, homes: { ...x.homes, ...moved } }));
}

/** The on-court players at the 1–5 spots, keeping spots from `previous` where they can. */
export function courtSpots(s: LiveState, previous: Map<string, CourtSpot> | null = null): { spot: CourtSpot | null; id: string }[] {
  // Following a plan: a sub time that changes nobody (the plan keeps the same five on) is made quietly, and may
  // still be waiting for the next action. The plan's spots for that shift show from the moment its time comes,
  // so two players the plan trades between spots do trade on the floor.
  return spotsAsIs(s.script && s.phase === "live" ? caughtUp(s) : s, previous);
}

/** courtSpots for the state exactly as it stands. Everything in this file uses this one (caughtUp reads spots itself). */
function spotsAsIs(s: LiveState, previous: Map<string, CourtSpot> | null = null): { spot: CourtSpot | null; id: string }[] {
  // The coach's plan says who plays where.
  if (s.script) return (s.queues[0] ?? []).slice(0, 5).map((id, k) => ({ spot: (k + 1) as CourtSpot, id }));
  const on = onCourt(s);
  // The floor as saved, then (games from before it was) the coach's traded spots, then from scratch.
  const set = floorNow(s) ?? spotsNow(s);
  if (set) return Object.entries(set).map(([id, spot]) => ({ spot, id })).sort((a, b) => a.spot - b.spot);
  return stickySpots(s.groups.map((g, i) => ({ ids: on[i], spots: g.spots })), s.players, previous, s.homes ?? null);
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
      x = caughtUp(x);
      if (x.subsMade < i) x = makeSub(x, 0);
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
  return spotsAsIs(s)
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
  // Locked shifts still to come keep the five the plan has for them now.
  const plannedAt = shiftSlots(s.settings).flatMap((x, i) => (i >= first && !x.flex ? [i] : []));
  const kept = s.lockedShifts?.some((i) => plannedAt.includes(i)) ? upcomingPlan(s).shifts : [];
  // As written, where the game follows a written plan: a locked player who's out then leaves a place to fill, and Rebalance says who took it.
  const locked = plannedAt.map((i, j) => (s.lockedShifts?.includes(i) && kept[j]?.length ? (s.script?.[i]?.length === 5 ? s.script[i] : kept[j]) : null));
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
        home: homeIn(s, p.id),
        coachSpot: coachSpotIn(s, p.id),
        ownHome: asCourtSpot(p.position),
      })),
      spotOrder: fiveBySpot(s),
      currentLeftSec,
      shifts: planned,
      groups,
      rules,
      ...(locked.some(Boolean) ? { locked } : {}),
    },
    nameOf,
  );
  // With locks or hand moves the coach reads the plan table (livePlanRows), whose rows are the plan's own
  // shift numbers: the messages count the same way. Without them they count from the next sub, as before.
  const marked = !!(s.lockedShifts?.length || s.handMoves?.length);
  const warnings = marked ? result.warnings.map((w) => w.replace(/^Shift (\d+)/, (all, n) => (plannedAt[Number(n) - 1] === undefined ? all : `Shift ${plannedAt[Number(n) - 1] + 1}`))) : result.warnings;
  return { ...result, warnings, firstShift: first };
}

/** Switch the game to a rebalanced plan (Undo steps back to before it). */
export function applyRebalance(s: LiveState, now: number, plan: { shifts: string[][]; firstShift: number }): LiveState {
  return withUndo(s, now, (x) => scripted(x, plan));
}

/** The game following this plan from here (no Undo step of its own: the caller's action is the step). */
function scripted(x: LiveState, plan: { shifts: string[][]; firstShift: number }): LiveState {
  {
    const five = fiveBySpot(x);
    const available = x.players.filter((p) => !x.outIds.includes(p.id)).map((p) => p.id);
    const script = [...Array.from({ length: plan.firstShift }, () => five), ...plan.shifts];
    // A hand move stays marked while its shift is locked or comes out exactly as it was.
    const was = x.handMoves?.length ? upcomingPlan(x) : null;
    const handMoves = x.handMoves?.filter((m) => {
      if (m.shift < plan.firstShift || x.lockedShifts?.includes(m.shift)) return true;
      const before = was && was.firstShift === plan.firstShift ? was.shifts[shiftsAhead(x).indexOf(m.shift)] : undefined;
      return JSON.stringify(before) === JSON.stringify(plan.shifts[shiftsAhead(x).indexOf(m.shift)]);
    });
    const { handMoves: _h, ...kept } = x;
    return {
      ...kept,
      ...(handMoves?.length ? { handMoves } : {}),
      groups: [CUSTOM_GROUP],
      script,
      queues: [[...five, ...available.filter((id) => !five.includes(id))]],
      starts: [0],
      subsMade: plan.firstShift - 1,
      nextFive: null,
      offPlan: false,
      planned: null,
    };
  }
}

// ── Changing subs from the game page ─────────────────────────────────────

/**
 * The rest of the game as it's planned now: the five for each sub time still
 * to come (the flex left out), in spot order, from the same shift Rebalance
 * starts at. applyRebalance switches the game to an edited copy.
 */
export function upcomingPlan(s: LiveState): { shifts: string[][]; firstShift: number } {
  const { first } = planStart(s);
  if (s.phase === "final" || s.phase === "pregame") return { shifts: [], firstShift: first };
  const slots = shiftSlots(s.settings);
  const startOf = (i: number) => (minutesBefore(s.settings, slots[i].period) + slots[i].startMin) * 60;
  const elapsed = elapsedGameSec(s);
  const shifts: string[][] = [];
  let x: LiveState = { ...s, runningSince: null, undo: [] };
  for (let i = first; i < slots.length; i++) {
    if (slots[i].flex) continue;
    const at = Math.max(elapsed, startOf(i));
    x = { ...x, phase: "live", half: slots[i].period, clockSec: minutesBefore(s.settings, slots[i].period + 1) * 60 - at, undo: [] };
    for (let made = -1; x.subsMade < i && made !== x.subsMade; ) {
      made = x.subsMade;
      x = caughtUp(x);
      if (x.subsMade < i) x = makeSub(x, 0);
    }
    shifts.push(fiveBySpot(x));
  }
  return { shifts, firstShift: first };
}

/** The planned shifts still ahead that can be locked or changed by hand (shift numbers as in shiftSlots). */
export function shiftsAhead(s: LiveState): number[] {
  if (s.phase === "final" || s.phase === "pregame") return [];
  const { first } = planStart(s);
  return shiftSlots(s.settings).flatMap((x, i) => (i >= first && !x.flex ? [i] : []));
}

/**
 * During the game: lock or unlock a shift still ahead. The first lock pins
 * the rest of the game as it's planned now (the same fives at the same spots),
 * so Rebalance has something to keep. Unlocking changes only the lock: a hand
 * move stays marked until Rebalance changes that shift. A shift already played, the flex, or one that doesn't exist: no change.
 */
export function lockAhead(s: LiveState, now: number, shift: number, locked: boolean): LiveState {
  return lockSeveralAhead(s, now, [shift], locked);
}

/** During the game: lock or unlock every shift still ahead in one period (the one being played: what's left of it). */
export function lockPeriodAhead(s: LiveState, now: number, period: number, locked: boolean): LiveState {
  const slots = shiftSlots(s.settings);
  return lockSeveralAhead(s, now, shiftsAhead(settle(s, now)).filter((i) => slots[i].period === period), locked);
}

/** One action of the coach's, so one Undo step, however many shifts it locks; Undo restores locks, marks and plan together. */
function lockSeveralAhead(s: LiveState, now: number, shifts: number[], locked: boolean): LiveState {
  const ahead = shiftsAhead(settle(s, now));
  const has = new Set(s.lockedShifts ?? []);
  const wanted = shifts.filter((i) => ahead.includes(i) && has.has(i) !== locked);
  if (wanted.length === 0) return s;
  return withUndo(s, now, (x) => {
    // The first lock pins the rest of the game as it's planned now.
    const pinned = locked && !x.script ? scripted(x, upcomingPlan(x)) : x;
    const lockedShifts = locked
      ? [...new Set([...(pinned.lockedShifts ?? []), ...wanted])].sort((a, b) => a - b)
      : (pinned.lockedShifts ?? []).filter((i) => !wanted.includes(i));
    return withMarks(pinned, lockedShifts, pinned.handMoves);
  });
}

export interface LivePlanRow {
  shift: number;
  period: number;
  /** What the clock reads when the shift starts (seconds left in the period). */
  startClockSec: number;
  minutes: number;
  flex: boolean;
  /** "played": over. "now": on the floor (fixed, like a played one). "coming": still ahead, can be locked or changed. */
  when: "played" | "now" | "coming";
  /** Spot order. Known for the shift on the floor and those coming; empty for played shifts and the flex. */
  five: { spot: CourtSpot; playerId: string }[];
  /** Everyone in the game who isn't in the five; for coming shifts, whoever will have sat longest first. */
  sitting: string[];
  locked: boolean;
  yours: boolean;
  handMoved: string[];
  /** A coming shift that can't be played as written (a player in it is out of the game): who takes whose place as things stand. */
  filled: { outId: string; inId: string }[];
}

/** Every shift of a game in progress as a row, for the Subs tab's plan with locks. */
export function livePlanRows(s: LiveState): LivePlanRow[] {
  const slots = shiftSlots(s.settings);
  const ahead = shiftsAhead(s);
  const plan = upcomingPlan(s);
  const cur = s.phase === "pregame" || s.phase === "final" ? -1 : currentShift(s);
  const here = s.players.filter((p) => !s.outIds.includes(p.id)).map((p) => p.id);
  const sat = new Map(here.map((id) => [id, onCourtIds(s).includes(id) ? 0 : stintSec(s, id)]));
  return slots.map((slot, shift) => {
    const row = ahead.indexOf(shift);
    const when = s.phase === "final" || shift < cur || (shift === cur && s.phase === "halftime") ? "played" : shift === cur ? "now" : "coming";
    const ids = slot.flex ? [] : when === "now" ? fiveBySpot(s) : row >= 0 ? (plan.shifts[row] ?? []) : [];
    const sitting = ids.length ? here.filter((id) => !ids.includes(id)).sort((a, b) => sat.get(b)! - sat.get(a)!) : [];
    if (when === "coming" && ids.length) for (const id of here) sat.set(id, ids.includes(id) ? 0 : sat.get(id)! + slot.minutes * 60);
    const handMoved = when === "coming" ? (s.handMoves ?? []).filter((m) => m.shift === shift && ids.includes(m.playerId)).map((m) => m.playerId) : [];
    const periodMin = minutesBefore(s.settings, slot.period + 1) - minutesBefore(s.settings, slot.period);
    const written = when === "coming" && !slot.flex ? (s.script?.[shift] ?? []) : [];
    const filled = written.length === ids.length ? written.flatMap((outId, k) => (outId !== ids[k] && !ids.includes(outId) ? [{ outId, inId: ids[k] }] : [])) : [];
    return {
      shift,
      period: slot.period,
      startClockSec: Math.round((periodMin - slot.startMin) * 60),
      minutes: slot.minutes,
      flex: slot.flex,
      filled,
      when,
      five: ids.map((playerId, k) => ({ spot: (k + 1) as CourtSpot, playerId })),
      sitting,
      locked: when === "coming" && !slot.flex && !!s.lockedShifts?.includes(shift),
      yours: handMoved.length > 0,
      handMoved,
    };
  });
}

/** For Rebalance's one-line result during a game: of the unlocked coming shifts, how many get a different five, and the lowest and highest end time. */
export function rebalanceSummary(s: LiveState, plan: RebalanceResult & { firstShift: number }): { unlockedShifts: number; changedShifts: number; movedShifts: number; minSec: number; maxSec: number } {
  const before = upcomingPlan(s).shifts;
  const key = (five: string[] | undefined) => [...(five ?? [])].sort().join();
  const times = [...plan.projectedSec.values()];
  return {
    unlockedShifts: shiftsAhead(s).filter((i) => !s.lockedShifts?.includes(i)).length,
    changedShifts: plan.shifts.filter((five, k) => key(five) !== key(before[k])).length,
    // The same five at other spots: not a "changed" shift (nobody's minutes move), counted on its own.
    movedShifts: plan.shifts.filter((five, k) => key(five) === key(before[k]) && JSON.stringify(five) !== JSON.stringify(before[k] ?? [])).length,
    minSec: times.length ? Math.min(...times) : 0,
    maxSec: times.length ? Math.max(...times) : 0,
  };
}

/**
 * During the game: change one shift still ahead by hand. `a` and `b` both in
 * its five trade spots; one in it and one not trade places. Only that shift
 * changes; it locks, and the players placed are remembered. No change when
 * there's nothing to trade or the shift isn't ahead.
 */
export function editAhead(s: LiveState, now: number, shift: number, a: string, b: string): LiveState {
  const edit = (x: LiveState): LiveState | null => {
    const plan = upcomingPlan(x);
    const row = shiftsAhead(x).indexOf(shift);
    const five = plan.shifts[row];
    if (row < 0 || !five?.length || a === b) return null;
    const [i, j] = [five.indexOf(a), five.indexOf(b)];
    const here = (id: string) => x.players.some((p) => p.id === id) && !x.outIds.includes(id);
    if ((i < 0 && j < 0) || !here(a) || !here(b)) return null;
    const next = [...five];
    if (i >= 0) next[i] = b;
    if (j >= 0) next[j] = a;
    const changed = scripted(x, { shifts: plan.shifts.map((f, k) => (k === row ? next : f)), firstShift: plan.firstShift });
    const placed = [a, b].filter((id) => next.includes(id));
    const handMoves = [...(changed.handMoves ?? []).filter((m) => !(m.shift === shift && (placed.includes(m.playerId) || !next.includes(m.playerId)))), ...placed.map((playerId) => ({ shift, playerId }))];
    const lockedShifts = [...new Set([...(changed.lockedShifts ?? []), shift])].sort((p, q) => p - q);
    return withMarks(changed, lockedShifts, handMoves);
  };
  // Decided on the game as the change will find it; then one Undo step for the whole move: five, lock and mark.
  if (!edit(caughtUp(settle(s, now)))) return s;
  return withUndo(s, now, (x) => edit(x) ?? x);
}

/** Who ended up going in for whom after several subs in a row (A for B, then C for A reads as C for B). */
function chainPairs(steps: { in: string; out: string }[][]): { in: string; out: string }[] {
  let pairs: { in: string; out: string }[] = [];
  for (const step of steps) {
    for (const p of step) {
      const earlier = pairs.find((q) => q.in === p.out);
      if (earlier) {
        pairs = pairs.filter((q) => q !== earlier);
        if (earlier.out !== p.in) pairs.push({ in: p.in, out: earlier.out });
      } else {
        pairs.push(p);
      }
    }
  }
  return pairs;
}

export interface UpcomingSub {
  /** The shift it starts (a waiting one: the current shift). */
  shift: number;
  /** The five after it, spot order (the flex: the closing five, empty until picked). */
  five: string[];
  /** Who goes in for whom, as the next-sub line says it; empty when the same five stay on. */
  pairs: { in: string; out: string }[];
  /** Already due: it happens as soon as the coach makes it. */
  waiting?: true;
  flex?: true;
}

/**
 * Every sub still to come, in order, for the court display's Subs page. After
 * anything waiting (a planned sub, or a closing five picked during the flex),
 * one entry for each sub time upcomingPlan lists, in the same order and with
 * the same five (so they line up one for one), each with the next-sub line's
 * own pairs; empty pairs where nobody changes (say, after an early sub). Then
 * the flex if it's still to come. Overtime is left out.
 */
export function upcomingSubs(s: LiveState): UpcomingSub[] {
  if (s.phase === "final" || s.phase === "pregame") return [];
  const { first } = planStart(s);
  const slots = shiftSlots(s.settings);
  const periods = periodsOf(s.settings);
  const startOf = (i: number) => (minutesBefore(s.settings, slots[i].period) + slots[i].startMin) * 60;
  const elapsed = elapsedGameSec(s);
  const out: UpcomingSub[] = [];
  const cur = currentShift(s);
  // In the flex now, closing five not in yet.
  if (s.phase === "live" && slots[cur]?.flex && slots[cur].period <= periods && !flexDone(s)) {
    out.push({ shift: cur, five: flexFive(s), pairs: flexFive(s).length ? nextSubPairs(s) : [], waiting: true, flex: true });
    return out;
  }
  // Step the way the game does: at each sub time, the subs that change nobody
  // are made quietly first (caughtUp), then Sub now only if a sub is due.
  const step = (y: LiveState, steps: { in: string; out: string }[][]): LiveState => {
    const c = caughtUp(y);
    if (!subDue(c)) return c;
    steps.push(nextSubPairs(c));
    return makeSub(c, 0);
  };
  let x: LiveState = { ...s, runningSince: null, undo: [] };
  // Owed from before now (the clock passed a sub time): waiting, one row each.
  for (let n = 0; s.phase === "live" && n < slots.length; n++) {
    const steps: { in: string; out: string }[][] = [];
    const made = x.subsMade;
    x = step(x, steps);
    if (!steps.length || x.subsMade === made) break;
    out.push({ shift: Math.min(x.subsMade, cur), five: fiveBySpot(x), pairs: steps[0], waiting: true });
  }
  for (let i = first; i < slots.length; i++) {
    if (slots[i].period > periods) break;
    const at = Math.max(elapsed, startOf(i));
    x = { ...x, phase: "live", half: slots[i].period, clockSec: minutesBefore(s.settings, slots[i].period + 1) * 60 - at, undo: [] };
    if (slots[i].flex) {
      if (!flexDone(x)) out.push({ shift: i, five: flexFive(x), pairs: flexFive(x).length ? nextSubPairs(x) : [], flex: true });
      break;
    }
    const steps: { in: string; out: string }[][] = [];
    for (let made = -1; x.subsMade < i && made !== x.subsMade; ) {
      made = x.subsMade;
      x = step(x, steps);
    }
    out.push({ shift: i, five: fiveBySpot(x), pairs: chainPairs(steps) });
  }
  return out;
}

/**
 * Everything a sub change depends on: who's here, who's on, the plan, and
 * which shift the clock is in. If it differs from when a change was prepared,
 * the change has to be looked at again. (Scoring, fouls and timeouts don't count.)
 */
export function rotationKey(s: LiveState): string {
  return JSON.stringify([s.phase, s.half, currentShift(s), lineup(s), s.players.map((p) => p.id), s.flexIds ?? null]);
}

/** Who's on and the plan, without the "changed from the plan" flag: for telling whether the lineup changed. */
export function lineupKey(l: Lineup): string {
  return JSON.stringify([l.queues, l.starts, l.subsMade, l.groups ?? null, l.script ?? null, l.nextFive ?? null, l.homes ?? null, l.spotsSet ?? null, l.outIds ?? [], l.planned ?? null, l.lockedShifts ?? null, l.handMoves ?? null]);
}

/**
 * Put another copy's lineup (who's on, the plan) on this game, keeping
 * everything else here: score, fouls, timeouts, minutes. Undo steps back.
 */
export function withLineupFrom(s: LiveState, other: LiveState, now: number): LiveState {
  return withUndo(s, now, (x) => ({
    ...withMarks(x, other.lockedShifts, other.handMoves),
    queues: other.queues,
    starts: other.starts,
    subsMade: other.subsMade,
    groups: other.groups,
    script: other.script ?? null,
    nextFive: other.nextFive ?? null,
    homes: other.homes,
    spotsSet: other.spotsSet ?? null,
    outIds: other.outIds,
    offPlan: other.offPlan ?? false,
    // A coach's own five for the rest of a shift keeps its plan (see coachFive).
    planned: other.planned ?? null,
  }));
}

// ── Fixing who played, after the game ─────────────────────────────────────

/** Each stretch of the game with one five on court, from the lineup log (game seconds). */
export function pastStretches(s: LiveState): { from: number; to: number; on: string[] }[] {
  const log = s.lineupLog ?? [];
  const end = elapsedGameSec(s);
  return log
    .map((l, i) => ({ from: l.at, to: Math.min(end, log[i + 1]?.at ?? end), on: l.on }))
    .filter((x) => x.to > x.from);
}

/**
 * After the game: who was really on court from `from` to `to` (game seconds,
 * one stretch). Minutes move from whoever the game had there to these five,
 * and baskets in that stretch count for their plus/minus. Doing it again with
 * the old five puts everything back.
 */
export function fixStretch(s: LiveState, from: number, to: number, five: string[]): LiveState {
  if (to <= from) return s;
  const covered = (stretches: { from: number; to: number; on: string[] }[]) => {
    const sec: Record<string, number> = {};
    for (const x of stretches) {
      const overlap = Math.min(to, x.to) - Math.max(from, x.from);
      if (overlap > 0) for (const id of x.on) sec[id] = (sec[id] ?? 0) + overlap;
    }
    return sec;
  };
  const before = covered(pastStretches(s));
  const on = [...new Set(five)].sort();
  const playedSec = { ...s.playedSec };
  for (const id of new Set([...Object.keys(before), ...on])) {
    const delta = (on.includes(id) ? to - from : 0) - (before[id] ?? 0);
    if (delta) playedSec[id] = Math.max(0, (playedSec[id] ?? 0) + delta);
  }
  // The log: whatever was on before `from` and after `to` stays; this stretch is the five.
  const log = s.lineupLog ?? [];
  const onAt = (t: number) => [...log].reverse().find((l) => l.at <= t)?.on ?? [];
  const after = onAt(to);
  const kept = [
    ...log.filter((l) => l.at < from),
    { at: from, on },
    ...(log.some((l) => l.at >= to) || to < elapsedGameSec(s) ? [{ at: to, on: after }, ...log.filter((l) => l.at > to)] : []),
  ];
  // Drop entries that don't change the five.
  const lineupLog = kept.filter((l, i) => i === 0 || l.on.join(",") !== kept[i - 1].on.join(","));
  const scoreLog = (s.scoreLog ?? []).map((e) => (e.at >= from && e.at < to ? { ...e, on } : e));
  const starterIds = from === 0 && s.starterIds ? on : s.starterIds;
  return { ...s, playedSec, lineupLog, scoreLog, starterIds };
}
