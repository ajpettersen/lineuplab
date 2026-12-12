// Fairness and best-five notices, ready to show: before the season's next
// game, on a game's plan (Set Lineup, game page) and during the game. Empty
// when all is well. For coaches only. Players read the court display too, so
// the live ones never say who is in which half.
//
// Pure functions, tested in test/basketball-fairness.test.ts.

import { afterGame, gameFairness, minutesFairness, splitText, startsFairness, type FairnessCheck, type FairnessLine, type FairnessRule } from "./basketball-fairness.ts";
import { bestFive, noUpperOn } from "./basketball-best-five.ts";
import { bench, elapsedGameSec, firstFlexShift, flexDone, flexFive, nextSub, onCourtIds, projectMinutes, type LiveState } from "./basketball-live.ts";
import type { PairingRules } from "./basketball-pairing.ts";
import { gameLength, periodName, periodsOf, type BasketballPlayer, type BasketballSettings, type RotationResult } from "./basketball-rotation.ts";

export interface CoachAlert {
  /** Stable while the same thing is true: use it to dismiss or to notify only once. */
  key: string;
  kind: "season-minutes" | "season-starts" | "game-minutes" | "no-upper" | "best-five";
  /** "warn" = outside what the coach asked for; "tip" = worth knowing. */
  level: "warn" | "tip";
  text: string;
  /** Who it's about (for "best-five": the five). */
  ids: string[];
}

type NameOf = (id: string) => string;
const clock = (sec: number) => `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;
const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function minutesAlert(c: FairnessCheck | null, rule: FairnessRule, kind: "season-minutes" | "game-minutes", when: string, nameOf: NameOf, perGame: boolean): CoachAlert[] {
  if (!c?.split || c.short.length === 0) return [];
  const who = c.short.map((s) => `${nameOf(s.id)} (${clock(s.by)}${perGame ? " a game" : ""} short)`);
  return [{
    key: `${kind}:${c.short.map((s) => s.id).sort().join(",")}`,
    kind,
    level: "warn",
    text: `Playing time ${when} is ${c.split[0]}/${c.split[1]}, past your ${splitText(rule.minutes!)}: ${list(who)}.`,
    ids: c.short.map((s) => s.id),
  }];
}

function startsAlert(c: FairnessCheck | null, rule: FairnessRule, after: boolean, nameOf: NameOf): CoachAlert[] {
  if (!c?.split || c.short.length === 0) return [];
  const who = c.short.map((s) => `${nameOf(s.id)} (${s.by} more)`);
  return [{
    key: `season-starts:${c.short.map((s) => s.id).sort().join(",")}`,
    kind: "season-starts",
    level: "warn",
    text: `${after ? "Even after this game, starts" : "Starts"} are past your ${splitText(rule.starts!)}. To get there: ${list(who)}.`,
    ids: c.short.map((s) => s.id),
  }];
}

/** The season so far (dashboard, Rotation Report). */
export function seasonAlerts(lines: FairnessLine[], rule: FairnessRule, nameOf: NameOf): CoachAlert[] {
  return [
    ...minutesAlert(minutesFairness(lines, rule), rule, "season-minutes", "this season", nameOf, true),
    ...startsAlert(startsFairness(lines, rule), rule, false, nameOf),
  ];
}

/**
 * A game's plan before it starts. Pass the season without this game
 * (fairnessLines with its id). Flex time nobody is picked for isn't counted.
 */
export function planAlerts(input: {
  plan: RotationResult;
  players: BasketballPlayer[];
  settings: BasketballSettings;
  season: FairnessLine[] | null;
  rule: FairnessRule;
  upperHalf?: string[] | null;
  pairing?: PairingRules | null;
  nameOf: NameOf;
}): CoachAlert[] {
  const { plan, rule, nameOf, upperHalf } = input;
  const rows = plan.halves.flatMap((h) => h.rows);
  if (rows.length === 0) return [];
  const ids = plan.minutes.map((m) => m.id);
  const gameSec = input.settings.halfMinutes * 60 * periodsOf(input.settings);
  const on = (row: (typeof rows)[number]) => (row.flex ? row.pick?.ids ?? [] : row.groups.flatMap((g) => g.ids));
  const planned: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  for (const row of rows) for (const id of on(row)) planned[id] = (planned[id] ?? 0) + row.minutes * 60;
  const starters = on(rows[0]);
  // Someone the open flex time can still bring up to the target isn't a problem yet.
  const openSec = rows.filter((row) => row.flex && !row.pick).reduce((n, row) => n + row.minutes * 60, 0);
  const game = gameFairness(planned, ids, gameSec, rule);
  const out = minutesAlert(game && { ...game, short: game.short.filter((x) => x.by > openSec) }, rule, "game-minutes", "in this plan", nameOf, false);
  if (input.season?.some((l) => l.availableGames > 0)) {
    // This game's own unfairness is already said above; here only what's left of the season's.
    const before = new Set(minutesFairness(input.season, rule)?.short.map((s) => s.id));
    const after = afterGame(input.season, planned, ids, starters, gameSec);
    const minutes = minutesFairness(after.filter((l) => ids.includes(l.id)), rule);
    if (minutes) out.push(...minutesAlert({ ...minutes, short: minutes.short.filter((s) => before.has(s.id)) }, rule, "season-minutes", "after this game", nameOf, true));
    // Starts: those who are here, still short and not starting.
    const starts = startsFairness(after.filter((l) => ids.includes(l.id)), rule);
    if (starts) out.push(...startsAlert({ ...starts, short: starts.short.filter((s) => !starters.includes(s.id)) }, rule, true, nameOf));
  }
  const weak = rows.filter((row) => noUpperOn(on(row), ids, upperHalf));
  if (weak.length) {
    const at = weak.map((row) => `${row.clock} ${periodName(row.half, periodsOf(input.settings))}`);
    out.push({
      key: `no-upper:${weak.map((row) => row.shift).join(",")}`,
      kind: "no-upper",
      level: "warn",
      text: `Nobody from your upper half is on at ${at.slice(0, 3).join(", ")}${at.length > 3 ? ` and ${at.length - 3} more` : ""}.`,
      ids: [],
    });
  }
  const flex = rows.find((row) => row.flex);
  const best = bestFive({ ids, players: input.players, settings: input.settings, upperHalf, pairing: input.pairing, owedSec: new Map(ids.map((id) => [id, -planned[id]])) });
  if (flex && !flex.pick && best) {
    out.push({ key: `best-five:${[...best.ids].sort().join(",")}`, kind: "best-five", level: "tip", text: `Best five available to finish: ${list(best.ids.map(nameOf))}.`, ids: best.ids });
  }
  return out;
}

/** How long before the flex the live best five comes up (with the closing-five reminder). */
export const BEST_FIVE_LEAD_SEC = 120;

/**
 * During the game: is it heading outside the target, is the next group
 * missing the upper half, and who should finish. `s` must be settled.
 */
export function liveAlerts(s: LiveState, input: { rule: FairnessRule; upperHalf?: string[] | null; pairing?: PairingRules | null; nameOf: NameOf }): CoachAlert[] {
  if (s.phase === "pregame" || s.phase === "final") return [];
  const { rule, nameOf, upperHalf } = input;
  const here = [...onCourtIds(s), ...bench(s)].filter((id) => !s.outIds.includes(id));
  const gameSec = gameLength(s.settings) * 60;
  const { sec, openSec, flexAtSec } = projectMinutes(s);
  const heading = gameFairness(sec, here, gameSec, rule);
  // Someone the open flex time can still bring up to the target isn't a problem yet.
  const short = heading?.short.filter((x) => x.by > openSec) ?? [];
  const out: CoachAlert[] = [];
  if (heading?.split && short.length) out.push({
    key: `game-minutes:${short.map((x) => x.id).sort().join(",")}`,
    kind: "game-minutes",
    level: "warn",
    ids: short.map((x) => x.id),
    text: `On this plan the game ends ${heading.split[0]}/${heading.split[1]}, past your ${splitText(rule.minutes!)}: ${list(short.map((x) => `${nameOf(x.id)} (${clock(x.by)} short)`))}. Rebalance evens out the rest.`,
  });

  const change = nextSub(s);
  const next = [...onCourtIds(s).filter((id) => !change.out.includes(id)), ...change.in];
  if (noUpperOn(onCourtIds(s), here, upperHalf)) {
    out.push({ key: `no-upper:now:${s.subsMade}`, kind: "no-upper", level: "warn", text: "Check who's on: you may want a stronger group out there.", ids: [] });
  } else if (change.in.length && noUpperOn(next, here, upperHalf)) {
    out.push({ key: `no-upper:next:${s.subsMade + 1}`, kind: "no-upper", level: "warn", text: "Check the next sub: you may want to keep someone on.", ids: [] });
  }

  if (firstFlexShift(s) !== null && !flexDone(s)) {
    const best = bestFive({ ids: here, players: s.players, settings: s.settings, upperHalf, pairing: input.pairing, homes: s.homes, owedSec: new Map(here.map((id) => [id, -(sec[id] ?? 0)])) });
    const picked = flexFive(s);
    const until = (flexAtSec ?? Infinity) - elapsedGameSec(s);
    const same = best && picked.length > 0 && best.ids.every((id) => picked.includes(id));
    // With a five already picked, only say so when someone in it has left the game.
    const lost = (s.flexIds ?? []).some((id) => s.outIds.includes(id));
    if (best && !same && until <= BEST_FIVE_LEAD_SEC && (picked.length === 0 || lost)) {
      out.push({ key: `best-five:${[...best.ids].sort().join(",")}`, kind: "best-five", level: "tip", text: `Best five available to finish: ${list(best.ids.map(nameOf))}.`, ids: best.ids });
    }
  }
  return out;
}
