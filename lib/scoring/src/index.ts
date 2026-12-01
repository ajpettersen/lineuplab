/**
 * Live scoring as an append-only event log.
 *
 * Nothing stores "the score". Every pitch, play and substitution is an
 * event; score, outs, bases, counts and pitch counts come from replaying
 * them (see `replay`). That shape buys three things this app needs:
 *   - undo is deleting the last event, not unwinding derived state;
 *   - two devices scoring the same game merge by appending, and a late
 *     arrival from a phone that was offline sorts into place by `seq`;
 *   - a rules bug can be fixed and old games recomputed, instead of
 *     leaving wrong scores frozen in the database.
 *
 * Scope: we track OUR batters by id. Opponent batters stay anonymous —
 * we don't have their roster, and a coach can't type one in mid-game.
 * While we're in the field we still record pitches, outs and runs, which
 * is everything Arm Watch and the box score need.
 */

export type Half = "top" | "bottom";

/** What the umpire signalled. "in_play" is always followed by a `play` event. */
export type PitchCall = "ball" | "called_strike" | "swinging_strike" | "foul" | "in_play" | "hit_by_pitch";

/** How an at-bat ended. Batter-reaching outcomes carry `bases`. */
export type PlayResult =
  | "single" | "double" | "triple" | "home_run"
  | "walk" | "intentional_walk" | "hit_by_pitch" | "strikeout" | "dropped_third_strike"
  | "field_out" | "fielders_choice" | "error" | "sacrifice"
  | "infield_fly" | "double_play" | "interference";

/** Ways a runner moves without the batter putting the ball in play. */
export type RunnerAction =
  | "steal" | "caught_stealing" | "pickoff"
  | "wild_pitch" | "passed_ball" | "balk" | "advance";

export type GameEvent =
  /** Monotonic per game; assigned by the server on append. */
  { seq: number } & (
    | { type: "pitch"; call: PitchCall; pitcherId: number | null }
    | {
        type: "play";
        result: PlayResult;
        /** Our batter, or null while the opponent is batting. */
        batterId: number | null;
        /**
         * What actually happened on the bases, when it wasn't the usual.
         * Left off, `advance()` works it out from the result; set when the
         * scorekeeper corrects it ("he went first to third"). Storing the
         * exception rather than the outcome is what lets a rules fix be
         * applied to games already scored.
         */
        override?: { bases: [boolean, boolean, boolean]; runs: number; outs?: number };
        /**
         * Who handled the ball, in order ("6", "4", "3" for a 6-4-3).
         * Position codes rather than player ids, because that's what a
         * scorekeeper thinks in and it survives a substitution.
         */
        fielders?: string[];
      }
    | { type: "position"; playerId: number; position: string; inning: number }
    /**
     * A runner moving on their own. `from`/`to` are bases 1-3, with 4 for
     * home. Separate from `play` because the batter's turn continues: a
     * steal mid-count mustn't reset the count or move the order on.
     */
    | { type: "runner"; action: RunnerAction; from: 1 | 2 | 3; to: 1 | 2 | 3 | 4 }
    /**
     * A substitution. `batting` is the order slot being taken over, so a
     * pinch hitter inherits the spot rather than being added to the end.
     */
    | { type: "sub"; playerIn: number; playerOut: number | null; position: string | null; batting: number | null }
    | { type: "pitcher_change"; playerId: number }
    | { type: "inning_end" }
    | { type: "undo"; targetSeq: number }
  ) & {
    /**
     * This event replaces an earlier one, keeping its place in the game.
     * A fix made in the fifth inning for a play in the third has to be
     * applied where the play happened, not where it was recorded — so
     * the replacement sorts by the sequence it supersedes.
     */
    replaceSeq?: number;
  };


/**
 * An event before the server assigns its `seq`. Written distributively so
 * each member of the union keeps its own fields — a plain
 * `Omit<GameEvent, "seq">` would collapse to the keys they all share.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type GameEventInput = DistributiveOmit<GameEvent, "seq">;

/** Events the replay couldn't use — a typeless or unknown event. */
export type ScoringProblem = { seq: number; reason: string };

export type ScoringState = {
  /**
   * Anything the replay had to skip. Empty in normal play; non-empty
   * means events are reaching the browser in a shape the engine doesn't
   * understand, which otherwise looks exactly like taps doing nothing.
   */
  problems: ScoringProblem[];
  inning: number;
  half: Half;
  outs: number;
  balls: number;
  strikes: number;
  bases: [boolean, boolean, boolean];
  /** Who is pitching, when a change has been recorded. */
  pitcherId: number | null;
  /** Our batting order with substitutions applied. */
  order: number[];
  /** Player ids no longer in the game. */
  substituted: number[];
  /** The game in words, newest last — what a viewer reads. */
  playByPlay: PlayLine[];
  /** Per-batter totals for our side, by player id. */
  batting: Record<number, BattingLine>;
  /** Who is on each base, when we know (our batters). */
  runners: RunnerBases;
  /** Index into the batting order we were given; only moves when we bat. */
  atBatIndex: number;
  /** Our batter due up, or null when we're in the field or have no order. */
  atBat: number | null;
  /** Runs per inning, index 0 = 1st. */
  ourRuns: number[];
  theirRuns: number[];
  ourScore: number;
  theirScore: number;
  pitchesByPlayer: Record<number, number>;
  /** Position each player is playing right now, from `position` events. */
  positions: Record<number, string>;
  complete: boolean;
};

export type Bases = [boolean, boolean, boolean];

/**
 * Who is standing on a base: one of our player ids, `null` for a runner
 * we don't name (the opponent's — we have no roster for them), or
 * `undefined` for an empty base.
 */
export type Runner = number | null | undefined;
export type RunnerBases = [Runner, Runner, Runner];

/** How many bases the batter takes, and how far runners are pushed. */
const BATTER_BASE: Partial<Record<PlayResult, number>> = {
  single: 1,
  double: 2,
  triple: 3,
  home_run: 4,
  walk: 1,
  intentional_walk: 1,
  hit_by_pitch: 1,
  error: 1,
  fielders_choice: 1,
  // The batter is out on strike three but reaches on the dropped ball.
  dropped_third_strike: 1,
  interference: 1,
};

const OUT_RESULTS = new Set<PlayResult>([
  "strikeout",
  "field_out",
  "sacrifice",
  "fielders_choice",
  "infield_fly",
]);

/**
 * Results where runners stay put. None of these put the batter on, which
 * matters: a result that both holds runners AND gives the batter first
 * would drop whoever was standing there.
 */
const RUNNERS_HOLD = new Set<PlayResult>(["strikeout", "field_out", "infield_fly"]);

/**
 * Results that push only runners with nowhere else to stand.
 *
 * Dropped third strike sits here because the batter reaching first forces
 * a runner off it. The rule only allows the batter to run with first base
 * empty or two outs — with a runner on first and fewer than two outs the
 * batter is simply out, which a scorekeeper records as a strikeout.
 */
const FORCED_ONLY = new Set<PlayResult>([
  "walk",
  "intentional_walk",
  "hit_by_pitch",
  "dropped_third_strike",
  "interference",
]);

/**
 * Work out the bases and runs from what the batter did.
 *
 * Deliberately the common case only, with the awkward ones left to the
 * scorekeeper's override: runners take as many bases as the batter on a
 * hit, a walk pushes only forced runners, a sacrifice moves everyone up
 * one, and a fielder's choice puts the batter on while the lead runner is
 * out. Anything else — a runner thrown out stretching, two runs on an
 * error, first to third on a single — is an override, because guessing
 * would quietly put the wrong number on the scoreboard.
 */
export function advanceRunners(
  runners: RunnerBases,
  result: PlayResult,
  batter: Runner = null,
): { runners: RunnerBases; runs: number; outs: number; scored: Runner[] } {
  const outs = result === "double_play" ? 2 : OUT_RESULTS.has(result) ? 1 : 0;
  if (RUNNERS_HOLD.has(result) && BATTER_BASE[result] === undefined) {
    return { runners: [...runners] as RunnerBases, runs: 0, outs, scored: [] };
  }

  const take = BATTER_BASE[result] ?? 0;
  // Positions 1..3 are the bases; 4 or more is home. Each entry keeps the
  // runner with it so the diamond can show who is standing where.
  const occupied: Array<{ base: number; runner: Runner }> = [];
  runners.forEach((runner, i) => {
    if (runner !== undefined) occupied.push({ base: i + 1, runner });
  });

  let moved: Array<{ base: number; runner: Runner }>;
  if (FORCED_ONLY.has(result)) {
    // Only runners with nowhere to stay are forced along.
    moved = [];
    let forcedFrom = 1;
    for (const r of occupied) {
      if (r.base === forcedFrom) {
        moved.push({ base: r.base + 1, runner: r.runner });
        forcedFrom = r.base + 1;
      } else {
        moved.push(r);
      }
    }
  } else if (result === "sacrifice") {
    moved = occupied.map((r) => ({ base: r.base + 1, runner: r.runner }));
  } else if (result === "fielders_choice" || result === "double_play") {
    // Lead runner retired; the rest hold.
    const lead = occupied.length > 0 ? Math.max(...occupied.map((r) => r.base)) : null;
    moved = occupied.filter((r) => r.base !== lead);
  } else {
    moved = occupied.map((r) => ({ base: r.base + take, runner: r.runner }));
  }

  const next: RunnerBases = [undefined, undefined, undefined];
  const scored: Runner[] = [];
  for (const r of moved) {
    if (r.base >= 4) scored.push(r.runner);
    else next[r.base - 1] = r.runner;
  }
  if (take >= 4) scored.push(batter); // the batter's own run on a home run
  else if (take > 0 && result !== "double_play") next[take - 1] = batter;

  return { runners: next, runs: scored.length, outs, scored };
}

/** Bases-only view, kept for callers that don't care who is on. */
export function advance(bases: Bases, result: PlayResult): { bases: Bases; runs: number; outs: number } {
  const asRunners = bases.map((on) => (on ? null : undefined)) as RunnerBases;
  const out = advanceRunners(asRunners, result);
  return { bases: out.runners.map((r) => r !== undefined) as Bases, runs: out.runs, outs: out.outs };
}

/** A batter's line, built from the same events as the scoreboard. */
export type BattingLine = {
  playerId: number;
  plateAppearances: number;
  atBats: number;
  hits: number;
  doubles: number;
  triples: number;
  homeRuns: number;
  walks: number;
  strikeouts: number;
  rbi: number;
  runs: number;
};

export type PlayLine = {
  seq: number;
  inning: number;
  half: Half;
  /** True when it was our team's doing — lets a UI colour our side. */
  ours: boolean;
  text: string;
};

export function emptyState(): ScoringState {
  return {
    problems: [],
    pitcherId: null,
    order: [],
    substituted: [],
    playByPlay: [],
    batting: {},
    inning: 1,
    half: "top",
    outs: 0,
    balls: 0,
    strikes: 0,
    bases: [false, false, false],
    runners: [undefined, undefined, undefined],
    atBatIndex: 0,
    atBat: null,
    ourRuns: [],
    theirRuns: [],
    ourScore: 0,
    theirScore: 0,
    pitchesByPlayer: {},
    positions: {},
    complete: false,
  };
}

/** True when OUR team is batting. Home team bats in the bottom half. */
export function weAreBatting(state: ScoringState, weAreHome: boolean): boolean {
  return weAreHome ? state.half === "bottom" : state.half === "top";
}

function addRuns(state: ScoringState, weAreHome: boolean, runs: number): void {
  if (runs <= 0) return;
  const batting = weAreBatting(state, weAreHome);
  const table = batting ? state.ourRuns : state.theirRuns;
  const idx = state.inning - 1;
  while (table.length <= idx) table.push(0);
  table[idx]! += runs;
  if (batting) state.ourScore += runs;
  else state.theirScore += runs;
}

/** Three outs ends the half-inning; a bottom half rolls to the next inning. */
function endHalfInning(state: ScoringState, innings: number): void {
  state.outs = 0;
  state.balls = 0;
  state.strikes = 0;
  state.bases = [false, false, false];
  state.runners = [undefined, undefined, undefined];
  if (state.half === "top") {
    state.half = "bottom";
    return;
  }
  state.half = "top";
  state.inning += 1;
  if (state.inning > innings) state.complete = true;
}

function applyPitch(state: ScoringState, call: PitchCall, pitcherId: number | null): void {
  if (pitcherId != null) {
    state.pitchesByPlayer[pitcherId] = (state.pitchesByPlayer[pitcherId] ?? 0) + 1;
  }
  switch (call) {
    case "ball":
      state.balls += 1;
      break;
    case "called_strike":
    case "swinging_strike":
      state.strikes += 1;
      break;
    case "foul":
      // A foul can't be strike three — the long-standing rule every
      // scorekeeper notices immediately if you get it wrong.
      if (state.strikes < 2) state.strikes += 1;
      break;
    case "in_play":
    case "hit_by_pitch":
      break;
  }
}


// ── saying what happened ──────────────────────────────────────────────

const RESULT_WORDS: Record<PlayResult, string> = {
  single: "singles",
  double: "doubles",
  triple: "triples",
  home_run: "homers",
  walk: "walks",
  intentional_walk: "is intentionally walked",
  hit_by_pitch: "is hit by the pitch",
  strikeout: "strikes out",
  dropped_third_strike: "reaches on a dropped third strike",
  field_out: "is out",
  fielders_choice: "reaches on a fielder's choice",
  error: "reaches on an error",
  sacrifice: "hits a sacrifice",
  infield_fly: "is out on the infield fly rule",
  double_play: "grounds into a double play",
  interference: "reaches on interference",
};

const RUNNER_WORDS: Record<RunnerAction, string> = {
  steal: "steals",
  caught_stealing: "is caught stealing",
  pickoff: "is picked off",
  wild_pitch: "advances on a wild pitch",
  passed_ball: "advances on a passed ball",
  balk: "advances on a balk",
  advance: "advances",
};

const BASE_WORDS = ["first", "second", "third", "home"];

const HIT_RESULTS = new Set<PlayResult>(["single", "double", "triple", "home_run"]);

/**
 * A plate appearance that isn't an official at-bat: walks, hit by pitch,
 * sacrifices and catcher's interference don't count against an average.
 */
const NOT_AT_BATS = new Set<PlayResult>([
  "walk",
  "intentional_walk",
  "hit_by_pitch",
  "sacrifice",
  "interference",
]);

/** The fielders, read out the way a scorebook writes them: "6-4-3". */
function describeFielders(fielders: string[] | undefined): string {
  if (!fielders || fielders.length === 0) return "";
  return ` (${fielders.join("-")})`;
}

/** "scores" reads better than "advances to home". */
function baseName(base: number): string {
  return BASE_WORDS[Math.min(base, 4) - 1] ?? "home";
}

function describeRuns(runs: number): string {
  if (runs <= 0) return "";
  return runs === 1 ? " A run scores." : ` ${runs} runs score.`;
}

/**
 * Fold events into state. `innings` is the game's scheduled length, used
 * only to decide when a bottom half ends the game.
 */
export function replay(
  events: GameEvent[],
  opts: {
    weAreHome: boolean;
    innings: number;
    /**
     * Our batting order, player ids in order. Supplied by the caller from
     * the saved lineup rather than stored in events: a coach reordering
     * the lineup shouldn't rewrite the history of a game.
     */
    ourOrder?: number[];
    /** Names for the play-by-play; ids are used when it's missing. */
    nameOf?: (playerId: number) => string;
  },
): ScoringState {
  const state = emptyState();
  state.order = [...(opts.ourOrder ?? [])];
  const naming = opts.nameOf ?? ((id: number) => `#${id}`);
  const nameOrBatter = (runner: Runner): string =>
    typeof runner === "number" ? naming(runner) : "The runner";
  const say = (seq: number, ours: boolean, text: string) => {
    state.playByPlay.push({ seq, inning: state.inning, half: state.half, ours, text });
  };
  /**
   * Finish a plate appearance: move the runners, score the runs, take the
   * outs, clear the count, announce it and move the order on. Shared by
   * tapped outcomes and the ones the count reaches on its own.
   */
  const completePlateAppearance = (
    seq: number,
    result: PlayResult,
    batterId: number | null | undefined,
    override?: { bases: Bases; runs: number; outs?: number },
    fielders?: string[],
  ) => {
    const ourTurn = weAreBatting(state, opts.weAreHome);
    const batter = ourTurn
      ? batterId ?? state.order[state.atBatIndex % Math.max(state.order.length, 1)] ?? null
      : null;
    const worked = advanceRunners(state.runners, result, batter);
    const runs = override?.runs ?? worked.runs;
    const outs = override?.outs ?? worked.outs;
    addRuns(state, opts.weAreHome, runs);
    if (override?.bases) {
      state.runners = override.bases.map((on, i) =>
        on ? (worked.runners[i] !== undefined ? worked.runners[i] : null) : undefined,
      ) as RunnerBases;
    } else {
      state.runners = worked.runners;
    }
    state.bases = state.runners.map((r) => r !== undefined) as Bases;
    state.balls = 0;
    state.strikes = 0;
    state.outs += outs;
    if (ourTurn && typeof batter === "number") {
      const line = (state.batting[batter] ??= {
        playerId: batter,
        plateAppearances: 0,
        atBats: 0,
        hits: 0,
        doubles: 0,
        triples: 0,
        homeRuns: 0,
        walks: 0,
        strikeouts: 0,
        rbi: 0,
        runs: 0,
      });
      line.plateAppearances += 1;
      if (!NOT_AT_BATS.has(result)) line.atBats += 1;
      if (HIT_RESULTS.has(result)) line.hits += 1;
      if (result === "double") line.doubles += 1;
      if (result === "triple") line.triples += 1;
      if (result === "home_run") line.homeRuns += 1;
      if (result === "walk" || result === "intentional_walk") line.walks += 1;
      if (result === "strikeout") line.strikeouts += 1;
      // Runs batted in: everyone who crossed the plate on this swing,
      // except on a double play or an error, where the run isn't earned
      // by the batter.
      if (result !== "double_play" && result !== "error") line.rbi += runs;
    }
    // Runs scored go to whoever actually touched home.
    for (const scorer of worked.scored) {
      if (typeof scorer !== "number") continue;
      const line = (state.batting[scorer] ??= {
        playerId: scorer,
        plateAppearances: 0,
        atBats: 0,
        hits: 0,
        doubles: 0,
        triples: 0,
        homeRuns: 0,
        walks: 0,
        strikeouts: 0,
        rbi: 0,
        runs: 0,
      });
      line.runs += 1;
    }

    const who = typeof batter === "number" ? naming(batter) : "The batter";
    say(seq, ourTurn, `${who} ${RESULT_WORDS[result]}${describeFielders(fielders)}.${describeRuns(runs)}`);
    if (ourTurn && state.order.length > 0) {
      state.atBatIndex = (state.atBatIndex + 1) % state.order.length;
    }
    if (state.outs >= 3) endHalfInning(state, opts.innings);
  };

  // Work out what the game actually consists of before folding anything.
  //
  //  - an undo tombstones the event it names;
  //  - a correction replaces one, and takes its PLACE in the game: a fix
  //    made in the fifth for a play in the third has to be applied in the
  //    third, or every inning after it is wrong.
  //
  // Both are resolved here so the fold below never has to reason about
  // events arriving out of order with the game they describe.
  const undone = new Set<number>();
  const replacedBy = new Map<number, GameEvent>();
  for (const e of events) {
    if (e.type === "undo") undone.add(e.targetSeq);
    else if (e.replaceSeq != null) replacedBy.set(e.replaceSeq, e);
  }
  // A correction of a correction follows the chain to the latest one.
  const latest = (seq: number, event: GameEvent): GameEvent => {
    let current = event;
    const seen = new Set<number>([seq]);
    while (current.seq != null && replacedBy.has(current.seq) && !seen.has(current.seq)) {
      seen.add(current.seq);
      current = replacedBy.get(current.seq)!;
    }
    return current;
  };
  const live = events
    .filter((e) => e.type !== "undo" && e.replaceSeq == null && !undone.has(e.seq))
    // Keep the original's position, swap in its replacement.
    .map((e) => (replacedBy.has(e.seq) ? { ...latest(e.seq, replacedBy.get(e.seq)!), seq: e.seq } : e))
    .filter((e) => !undone.has(e.seq))
    .sort((a, b) => a.seq - b.seq);

  for (const e of live) {
    switch (e.type) {
      case "pitch": {
        applyPitch(state, e.call, e.pitcherId);
        // The count finishing the at-bat is a rule, not something anyone
        // should have to tap: three strikes is an out and four balls is a
        // walk whether or not the scorekeeper notices.
        if (e.call === "hit_by_pitch") completePlateAppearance(e.seq, "hit_by_pitch", null);
        else if (state.strikes >= 3) completePlateAppearance(e.seq, "strikeout", null);
        else if (state.balls >= 4) completePlateAppearance(e.seq, "walk", null);
        break;
      }
      case "play": {
        completePlateAppearance(e.seq, e.result, e.batterId, e.override, e.fielders);
        break;
      }
      case "runner": {
        const ourTurn = weAreBatting(state, opts.weAreHome);
        const runner = state.runners[e.from - 1];
        const next: RunnerBases = [...state.runners] as RunnerBases;
        next[e.from - 1] = undefined;
        const out = e.action === "caught_stealing" || e.action === "pickoff";
        let runs = 0;
        if (out) {
          state.outs += 1;
        } else if (e.to >= 4) {
          runs = 1;
        } else {
          next[e.to - 1] = runner;
        }
        state.runners = next;
        state.bases = state.runners.map((r) => r !== undefined) as Bases;
        addRuns(state, opts.weAreHome, runs);
        if (runs > 0 && typeof runner === "number") {
          const line = state.batting[runner];
          if (line) line.runs += 1;
        }
        const where = out ? "" : e.to >= 4 ? " and scores" : ` to ${baseName(e.to)}`;
        say(e.seq, ourTurn, `${nameOrBatter(runner)} ${RUNNER_WORDS[e.action]}${where}.`);
        if (state.outs >= 3) endHalfInning(state, opts.innings);
        break;
      }
      case "sub": {
        // The replacement takes the same spot in the order, so the lineup
        // doesn't grow every time someone comes off the bench.
        if (e.batting != null && e.batting >= 1 && e.batting <= state.order.length) {
          state.order[e.batting - 1] = e.playerIn;
        } else if (e.playerOut != null) {
          const at = state.order.indexOf(e.playerOut);
          if (at >= 0) state.order[at] = e.playerIn;
        }
        if (e.playerOut != null && !state.substituted.includes(e.playerOut)) {
          state.substituted.push(e.playerOut);
        }
        if (e.position) state.positions[e.playerIn] = e.position;
        if (e.playerOut != null) delete state.positions[e.playerOut];
        const inName = naming(e.playerIn);
        const outName = e.playerOut != null ? naming(e.playerOut) : null;
        say(
          e.seq,
          true,
          outName
            ? `${inName} comes in for ${outName}${e.position ? ` at ${e.position}` : ""}.`
            : `${inName} enters the game${e.position ? ` at ${e.position}` : ""}.`,
        );
        break;
      }
      default: {
        // Not a known event. Record it rather than ignoring it: a silent
        // skip here is indistinguishable from a broken button.
        const unknown = e as { seq?: number; type?: string };
        state.problems.push({
          seq: unknown.seq ?? -1,
          reason: unknown.type ? `unknown event "${unknown.type}"` : "event arrived with no type",
        });
        break;
      }
      case "pitcher_change": {
        state.pitcherId = e.playerId;
        state.positions[e.playerId] = "P";
        say(e.seq, !weAreBatting(state, opts.weAreHome), `${naming(e.playerId)} takes the mound.`);
        break;
      }
      case "position":
        state.positions[e.playerId] = e.position;
        break;
      case "inning_end":
        endHalfInning(state, opts.innings);
        break;
    }
  }
  const order = state.order;
  state.atBat =
    order.length > 0 && weAreBatting(state, opts.weAreHome) && !state.complete
      ? order[state.atBatIndex % order.length] ?? null
      : null;
  return state;
}
