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
export function advance(bases: Bases, result: PlayResult): { bases: Bases; runs: number; outs: number } {
  const outs = OUT_RESULTS.has(result) ? 1 : 0;
  if (result === "strikeout" || result === "field_out") {
    return { bases: [...bases] as Bases, runs: 0, outs };
  }

  const take = BATTER_BASE[result] ?? 0;
  // Positions 1..3 are the bases; 4 or more is home.
  const occupied: number[] = [];
  bases.forEach((on, i) => {
    if (on) occupied.push(i + 1);
  });

  let moved: number[];
  if (result === "walk" || result === "hit_by_pitch") {
    // Only runners with nowhere to stay are forced along.
    moved = [];
    let forcedFrom = 1;
    for (const base of occupied) {
      if (base === forcedFrom) {
        moved.push(base + 1);
        forcedFrom = base + 1;
      } else {
        moved.push(base);
      }
    }
  } else if (result === "sacrifice") {
    moved = occupied.map((b) => b + 1);
  } else if (result === "fielders_choice") {
    // Lead runner retired; the rest hold.
    const lead = occupied.length > 0 ? Math.max(...occupied) : null;
    moved = occupied.filter((b) => b !== lead);
  } else {
    moved = occupied.map((b) => b + take);
  }

  const next: Bases = [false, false, false];
  let runs = 0;
  for (const base of moved) {
    if (base >= 4) runs += 1;
    else next[base - 1] = true;
  }
  if (take >= 4) runs += 1; // the batter's own run on a home run
  else if (take > 0) next[take - 1] = true;

  return { bases: next, runs, outs };
}

export function emptyState(): ScoringState {
  return {
    inning: 1,
    half: "top",
    outs: 0,
    balls: 0,
    strikes: 0,
    bases: [false, false, false],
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
export function replay(events: GameEvent[], opts: { weAreHome: boolean; innings: number }): ScoringState {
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
        const worked = advance(state.bases, e.result);
        const bases = e.override?.bases ?? worked.bases;
        const runs = e.override?.runs ?? worked.runs;
        const outs = e.override?.outs ?? worked.outs;
        addRuns(state, opts.weAreHome, runs);
        state.bases = [...bases] as Bases;
        state.balls = 0;
        state.strikes = 0;
        state.outs += outs;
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
  return state;
}
