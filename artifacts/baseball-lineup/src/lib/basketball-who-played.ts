// "Add who played" (game page → Game stats): where the minutes start when a
// coach enters a finished, untracked game by hand. Pure functions, tested in
// test/basketball-who-played.test.ts.

import type { RotationResult } from "./basketball-rotation.ts";

export const MINUTE = 60;
export const ON_COURT = 5;

export interface StatsRow { playerId: number; started: boolean; seconds: number }
export interface Entry { on: boolean; sec: number; started: boolean }
export type Entries = Record<number, Entry>;

/** An even share of the game for `count` players, in whole minutes. */
export const evenShare = (gameSec: number, count: number) =>
  count <= 0 ? 0 : Math.min(gameSec, Math.floor((gameSec * Math.min(ON_COURT, count)) / count / MINUTE) * MINUTE);

/**
 * Where the minutes start: what was entered before; else the saved lineup's
 * plan (players marked out left unticked); else everyone, split evenly.
 */
export function startingEntries(opts: {
  playerIds: number[];
  gameSec: number;
  saved: StatsRow[] | null;
  lineup: { absentIds: number[] } | null | undefined;
  rotation: Pick<RotationResult, "minutes" | "halves"> | null | undefined;
}): Entries {
  const { playerIds, gameSec, saved, lineup, rotation } = opts;
  const off: Entry = { on: false, sec: 0, started: false };
  if (saved) {
    const by = new Map(saved.map((p) => [p.playerId, p]));
    return Object.fromEntries(playerIds.map((id) => {
      const p = by.get(id);
      return [id, p && p.seconds > 0 ? { on: true, sec: Math.min(gameSec, p.seconds), started: p.started } : off];
    }));
  }
  if (lineup && rotation && rotation.minutes.length > 0) {
    const planned = new Map(rotation.minutes.map((m) => [Number(m.id), Math.round(m.minutes * 60)]));
    const starters = new Set((rotation.halves[0]?.rows[0]?.groups ?? []).flatMap((g) => g.ids).map(Number));
    const out = new Set(lineup.absentIds);
    return Object.fromEntries(playerIds.map((id) => {
      const sec = Math.min(gameSec, planned.get(id) ?? 0);
      return [id, !out.has(id) && sec > 0 ? { on: true, sec, started: starters.has(id) } : off];
    }));
  }
  const share = evenShare(gameSec, playerIds.length);
  return Object.fromEntries(playerIds.map((id) => [id, share > 0 ? { on: true, sec: share, started: false } : off]));
}
