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
  spotsAhead,
  SPOT_TURNS,
  subsBySpot,
  turnOrder,
  subSplit,
  tradeSpots,
  type CourtSpot,
  type BasketballPlayer,
  type BasketballRole,
  type BasketballSettings,
  type BonusRule,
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
  /**
   * The plan as it stood before the coach's own subs during this shift. Those
   * change only the rest of the shift: at the next sub the plan's five come
   * on, and the plan carries on as if they hadn't happened.
   */
  planned?: PlannedLineup | null;
  /** The coach's fives 1–4 at a time: the rest of the game as laid out. On an Undo step, only when that change laid it out again. */
  turns?: Turns | null;
}

/**
 * The five at spots 1–5 for shift `first` and each one after it (the closing
 * flex left out), for the coach's fives 1–4 at a time. Which spots sub next
 * goes by everyone's minutes over the whole game (spotsAhead), so it's laid out
 * once and kept with the game: every device, a reload and the sheet show the
 * same subs. `key` is what it was made for; when that, or who's on, is no
 * longer so, the rest of the game is laid out again (withTurns).
 */
export interface Turns {
  first: number;
  fives: string[][];
  key: string;
  /** Everyone it was made for. */
  ids: string[];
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
  /**
   * The coach's fives at 1–4 a time (or changed to that during the game), or
   * at five a time with fewer than 10 here at tip-off (subsBySpot):
   * whoever comes in takes the spot of whoever they're in for, and `spotsSet`
   * always holds where the five on court stand. False = the fives at five at a
   * time, until that's changed. Missing = started before this existed (or not
   * the coach's fives): that game keeps the way it started.
   */
  bySpot?: boolean;
  /** True after a change the plan didn't call for (offers Rebalance). */
  offPlan?: boolean;
  /**
   * The last changes saved from the game page, by id. Every device keeps them
   * when it changes the game, so a copy without one was saved by a device that
   * never heard of that change (lib/basketball-live-edit.ts).
   */
  pageEdits?: string[];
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
export const DEFAULT_BONUS: BonusRule = { oneAndOne: BONUS_AT, double: DOUBLE_BONUS_AT, quarter: QUARTER_BONUS_AT };
export const MAX_BONUS_AT = 30;

/**
 * The team's bonus numbers with anything missing or odd replaced by the
 * default, so a game saved before the setting (or a hand-edited one) still works.
 */
export function bonusRule(raw: Partial<BonusRule> | null | undefined): BonusRule {
  const ok = (n: unknown, min: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= MAX_BONUS_AT;
  const oneAndOne = ok(raw?.oneAndOne, 1) ? raw!.oneAndOne : BONUS_AT;
  const double = ok(raw?.double, oneAndOne + 1) ? raw!.double : Math.max(oneAndOne + 1, DOUBLE_BONUS_AT);
  const quarter = ok(raw?.quarter, 1) ? raw!.quarter : QUARTER_BONUS_AT;
  return { oneAndOne, double, quarter };
}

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
export function bonusLabel(teamFouls: number, periods = 2, rule?: Partial<BonusRule> | null): string | null {
  const r = bonusRule(rule);
  if (periods === 4) return teamFouls >= r.quarter ? "Bonus" : null;
  return teamFouls >= r.double ? "Double bonus" : teamFouls >= r.oneAndOne ? "Bonus" : null;
}

/** Whether `team` is shooting the bonus now: from the other team's fouls this period, by this game's numbers. */
export function bonusOf(s: LiveState, team: "us" | "them"): string | null {
  return bonusLabel(teamFoulsOf(s, team === "us" ? "them" : "us"), periodsOf(s.settings), s.settings.bonus);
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
  return withTurns({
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
    ...(!script && input.homes ? { bySpot: subsBySpot(input.settings.subSize, queues[0].length) } : {}),
    phase: "pregame",
    half: 1,
    clockSec: input.settings.halfMinutes * 60,
    runningSince: null,
    playedSec: Object.fromEntries(players.map((p) => [p.id, 0])),
    from: JSON.stringify(input),
    undo: [],
  });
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

/** The coach's picks made up to a full five (or `size`): open spots go to whoever is on court, then the least time. */
function coverFive(s: LiveState, ids: string[], size = 5): string[] {
  const inGame = s.queues.flat();
  const picks = [...new Set(ids)].filter((id) => inGame.includes(id)).slice(0, 5);
  if (picks.length === 0) return [];
  const on = onCourtIds(s);
  const fill = inGame
    .filter((id) => !picks.includes(id))
    .sort((a, b) => Number(on.includes(b)) - Number(on.includes(a)) || (s.playedSec[a] ?? 0) - (s.playedSec[b] ?? 0));
  // With home spots: an open place goes to the first of them who can play it within a step of home.
  if (![...picks, ...fill].some((id) => homeIn(s, id) !== null)) return [...picks, ...fill].slice(0, Math.max(size, picks.length));
  const five = [...picks];
  while (five.length < Math.max(size, picks.length) && fill.length) {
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
  // With only 4 on court (players taken out), four picks are the whole group: made up to five,
  // the fill would bring back the player going off, and nobody would be traded.
  const five = coverFive(s, ids, on.length > 0 && on.length < 5 ? on.length : 5);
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

/** Following the coach's fives, spot by spot (see `bySpot`)? Not once a plan, the flex or a Rebalance takes over. */
function usesSpots(s: LiveState): boolean {
  return !!s.bySpot && !!s.homes && !s.script && s.groups.length === 1;
}

/** …and not five for five, so the rest of the game is laid out ahead (Turns)? */
function usesTurns(s: LiveState): boolean {
  return usesSpots(s) && subsBySpot(s.settings.subSize, s.queues[0].length) && s.queues[0].length > 5;
}

/** Minutes of each shift before the closing flex. */
const plannedLengths = (s: LiveState) => shiftSlots(s.settings).filter((x) => !x.flex).map((x) => x.minutes);

function turnsKey(p: LiveState): string {
  return JSON.stringify([p.settings.subSize ?? 2, plannedLengths(p), [...p.queues[0]].sort().map((id) => [id, p.homes![id] ?? 0])]);
}

/** The layout this game (as planned) is following, or null when it no longer fits. */
function turnsNow(p: LiveState): Turns | null {
  const t = p.turns;
  if (!t || !Array.isArray(t.fives) || t.fives.length === 0 || t.key !== turnsKey(p)) return null;
  const five = t.fives[Math.min(p.subsMade - t.first, t.fives.length - 1)];
  const on = onCourtIds(p);
  return five && five.length === on.length && five.every((id) => on.includes(id)) ? t : null;
}

/** The five that are on as planned, spot 1 first. After the coach's own subs this shift the floor shows theirs, so the plan's spots come from the layout. */
function plannedFive(p: LiveState): string[] {
  const on = onCourtIds(p);
  const last = p.turns?.fives[p.subsMade - p.turns.first];
  const floor = floorNow(p) ?? spotsNow(p);
  const spots: (string | null)[] = [1, 2, 3, 4, 5].map((k) => {
    const id = floor ? on.find((x) => floor[x] === k) : last?.[k - 1];
    return id && on.includes(id) ? id : null;
  });
  const left = on.filter((id) => !spots.includes(id));
  for (const own of [true, false]) spots.forEach((id, k) => {
    if (id !== null) return;
    const j = own ? left.findIndex((x) => p.homes![x] === k + 1) : 0;
    if (j >= 0 && left[j]) spots[k] = left.splice(j, 1)[0];
  });
  return spots.filter((id): id is string => id !== null);
}

/**
 * The game with the rest of it laid out, for the coach's fives spot by spot (subsBySpot).
 * Kept as it is while it still fits; after a change (a trade, someone out or
 * back, other settings) it's laid out again from the five that are on and the
 * minutes so far. Someone well behind (a late arrival) or ahead counts as one
 * shift behind or ahead: they aren't kept on for the rest of the game to catch up.
 * The coach's own subs for the rest of a shift change nothing here.
 */
function withTurns(given: LiveState): LiveState {
  // Someone out before tip-off, and the bench is no longer a five: spot by spot, as Set Lineup would have it.
  const s: LiveState = given.phase === "pregame" && given.bySpot === false && given.homes && !given.script && subsBySpot(given.settings.subSize, given.queues[0].length)
    ? { ...given, bySpot: true, queues: [turnOrder(given.queues[0].map((_, j, q) => q[(given.starts[0] + j) % q.length]), given.homes)], starts: [0] }
    : given;
  if (!usesTurns(s)) return s.turns ? { ...s, turns: null } : s;
  const p = asPlanned(s);
  if (turnsNow(p)) return s;
  const on = plannedFive(p);
  const lengths = plannedLengths(p);
  if (on.length < 5) return s.turns ? { ...s, turns: null } : s;
  const line = bench(p);
  const base = { on, homes: p.homes!, starters: p.starterIds ?? on, players: p.players, settings: p.settings };
  if (p.phase === "pregame" || p.subsMade >= lengths.length) {
    const queue = p.queues[0];
    const next = queue.map((_, j) => queue[(p.starts[0] + 5 + j) % queue.length]).slice(0, line.length);
    return { ...s, turns: { first: p.subsMade, key: turnsKey(p), ids: p.queues[0], fives: p.phase === "pregame" ? spotsAhead({ ...base, bench: next, lengths }) : [on] } };
  }
  const shift = Math.max(...lengths);
  const slot = shiftSlots(p.settings)[p.subsMade];
  const end = minutesBefore(p.settings, slot.period) + slot.startMin + slot.minutes;
  // What's left of this shift; nothing when its next sub is already waiting.
  const left = Math.max(0, Math.min(slot.minutes, end - elapsedGameSec(p) / 60));
  const ids = [...on, ...line];
  const sec = ids.map((id) => p.playedSec[id] ?? 0);
  const mean = sec.reduce((a, b) => a + b, 0) / ids.length / 60;
  const played = Object.fromEntries(ids.map((id, i) => [id, Math.round(Math.max(-shift, Math.min(shift, sec[i] / 60 - mean)) * 10) / 10 + shift]));
  const since = (id: string) => p.stints?.[id]?.since ?? 0;
  const next = [...line].sort((a, b) => since(a) - since(b) || played[a] - played[b]);
  // Someone back or just arrived is in at the next sub (putBack).
  const nextIn = p.turns?.ids ? line.filter((id) => !p.turns!.ids.includes(id)) : [];
  // Whoever just went on (or off) isn't the next to change again.
  const startMin = minutesBefore(p.settings, slot.period) + slot.startMin;
  const ago = Object.fromEntries(ids.map((id) => [id, Math.max(0, Math.round((startMin - since(id) / 60) / shift))]));
  return {
    ...s,
    turns: {
      first: p.subsMade,
      key: turnsKey(p), ids: p.queues[0],
      fives: spotsAhead({ ...base, bench: next, lengths: [Math.round(left * 10) / 10, ...lengths.slice(p.subsMade + 1)], played, ago, nextIn }),
    },
  };
}

/** The five the layout puts on at the next sub, spot 1 first (past its end, nobody changes). */
function turnsNext(p: LiveState): string[] {
  const t = turnsNow(p) ?? withTurns({ ...p, planned: null }).turns;
  return t?.fives[Math.min(p.subsMade + 1 - t.first, t.fives.length - 1)] ?? onCourtIds(p);
}

/** Where everyone on court stands. */
function spotMap(s: LiveState): Record<string, CourtSpot> {
  return Object.fromEntries(courtSpots(s).flatMap((x) => (x.spot ? [[x.id, x.spot]] : [])));
}

/** Who went in for whom between two fives, spot by spot (each one going in for the one at their spot, else their group). */
function spotPairs(before: LiveState, after: LiveState): Pair[] {
  const at = spotMap(before);
  const on = onCourtIds(after);
  return tradeSpots(Object.keys(at).filter((id) => !on.includes(id)), on.filter((id) => !at[id]), (id) => at[id], after.homes!, after.players, after.settings);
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
  if (usesTurns(p)) {
    // The five, then the bench: whoever has sat longest first.
    const five = turnsNext(p);
    const queue = p.queues[0].map((_, j) => p.queues[0][(p.starts[0] + j) % p.queues[0].length]);
    return { queues: [[...five, ...queue.slice(5).filter((id) => !five.includes(id)), ...queue.slice(0, 5).filter((id) => !five.includes(id))]], starts: [0] };
  }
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
export function setFlexMinutes(s: LiveState, minutes: number | null, flexShifts = s.settings.flexShifts): LiveState {
  if (!canSetFlexMinutes(s)) return s;
  const ok = minutes !== null && minutes > 0 && minutes < s.settings.halfMinutes;
  return withTurns({ ...s, settings: { ...s.settings, flexMinutes: ok ? minutes : null, flexShifts } });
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
  if (usesTurns(plan)) {
    // Each one goes in at the spot the layout gives them, for whoever is there.
    const five = turnsNext(plan);
    const at = spotMap(s);
    const outs = Object.keys(at).filter((id) => !five.includes(id));
    const pairs = five.flatMap((id, k) => {
      const out = at[id] ? undefined : outs.find((x) => at[x] === k + 1);
      return out ? [{ in: id, out }] : [];
    });
    const [left, ins] = [outs.filter((id) => !pairs.some((p) => p.out === id)), five.filter((id) => !at[id] && !pairs.some((p) => p.in === id))];
    return [...pairs, ...tradeSpots(left, ins, (id) => at[id], s.homes!, s.players, s.settings)];
  }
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

/** The five the plan puts on at its next sub. */
function plannedNextFive(p: LiveState): string[] {
  return p.script ? scriptedNext(p).slice(0, 5) : usesTurns(p) ? turnsNext(p) : onCourtIds({ ...p, starts: advanced(p) });
}

/** Change how many players sub at a time for the rest of the game. */
export function setSubSize(s: LiveState, subSize: number): LiveState {
  const next = { ...s, settings: { ...s.settings, subSize: Math.max(1, Math.min(5, Math.floor(subSize))) } };
  if (s.bySpot !== false || !s.homes || s.script || next.settings.subSize === 5) return withTurns(next);
  // From the fives trading places to a few at a time: from here on, spot by spot.
  const on = onCourtIds(s);
  const queue = s.queues[0];
  const line = on.length < queue.length ? queue.map((_, j) => queue[(s.starts[0] + on.length + j) % queue.length]).slice(0, queue.length - on.length) : [];
  const at = spotMap(s);
  // Whoever has been on (or sat) longest still goes first; the ones level with them go by spot.
  const turn = (spot: CourtSpot | undefined) => (spot ? SPOT_TURNS.indexOf(spot) : SPOT_TURNS.length);
  const since = (id: string) => s.stints?.[id]?.since ?? 0;
  const sorted = (ids: string[], spotOf: Record<string, CourtSpot>) => [...ids].sort((a, b) => since(a) - since(b) || turn(spotOf[a]) - turn(spotOf[b]));
  return withTurns({ ...next, bySpot: true, queues: [[...sorted(on, at), ...sorted(line, s.homes!)]], starts: [0], spotsSet: at });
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
  return { queues: s.queues, starts: s.starts, subsMade: s.subsMade, groups: s.groups, script: s.script ?? null, offPlan: s.offPlan ?? false, nextFive: s.nextFive ?? null, homes: s.homes, spotsSet: s.spotsSet ?? null, floor: s.floor ?? null, outIds: s.outIds, planned: s.planned ?? null };
}

/**
 * Every change to the lineup goes through here: Undo gets the lineup before
 * it, and the floor is carried forward to the players now on court.
 * `inFor`: who the coach said goes in for whom (they take that spot).
 * The coach's fives spot by spot (`bySpot`): unless told, each one going in
 * takes the spot of the one they're in for (tradeSpots).
 */
function withUndo(s: LiveState, now: number, change: (s: LiveState) => LiveState, inFor?: (s: LiveState) => Pair[]): LiveState {
  // Sub times that came and changed nobody are made first, so a change is made to the plan as it is now.
  const settled = caughtUp(settle(s, now));
  const next = change(settled);
  let pairs = inFor ? inFor(settled) : [];
  if (pairs.length === 0 && usesSpots(settled) && usesSpots(next) && next.floor === settled.floor) pairs = spotPairs(settled, next);
  const after = withTurns(carryFloor(settled, next, pairs));
  const before = { ...lineup(settled), ...(after.turns !== settled.turns ? { turns: settled.turns ?? null } : {}) };
  return { ...after, undo: [...settled.undo, before].slice(-30) };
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
  }, (x) => (spotsNow(x) || usesTurns(x) ? planPairs(skipAhead(x)) : []));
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
    const from = usesSpots(x) && onCourtIds(x).includes(id) ? coverSpot(x, id) : x;
    const moved = from.queues.map((q, i) => removeFrom(q, from.starts[i], id));
    return {
      ...from,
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
  const back: LiveState = {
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
  // Undo can go back to a lineup saved with no floor: a change made before tip-off (nothing is saved until
  // Start), or one made before floors were saved. In a started game the floor is then saved as it is drawn
  // from scratch, so the open page and a device opening the page now draw the same five at the same spots.
  return withTurns(back.phase !== "pregame" && !back.script && !floorNow(back) ? { ...back, floor: asFloor(spotsAsIs(back)) } : back);
}

/** The spots the coach traded to, while those five are the ones on court. */
export function spotsNow(s: LiveState): Record<string, CourtSpot> | null {
  if (!s.spotsSet || s.script) return null;
  return fitsCourt(s, s.spotsSet) ? s.spotsSet : null;
}

type Pair = { in: string; out: string };
type Floor = Record<string, CourtSpot>;

/**
 * Do these spots name exactly the players on court, each at a spot of their own, 1 to 5?
 * Anything else (a list, text, a spot of 9 or "left", two players at one spot, a player missing or extra) is
 * not a floor: it is ignored and the floor is placed as if none were saved. The app never writes one, but the
 * court page must not go blank mid-game over bad saved data.
 */
function fitsCourt(s: LiveState, spots: Floor): boolean {
  if (typeof spots !== "object" || spots === null || Array.isArray(spots)) return false;
  const on = onCourtIds(s);
  const ids = Object.keys(spots);
  const isSpot = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 5;
  return on.length === ids.length && on.every((id) => Object.hasOwn(spots, id) && isSpot(spots[id])) && new Set(Object.values(spots)).size === ids.length;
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
  // Everyone is accounted for (the coach said who goes in for whom, or the coach's fives and nobody new): exactly those spots, nobody else moves.
  const told = (pairs.length > 0 || usesSpots(after)) && ids.length > 0 && ids.every((id) => previous.has(id)) && new Set(previous.values()).size === ids.length;
  const floor = told
    ? Object.fromEntries(previous)
    : asFloor(stickySpots(after.groups.map((g, i) => ({ ids: on[i] ?? [], spots: g.spots })), after.players, previous, after.homes ?? null));
  const sameFive = ids.length === Object.keys(was).length && ids.every((id) => was[id]);
  // The coach's traded spots were for the five who were on: the floor carries them on from here.
  return { ...after, floor, ...(sameFive && !(told && usesSpots(after)) ? {} : { spotsSet: null }) };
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
  // Spot by spot, the spots are kept with the game (the same on every device), not by what this screen showed last.
  return stickySpots(s.groups.map((g, i) => ({ ids: on[i], spots: g.spots })), s.players, s.bySpot ? null : previous, s.homes ?? null);
}

/**
 * Run a forecast's clock on to `at` seconds into the game, in `period`, crediting the five on court as the real
 * clock does (a plan laid out again later, after the coach's own five, goes by everyone's minutes).
 */
function forecastTo(x: LiveState, period: number, at: number): LiveState {
  const gone = Math.max(0, at - elapsedGameSec(x));
  const playedSec = { ...x.playedSec };
  if (gone > 0 && usesTurns(x)) for (const id of onCourtIds(x)) if (!x.outIds.includes(id)) playedSec[id] = (playedSec[id] ?? 0) + gone;
  return { ...x, playedSec, phase: "live", half: period, clockSec: minutesBefore(x.settings, period + 1) * 60 - at, undo: [] };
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
    x = forecastTo(x, slots[i].period, at);
    for (let made = -1; x.subsMade < i && made !== x.subsMade; ) {
      made = x.subsMade;
      x = caughtUp(x);
      if (x.subsMade < i) x = trackStints(makeSub(x, 0));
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
      planned: null,
    };
  });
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
    x = forecastTo(x, slots[i].period, at);
    for (let made = -1; x.subsMade < i && made !== x.subsMade; ) {
      made = x.subsMade;
      x = caughtUp(x);
      if (x.subsMade < i) x = trackStints(makeSub(x, 0));
    }
    shifts.push(fiveBySpot(x));
  }
  return { shifts, firstShift: first };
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
    return trackStints(makeSub(c, 0));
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
    x = forecastTo(x, slots[i].period, at);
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
  return JSON.stringify([l.queues, l.starts, l.subsMade, l.groups ?? null, l.script ?? null, l.nextFive ?? null, l.homes ?? null, l.spotsSet ?? null, l.outIds ?? [], l.planned ?? null]);
}

/**
 * Put another copy's lineup (who's on, the plan) on this game, keeping
 * everything else here: score, fouls, timeouts, minutes. Undo steps back.
 */
export function withLineupFrom(s: LiveState, other: LiveState, now: number): LiveState {
  return withUndo(s, now, (x) => ({
    ...x,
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
    turns: other.turns ?? null,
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
