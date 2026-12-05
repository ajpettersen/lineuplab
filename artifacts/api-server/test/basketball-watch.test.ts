import assert from "node:assert/strict";
import { basketsFrom } from "@workspace/scoring/basketball";
import { basketballScoreboard, familyLabels } from "../src/lib/basketballWatch";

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
const labels = (on: boolean, roster = team) => roster.map((p) => familyLabels(roster, on)(String(p.id)));
assert.deepEqual(labels(true), ["Luke P", "luke A", "Mary Jane", "Sam B #6", "Sam B #7", "Henry", "Walter", "Vinny", "#10"]);
assert.deepEqual(labels(false), ["A player", "#4", "#5", "#6", "#7", "A player", "#9", "A player", "#10"]);
assert.deepEqual(labels(true, [kid(1, "Luke", "Petersen")]), ["Luke"]);
assert.equal(familyLabels(team, true)("99"), "A player");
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
assert.deepEqual(Object.keys(board()).sort(), ["bonus", "clock", "fouls", "period", "recent", "score", "scorers", "serverTime", "sport", "status", "statusLabel", "timeout", "updatedAt"]);
const broken = basketballScoreboard(game, { updatedAt: now, phase: 7, half: "x", score: null, scoreLog: [null, { team: "us" }, tap("us", 2, 1, 5)], teamFouls: "no" }, now);
assert.equal(broken.status, "upcoming");
assert.deepEqual(broken.recent.map((r) => r.id), [2]);
console.log("basketball-watch: all checks passed");
