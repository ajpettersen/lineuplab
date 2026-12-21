import assert from "node:assert/strict";
import { basketsFrom } from "@workspace/scoring/basketball";
import { basketballScoreboard, familyLabels, pickSeasonGame, seasonLabels } from "../src/lib/basketballWatch";

const now = new Date("2026-12-05T15:30:00Z");
const game = { status: "upcoming", us: null, them: null };
const tap = (team: "us" | "them", pts: number, half: number, at: number) => ({ team, pts, half, at, on: ["1", "2", "3", "4", "5"] });
const live = (over: Record<string, unknown> = {}) => ({
  updatedAt: new Date(now.getTime() - 5000),
  phase: "live",
  half: 1,
  clockSec: 600,
  runningSince: now.getTime() - 10_000,
  score: { us: 4, them: 3 },
  scoreLog: [tap("us", 2, 1, 60), tap("them", 3, 1, 90), tap("us", 3, 1, 120), tap("us", -1, 1, 125)],
  teamFouls: { "1": 7 },
  oppFouls: { "1": 10 },
  timeoutBy: null,
  halfMinutes: 20,
  periods: 2,
  overtimes: null,
  ...over,
});
const board = (over: Record<string, unknown> = {}, g: Parameters<typeof basketballScoreboard>[0] = game) => basketballScoreboard(g, live(over), now);

// No live game: not started (also after a Reset), then the saved result, or cancelled.
assert.deepEqual([basketballScoreboard(game, null, now).status, basketballScoreboard(game, null, now).score], ["upcoming", null]);
const done = { status: "completed", us: 20, them: 18 };
assert.deepEqual(basketballScoreboard(done, null, now).score, { us: 20, them: 18 });
assert.equal(basketballScoreboard(done, null, now).status, "final");
assert.deepEqual([basketballScoreboard({ ...done, us: null }, null, now).status, basketballScoreboard({ ...done, us: null }, null, now).score], ["final", null]);
assert.equal(board({}, { ...game, status: "cancelled" }).status, "cancelled");

// Running: the clock is counted down to now; stopped: it stays. At zero it waits.
assert.deepEqual(board().clock, { seconds: 590, running: true });
assert.deepEqual(board({ runningSince: null }).clock, { seconds: 600, running: false });
assert.deepEqual(board({ clockSec: 4 }).clock, { seconds: 0, running: false });
assert.equal(board({ clockSec: 4 }).status, "live");
assert.deepEqual(board({ runningSince: now.getTime() + 3000 }).clock, { seconds: 600, running: true }, "an iPad whose clock is ahead");
assert.equal(board({ runningSince: null, timeoutBy: "them" }).timeout, "them");
assert.deepEqual(board().score, { us: 4, them: 3 });
assert.deepEqual(board().fouls, { us: 7, them: 10 });
assert.deepEqual(board().bonus, { us: "Double bonus", them: "Bonus" });
assert.deepEqual(board({ periods: 4, teamFouls: { "1": 5 }, oppFouls: {} }).bonus, { us: null, them: "Bonus" });
// The team's own bonus numbers (court display settings.bonus); odd or missing ones mean 7 / 10 / 5.
assert.deepEqual(board({ bonus: { oneAndOne: 8, double: 11, quarter: 4 } }).bonus, { us: "Bonus", them: null }, "their 10 is under our double; our 7 under our one-and-one");
assert.deepEqual(board({ bonus: { oneAndOne: 5, double: 7, quarter: 4 } }).bonus, { us: "Double bonus", them: "Double bonus" });
assert.deepEqual(board({ periods: 4, teamFouls: { "1": 4 }, oppFouls: { "1": 3 }, bonus: { oneAndOne: 7, double: 10, quarter: 4 } }).bonus, { us: null, them: "Bonus" });
assert.deepEqual(board({ bonus: { oneAndOne: 9, double: 9, quarter: 5 } }).bonus, { us: "Double bonus", them: "Bonus" }, "double not above the one-and-one: the defaults");
assert.deepEqual(board({ bonus: "seven" }).bonus, { us: "Double bonus", them: "Bonus" }, "junk: the defaults");
assert.deepEqual(board({ bonus: null }).bonus, { us: "Double bonus", them: "Bonus" });

// Scoring: newest first, the running score, time left, and the minus folded in.
assert.deepEqual(board().recent, [
  { id: 2, team: "us", points: 2, period: "1st half", clock: 1080, us: 4, them: 3, by: null },
  { id: 1, team: "them", points: 3, period: "1st half", clock: 1110, us: 2, them: 3, by: null },
  { id: 0, team: "us", points: 2, period: "1st half", clock: 1140, us: 2, them: 0, by: null },
]);
assert.equal(board({ scoreLog: Array.from({ length: 80 }, (_, i) => tap("us", 1, 1, i)) }).recent.length, 30);
assert.equal(board({ scoreLog: Array.from({ length: 80 }, (_, i) => tap("us", 1, 1, i)) }).recent[0].us, 80);
// Taps: a minus bigger than the last basket goes on to the one before, per team.
assert.deepEqual(basketsFrom([tap("us", 2, 1, 1), tap("them", 2, 1, 2), tap("us", 1, 1, 3), tap("us", -2, 1, 4)]).map((b) => [b.id, b.team, b.pts]), [[0, "us", 1], [1, "them", 2]]);

// Who scored, when the scorer said: shown the way the coach allows, corrections taken off.
const credited = { scoreLog: [{ ...tap("us", 2, 1, 60), by: "7" }, { ...tap("us", 3, 1, 90), by: "8" }, tap("us", 2, 1, 95), { ...tap("us", 3, 1, 99), by: "7" }, tap("us", -1, 1, 100)] };
const shown = basketballScoreboard(game, live(credited), now, (id) => `#${id}`);
assert.deepEqual(shown.scorers, [{ name: "#7", points: 4 }, { name: "#8", points: 3 }]);
assert.deepEqual(shown.recent.map((r) => [r.by, r.points]), [["#7", 2], [null, 2], ["#8", 3], ["#7", 2]]);
assert.deepEqual(basketballScoreboard(done, live(credited), now, (id) => `#${id}`).scorers, shown.scorers, "kept after the final");
// What families call each player: never a last name.
const kid = (id: number, firstName: string, lastName: string, number: number | null = null, name = `${firstName} ${lastName}`.trim()) => ({ id, name, firstName, lastName, number });
const team = [
  kid(1, "Luke", "Petersen"), kid(2, "luke", "Adams", 4), kid(3, "Mary Jane", "Olson", 5), kid(4, "Sam", "Berg", 6), kid(5, "Sam", "Boyd", 7),
  kid(6, "", "", null, "Henry Quist"), kid(7, "", "", 9, "Quist, Walter"), kid(8, "Vinny Zeller", ""), kid(9, "", "Ivers", 10, "Ivers"),
];
const labels = (roster = team) => roster.map((p) => familyLabels(roster)(String(p.id)));
assert.deepEqual(labels(), ["Luke P", "luke A", "Mary Jane", "Sam B #6", "Sam B #7", "Henry", "Walter", "Vinny", "#10"]);
assert.deepEqual(labels([kid(1, "Luke", "Petersen")]), ["Luke"]);
assert.equal(familyLabels(team)("99"), "A player");
// Box score: by period, from the whole log, with corrections and Undo taken off.
const by = (id: string, pts: number, half: number) => ({ ...tap("us", pts, half, half * 60), by: id });
const boxOf = (log: unknown[], us: number, them: number, over: Record<string, unknown> = {}, g: Parameters<typeof basketballScoreboard>[0] = game) =>
  basketballScoreboard(g, live({ scoreLog: log, score: { us, them }, ...over }), now, (id) => `P${id}`).box!;
const log = [by("7", 2, 1), tap("them", 3, 1, 70), by("8", 3, 1), tap("us", -1, 1, 80), tap("us", 1, 2, 90), by("7", 2, 2), { ...tap("us", 0, 2, 95) }];
assert.deepEqual(boxOf(log, 7, 3, { half: 2 }), {
  periods: ["1st", "2nd"],
  us: { by: [4, 3], total: 7 },
  them: { by: [3, 0], total: 3 },
  scorers: [{ name: "P7", by: [2, 2], total: 4 }, { name: "P8", by: [2, 0], total: 2 }],
  uncredited: { by: [0, 1], total: 1 },
});
assert.deepEqual(boxOf(log.slice(0, 2), 2, 3).us, { by: [2, null], total: 2 }, "the 2nd half hasn't been played");
assert.equal(boxOf(log.slice(0, 2), 2, 3).uncredited, null);
const long = boxOf([...Array.from({ length: 80 }, () => by("7", 1, 1)), by("8", 2, 5), tap("them", 1, 6, 9)], 82, 1, { periods: 4, half: 6, overtimes: [3, 2] });
assert.deepEqual([long.periods, long.us, long.them.by, long.scorers[0].total], [["Q1", "Q2", "Q3", "Q4", "OT", "OT2"], { by: [80, 0, 0, 0, 2, 0], total: 82 }, [0, 0, 0, 0, 0, 1], 80], "more baskets than the recent list holds");
// The final: the same when it matches the log; totals only when the coach saved another score.
const at = { phase: "final", half: 2 };
assert.deepEqual(boxOf(log, 7, 3, at, { status: "completed", us: 7, them: 3 }), boxOf(log, 7, 3, { half: 2 }));
const fixed = boxOf(log, 7, 3, at, { status: "completed", us: 9, them: 3 });
assert.deepEqual(fixed, { periods: [], us: { by: [], total: 9 }, them: { by: [], total: 3 }, scorers: [{ name: "P7", by: [], total: 4 }, { name: "P8", by: [], total: 2 }], uncredited: { by: [], total: 3 } });
assert.deepEqual([boxOf(log, 7, 3, at, { status: "completed", us: 5, them: 3 }).uncredited, boxOf(log, 7, 3, at, { status: "completed", us: 7, them: 4 }).periods], [null, []]);
// A basket taken back with Undo stays in the log worth 0: gone from the page, and the rest keep their ids.
const undone = basketballScoreboard(game, live({ scoreLog: [credited.scoreLog[0], { ...tap("us", 0, 1, 90) }, ...credited.scoreLog.slice(2)] }), now, (id) => `#${id}`);
assert.deepEqual([undone.scorers, undone.recent.map((r) => r.id)], [[{ name: "#7", points: 4 }], [3, 2, 0]]);
assert.deepEqual(basketballScoreboard(game, live(credited), now).scorers.map((x) => x.name), ["A player", "A player"]);

// Periods, breaks, overtime, final.
assert.equal(board({ phase: "pregame", runningSince: null }).status, "upcoming");
assert.deepEqual([board({ phase: "halftime" }).status, board({ phase: "halftime" }).statusLabel, board({ phase: "halftime" }).clock], ["break", "Halftime", null]);
assert.equal(board({ phase: "halftime", periods: 4 }).statusLabel, "End of Q1");
assert.equal(board({ phase: "halftime", periods: 4, half: 2 }).statusLabel, "Halftime");
assert.equal(board({ phase: "halftime", half: 2, overtimes: [3] }).statusLabel, "Overtime next");
const ot = board({ half: 4, overtimes: [3, 2], teamFouls: { "2": 8 }, scoreLog: [tap("us", 2, 4, 43 * 60 + 30)] });
assert.deepEqual(ot.period, { number: 4, label: "OT2", overtime: true });
assert.equal(ot.recent[0].clock, 90);
assert.equal(ot.fouls!.us, 8, "fouls carry into overtime");
assert.deepEqual([board({ phase: "final", half: 2 }).statusLabel, board({ phase: "final", half: 3, overtimes: [3] }).statusLabel], ["Final", "Final (OT)"]);
assert.deepEqual(board({ phase: "final" }).score, { us: 4, them: 3 });
// Once the result is saved, that's the score, even if the court display was left running.
assert.deepEqual([board({}, done).status, board({}, done).score, board({}, done).clock], ["final", { us: 20, them: 18 }, null]);

// Nothing about players gets out, and a broken live game doesn't break the page.
const secret = { ...live(), playedSec: { "1": 5 }, outIds: ["2"], queues: [["1"]], players: [{ id: "1", name: "Luke" }], lineupLog: [], starterIds: ["1"] };
const text = JSON.stringify(basketballScoreboard(game, secret, now));
for (const word of ["Luke", "playedSec", "outIds", "queues", "players", '"on"', "starterIds", "lineupLog"]) assert.ok(!text.includes(word), word);
assert.deepEqual(Object.keys(board()).sort(), ["bonus", "box", "clock", "fouls", "period", "recent", "score", "scorers", "serverTime", "sport", "status", "statusLabel", "timeout", "updatedAt"]);
const broken = basketballScoreboard(game, { updatedAt: now, phase: 7, half: "x", score: null, scoreLog: [null, { team: "us" }, tap("us", 2, 1, 5)], teamFouls: "no" }, now);
assert.equal(broken.status, "upcoming");
assert.deepEqual(broken.recent.map((r) => r.id), [2]);
// ── Season link ──────────────────────────────────────────────────────────
// What families call players: by number unless the coach turned names on; never a last name.
assert.deepEqual(team.map((p) => seasonLabels(false)(team)(String(p.id))), ["A player", "#4", "#5", "#6", "#7", "A player", "#9", "A player", "#10"]);
assert.deepEqual(team.map((p) => seasonLabels(true)(team)(String(p.id))), labels());
for (const show of [true, false]) for (const p of team) for (const last of ["Petersen", "Adams", "Olson", "Berg", "Boyd", "Quist", "Zeller", "Ivers"]) assert.ok(!seasonLabels(show)(team)(String(p.id)).includes(last));
assert.equal(seasonLabels(false)(team)("99"), "A player");
// Which game: live, then one that just ended, then the next, then the last.
const hour = 60 * 60 * 1000;
const sg = (id: number, inHours: number, status = "upcoming") => ({ id, gameDate: new Date(now.getTime() + inHours * hour), status });
const season = [sg(1, -72, "completed"), sg(2, -24), sg(3, -1), sg(4, 24), sg(5, 48), sg(6, 96, "cancelled")];
const court = (gameId: number, phase: unknown, agoHours = 0) => ({ gameId, phase, updatedAt: new Date(now.getTime() - agoHours * hour) });
const pick = (courts: ReturnType<typeof court>[], games = season) => pickSeasonGame(games, courts, now)?.id ?? null;
assert.equal(pick([]), 3, "a game that should have started an hour ago is still next");
assert.equal(pick([], season.filter((g) => g.id !== 3)), 4, "otherwise the next one");
assert.equal(pick([court(4, "live")]), 4, "live wins, even ahead of its time");
assert.equal(pick([court(4, "halftime")]), 4);
assert.equal(pick([court(4, "pregame")]), 3, "a court display opened early isn't live");
assert.equal(pick([court(2, "live", 0.5), court(4, "live", 0.1)]), 4, "two left running: the latest change");
assert.equal(pick([court(4, "live", 7)]), 3, "a court display nobody touched for hours isn't live");
assert.equal(pick([court(1, "live")]), 3, "a saved result is never live again");
const played = [...season.filter((g) => g.id !== 3), sg(3, -2, "completed")];
assert.equal(pick([court(3, "final", 0.5)], played), 3, "the final stays up after the buzzer, ahead of the next game");
assert.equal(pick([court(3, "live", 0.5)], played), 3, "saved as completed with the court display still running");
assert.equal(pick([court(3, "final", 3)], played), 4, "…for a couple of hours");
assert.equal(pick([court(3, "final", 0.5), court(4, "live")], played), 4, "…until the next one starts");
assert.equal(pick([court(2, "final", 0.5)]), 3, "an old game a coach just fixed doesn't come back");
assert.equal(pick([court(1, "live", 1)]), 3, "a saved result is never live again");
assert.equal(pick([court(1, "live", 1)], [season[0]]), 1);
assert.equal(pick([], season.slice(0, 2)), 2, "season over: the most recent");
assert.equal(pick([], [sg(7, -5, "completed"), sg(8, -1, "cancelled")]), 7, "a cancelled game only when there's nothing else");
assert.equal(pick([], [sg(8, -1, "cancelled")]), 8);
assert.equal(pick([], [sg(9, 24, "cancelled")]), null, "nothing played and nothing coming");
assert.equal(pick([]), pick([court(6, "live")]), "never a cancelled game as live");
assert.equal(pick([], []), null);
console.log("basketball-watch: all checks passed");
