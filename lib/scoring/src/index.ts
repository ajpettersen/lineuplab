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
  | "walk" | "hit_by_pitch" | "strikeout"
  | "field_out" | "fielders_choice" | "error" | "sacrifice";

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
      }
    | { type: "position"; playerId: number; position: string; inning: number }
    | { type: "inning_end" }
    | { type: "undo"; targetSeq: number }
  );

/**
 * An event before the server assigns its `seq`. Written distributively so
 * each member of the union keeps its own fields — a plain
 * `Omit<GameEvent, "seq">` would collapse to the keys they all share.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type GameEventInput = DistributiveOmit<GameEvent, "seq">;

export type ScoringState = {
  inning: number;
  half: Half;
  outs: number;
  balls: number;
  strikes: number;
  bases: [boolean, boolean, boolean];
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
  hit_by_pitch: 1,
  error: 1,
  fielders_choice: 1,
};

const OUT_RESULTS = new Set<PlayResult>(["strikeout", "field_out", "sacrifice", "fielders_choice"]);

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
  const outs = OUT_RESULTS.has(result) ? 1 : 0;
  if (result === "strikeout" || result === "field_out") {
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
  if (result === "walk" || result === "hit_by_pitch") {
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
  } else if (result === "fielders_choice") {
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
  else if (take > 0) next[take - 1] = batter;

  return { runners: next, runs: scored.length, outs, scored };
}

/** Bases-only view, kept for callers that don't care who is on. */
export function advance(bases: Bases, result: PlayResult): { bases: Bases; runs: number; outs: number } {
  const asRunners = bases.map((on) => (on ? null : undefined)) as RunnerBases;
  const out = advanceRunners(asRunners, result);
  return { bases: out.runners.map((r) => r !== undefined) as Bases, runs: out.runs, outs: out.outs };
}

export function emptyState(): ScoringState {
  return {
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
  },
): ScoringState {
  const state = emptyState();
  // An undo event tombstones one earlier event; drop both before folding
  // so replay never has to reason about order-of-undo.
  const undone = new Set<number>();
  for (const e of events) if (e.type === "undo") undone.add(e.targetSeq);
  const live = events
    .filter((e) => e.type !== "undo" && !undone.has(e.seq))
    .sort((a, b) => a.seq - b.seq);

  for (const e of live) {
    switch (e.type) {
      case "pitch":
        applyPitch(state, e.call, e.pitcherId);
        break;
      case "play": {
        const order = opts.ourOrder ?? [];
        const ourTurn = weAreBatting(state, opts.weAreHome);
        // The event's own batter wins (it's what was recorded at the
        // time); otherwise take whoever the order says is due up.
        const batter = ourTurn ? e.batterId ?? order[state.atBatIndex % Math.max(order.length, 1)] ?? null : null;
        const worked = advanceRunners(state.runners, e.result, batter);
        const runs = e.override?.runs ?? worked.runs;
        const outs = e.override?.outs ?? worked.outs;
        addRuns(state, opts.weAreHome, runs);
        if (e.override?.bases) {
          // A correction says WHERE runners are, not who they are; keep
          // identities for bases that stayed occupied.
          state.runners = e.override.bases.map((on, i) =>
            on ? (worked.runners[i] !== undefined ? worked.runners[i] : null) : undefined,
          ) as RunnerBases;
        } else {
          state.runners = worked.runners;
        }
        state.bases = state.runners.map((r) => r !== undefined) as Bases;
        state.balls = 0;
        state.strikes = 0;
        state.outs += outs;
        if (ourTurn && order.length > 0) state.atBatIndex = (state.atBatIndex + 1) % order.length;
        if (state.outs >= 3) endHalfInning(state, opts.innings);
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
  const order = opts.ourOrder ?? [];
  state.atBat =
    order.length > 0 && weAreBatting(state, opts.weAreHome) && !state.complete
      ? order[state.atBatIndex % order.length] ?? null
      : null;
  return state;
}
