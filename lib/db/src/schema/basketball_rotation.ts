import { doublePrecision, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Basketball bench-sheet setup for one team (Bench Sheet page). Keyed by the
 * team's data scope (`req.ownerUserId`), like team_settings. Player names come
 * from the team's roster (`players`); this only adds what the rotation needs:
 * each player's role and tags, the game settings, and the last game day's
 * attendance and starting order. The rotation itself is computed in the
 * browser (artifacts/baseball-lineup/src/lib/basketball-rotation.ts).
 *
 * Created lazily on the first save. Hand-applied SQL: lib/db/sql/basketball-rotation.sql.
 */
export interface BasketballPlayerTags {
  /** Position group key: guard, front, forward, center, perimeter, big or all. */
  role: string;
  /** Front only: a 4/5. */
  big: boolean;
  /** Optional home spot, 1–5, within the group's own spots (guards used to be the only ones with one). */
  position: "1" | "2" | "3" | "4" | "5" | null;
}

export interface BasketballGameDay {
  /** Player ids marked out for the game. */
  absentIds: number[];
  /** Starting order across all position groups (newer saves). */
  order?: number[];
  /** Player ids, starting order of each queue. */
  guardOrder: number[];
  frontOrder: number[];
}

export const basketballRotationSettingsTable = pgTable("basketball_rotation_settings", {
  userId: text("user_id").primaryKey(),
  halfMinutes: doublePrecision("half_minutes").notNull().default(20),
  shiftMinutes: doublePrecision("shift_minutes").notNull().default(2.5),
  guardSpots: integer("guard_spots").notNull().default(2),
  frontSpots: integer("front_spots").notNull().default(3),
  flexShifts: integer("flex_shifts").notNull().default(1),
  /** Players subbed at a time (1–5) for new game lineups; null = ask each time. */
  defaultSubSize: integer("default_sub_size").default(2),
  /** How the five spots are grouped: guards-front, guards-forwards-center, perimeter-bigs or five-out. */
  groupLayout: text("group_layout").notNull().default("guards-front"),
  /** Player id (as a string key) → tags. Players missing here get defaults from their eligible positions. */
  playerTags: jsonb("player_tags").$type<Record<string, BasketballPlayerTags>>().notNull().default({}),
  gameDay: jsonb("game_day").$type<BasketballGameDay>().notNull().default({ absentIds: [], guardOrder: [], frontOrder: [] }),
  /** Rotation limits, game format and pairing rules (see BasketballRules); missing keys use defaults. */
  rules: jsonb("rules").$type<BasketballRules>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Team rules for basketball rotations. Every field is optional; the app
 * fills in defaults.
 */
export interface BasketballRules {
  /** Longest stretch on court, seconds (default 8 min). */
  maxOnSec?: number;
  /** Longest stretch on the bench, seconds (default 6 min). */
  maxBenchSec?: number;
  /** Minimum minutes = equal share minus this many seconds (default 4 min). */
  minShareGapSec?: number;
  /** Keep the position-group balance on court when rebalancing (default true). */
  keepGroupBalance?: boolean;
  /** Halves or quarters. Absent = two halves of halfMinutes. */
  format?: { periods: 2 | 4; periodMinutes: number };
  /** Player ids that should never be on court together (pairs or groups). */
  neverTogether?: string[][];
  /** Groups that need at least one player on court at all times (e.g. ball-handlers). */
  atLeastOne?: { label: string; ids: string[] }[];
  /** Timeouts each team usually gets. Absent = not set. */
  timeouts?: BasketballTimeoutRule;
  /** Games with their own timeout rule, by game id. */
  gameTimeouts?: Record<string, BasketballTimeoutRule>;
  /** How even playing time and starts should be: the larger side of the split (60 = 60/40), null = not watched. */
  fairness?: { minutes: number | null; starts: number | null };
  /**
   * Games (by id) whose minutes a coach entered by hand after the game, not
   * tracked on the court display. Only the hand-minutes route writes this.
   */
  handMinutes?: string[];
  /** For those games: how long the game was (seconds) when its minutes were entered. Season shares are of this. */
  handGameSec?: Record<string, number>;
  /** Player ids in the upper half (coaches only). */
  upperHalf?: string[];
}

export interface BasketballTimeoutRule {
  count: number;
  per: "half" | "game";
}

export type BasketballRotationSettings = typeof basketballRotationSettingsTable.$inferSelect;

/**
 * One basketball game as it was actually played on the court display: who
 * started and how many seconds each player was on court (from the game clock).
 * Feeds the season Starts / Minutes stats on the Rotation Report. Keyed by game;
 * `userId` is the team's data scope, like every other table.
 */
export const basketballGameStatsTable = pgTable("basketball_game_stats", {
  gameId: integer("game_id").primaryKey(),
  userId: text("user_id").notNull(),
  starterIds: integer("starter_ids").array().notNull().default([]),
  /** Player id (as a string key) → seconds on court. */
  playedSec: jsonb("played_sec").$type<Record<string, number>>().notNull().default({}),
  /**
   * Every scoring change from the court display: who scored (us/them), the
   * points, the period, game seconds elapsed, and our five on court. Feeds
   * plus/minus by player and by five-player group (Statistics → Lineups).
   */
  scoreLog: jsonb("score_log").$type<BasketballScoreEvent[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("basketball_game_stats_user_id_idx").on(table.userId)]);

export type BasketballGameStats = typeof basketballGameStatsTable.$inferSelect;

/**
 * One game's basketball lineup, set on the game page (Set Lineup): who's here,
 * the starting order of each queue, and how many players sub at a time. The
 * shift-by-shift rotation is computed from this plus the team's Bench Sheet
 * roles and game settings, so it's never stored itself.
 */
/** The coach's marks on a game's shift plan (basketball_game_lineups.plan_marks). */
export interface BasketballPlanMarks {
  /** Shifts the coach locked, counted from 0 in plan order: Rebalance leaves them as they are. */
  locked: number[];
  /** Players the coach placed by hand, and in which shift. */
  hand: { shift: number; playerId: number }[];
  /** "own": the coach wrote the plan. "app": the app's plan, saved because a shift was locked or changed by hand. */
  source: "own" | "app";
  /**
   * Which plan these marks were made on (a hash of custom_shifts as saved
   * with them). Read back only against that plan: anything that saves another
   * plan without touching this column leaves them stale, and they count as none.
   */
  plan: string;
}

export const basketballGameLineupsTable = pgTable("basketball_game_lineups", {
  gameId: integer("game_id").primaryKey(),
  userId: text("user_id").notNull(),
  absentIds: integer("absent_ids").array().notNull().default([]),
  guardOrder: integer("guard_order").array().notNull().default([]),
  frontOrder: integer("front_order").array().notNull().default([]),
  /** Starting order across all position groups; when empty, guard_order + front_order (older saves). */
  startOrder: integer("start_order").array().notNull().default([]),
  subSize: integer("sub_size").notNull().default(2),
  /** This game's shift length in minutes; null = the team's Bench Sheet setting. */
  shiftMinutes: doublePrecision("shift_minutes"),
  /** Shifts at the end left to the coach (0 = none); null = the team's setting. */
  flexShifts: integer("flex_shifts"),
  /**
   * A coach's own shift-by-shift plan, replacing the generated rotation:
   * one entry per planned (non-flex) shift, each the player ids at the 1–5.
   * Null = use the generated rotation.
   */
  customShifts: jsonb("custom_shifts").$type<number[][] | null>(),
  /** The flex at the end: how many minutes (null = whole shifts, see flexShifts) and the players picked for it. */
  flex: jsonb("flex").$type<{ minutes: number | null; ids: number[] } | null>(),
  /**
   * What the coach marked on the plan in custom_shifts; null = nothing.
   * Only kept with a plan (custom_shifts). Added by lib/db/sql/basketball-plan-marks.sql.
   */
  planMarks: jsonb("plan_marks").$type<BasketballPlanMarks | null>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("basketball_game_lineups_user_id_idx").on(table.userId)]);

export type BasketballGameLineup = typeof basketballGameLineupsTable.$inferSelect;

/** A drawn play (Settings → Plays), shown on the court display at timeouts. */
export interface BasketballPlayData {
  /** Where the 1–5 start, in court units (viewBox 500 × 470, basket at the bottom). */
  players: { spot: number; x: number; y: number }[];
  /** Spot that starts with the ball, if any. */
  ballSpot: number | null;
  /** Cuts, passes, dribbles and screens, each drawn as a path, in step order. */
  actions: { type: "cut" | "pass" | "dribble" | "screen" | "pen"; step: number; points: { x: number; y: number }[] }[];
}

export const basketballPlaysTable = pgTable("basketball_plays", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  notes: text("notes"),
  /** Position groups this play uses (same options as Settings → Rotation). */
  groupLayout: text("group_layout").notNull().default("guards-front"),
  data: jsonb("data").$type<BasketballPlayData>().notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("basketball_plays_user_id_idx").on(table.userId)]);

export type BasketballPlay = typeof basketballPlaysTable.$inferSelect;

export interface BasketballScoreEvent {
  team: "us" | "them";
  pts: number;
  half: number;
  at: number;
  on: string[];
  /** Our player who scored, when the scorer said. */
  by?: string;
}

/**
 * A game being run live on the court display, shared between coaches'
 * devices (second-coach mode). `state` is the court display's game state;
 * `version` goes up on every change so devices can tell who's behind.
 */
export const basketballLiveGamesTable = pgTable("basketball_live_games", {
  gameId: integer("game_id").primaryKey(),
  userId: text("user_id").notNull(),
  version: integer("version").notNull().default(0),
  state: jsonb("state").$type<Record<string, unknown>>().notNull(),
  /** The device running the clock (start/stop, timeouts). */
  clockDevice: text("clock_device"),
  /** Who made the last change, for the "who did this" indicator. */
  updatedBy: text("updated_by"),
  updatedByName: text("updated_by_name"),
  lastChange: text("last_change"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
