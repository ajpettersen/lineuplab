// "Add who played" (minutes entered by hand after an untracked game) against a
// real, local database: who may save, what's refused, and that the season
// totals pick it up without plus/minus, points or lineup rows. Makes its own
// teams and removes them. Needs DATABASE_URL on this machine.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray, like } from "drizzle-orm";
import {
  basketballGameLineupsTable,
  basketballGameStatsTable,
  basketballLiveGamesTable,
  basketballRotationSettingsTable,
  db,
  gamesTable,
  idempotencyKeysTable,
  playersTable,
  teamMembershipsTable,
  teamSettingsTable,
} from "@workspace/db";
import { handMinutesProblem } from "../src/lib/basketballHandMinutes";
import { gameLengthSec } from "../src/lib/basketball-season";
import { requireAuth } from "../src/middlewares/requireAuth";
import basketballRouter from "../src/routes/basketball-rotation";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("basketball-hand-minutes only runs against a database on this machine");

// ── The checks on their own ───────────────────────────────────────────────
{
  const GAME = 40 * 60;
  const roster = [1, 2, 3, 4, 5, 6, 7, 8];
  const check = (starterIds: number[], playedSec: Record<string, number>, gameSec = GAME) =>
    handMinutesProblem({ gameSec, rosterIds: roster, entry: { starterIds, playedSec } });
  const even = Object.fromEntries(roster.map((id) => [String(id), 25 * 60])); // 8 × 25 = 200 = 5 × 40
  assert.equal(check([1, 2, 3, 4, 5], even), null, "a full, even game is fine");
  assert.equal(check([], { "1": 600 }), null, "starters are optional, and minutes can be left over");
  assert.equal(check([], { "1": 0, "2": 0 }), "Tick at least one player who played.");
  assert.equal(check([], { "99": 600 }), "One of those players isn't on this team's roster.");
  assert.equal(check([99], { "1": 600 }), "One of those players isn't on this team's roster.");
  assert.equal(check([1, 2, 3, 4, 5, 6], even), "Only five players can start.");
  assert.equal(check([1, 1], even), "A starter is listed twice.");
  assert.equal(check([1], { "1": 0, "2": 600 }), "A starter needs some minutes.");
  assert.equal(check([], { "1": GAME + 1 }), "Nobody can play more than the 40-minute game.");
  assert.equal(check([], { ...even, "1": 25 * 60 + 1 }), "That's more minutes than five players on the court can play in this game.");
  assert.equal(check([], { "1": 32 * 60 }, 32 * 60), null, "quarters: 4 × 8 minutes");
}

// ── The route ─────────────────────────────────────────────────────────────
const tag = `test_hand_${Date.now()}`;
const coach = `${tag}_coach`;
const assistant = `${tag}_assistant`;
const viewer = `${tag}_viewer`;
const rival = `${tag}_rival`;
const nine = `${tag}_nine`;
const teams = [coach, rival, nine];

const app = express().use(express.json());
app.use((req, _res, next) => {
  // Stands in for the session cookie and resolveTeamContext; requireAuth is the real one.
  req.signedInUserId = req.header("x-test-user") ?? undefined;
  req.ownerUserId = req.header("x-test-team") ?? req.signedInUserId;
  next();
});
app.use("/api", requireAuth, basketballRouter);
app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).type("text/plain").send("Internal Server Error");
});
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

type Who = { user?: string; team?: string; key?: string };
const call = async (method: string, path: string, who: Who, body?: unknown) => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(who.user ? { "x-test-user": who.user } : {}),
      ...(who.team ? { "x-test-team": who.team } : {}),
      ...(who.key ? { "idempotency-key": who.key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as Record<string, any> | null };
};
const asCoach: Who = { user: coach };
const save = (gameId: number, body: unknown, who: Who = asCoach) => call("POST", `/basketball-games/${gameId}/hand-minutes`, who, body);

const made: number[] = [];
const addGame = async (userId: string, opponent: string, over: Record<string, unknown> = {}) => {
  const [g] = await db
    .insert(gamesTable)
    .values({ userId, opponent, gameDate: new Date("2026-11-01T17:00:00Z"), status: "completed", ourScore: 30, opponentScore: 28, ...over } as typeof gamesTable.$inferInsert)
    .returning({ id: gamesTable.id });
  made.push(g.id);
  return g.id;
};
const statsRow = async (gameId: number) => (await db.select().from(basketballGameStatsTable).where(eq(basketballGameStatsTable.gameId, gameId)))[0];
const rulesOf = async (userId: string) =>
  (await db.select({ rules: basketballRotationSettingsTable.rules }).from(basketballRotationSettingsTable).where(eq(basketballRotationSettingsTable.userId, userId)))[0]?.rules;

try {
  await db.insert(teamSettingsTable).values([
    { userId: coach, teamName: "Test Hoops", teamShortName: "Hoops", sport: "basketball" },
    { userId: rival, teamName: "Test Rivals", teamShortName: "Rivals", sport: "basketball" },
    { userId: nine, teamName: "Test Nine", teamShortName: "Nine", sport: "baseball" },
  ] as (typeof teamSettingsTable.$inferInsert)[]);
  await db.insert(teamMembershipsTable).values([
    { ownerUserId: coach, memberUserId: assistant, permission: "partial" },
    { ownerUserId: coach, memberUserId: viewer, permission: "view" },
  ] as (typeof teamMembershipsTable.$inferInsert)[]);
  const names = ["Ava", "Bea", "Cam", "Dee", "Eli", "Fay", "Gus", "Hal"];
  const kids = await db
    .insert(playersTable)
    .values(names.map((name, i) => ({ userId: coach, name, number: i + 1 })) as (typeof playersTable.$inferInsert)[])
    .returning({ id: playersTable.id });
  const ids = kids.map((k) => k.id);
  const [stranger] = await db.insert(playersTable).values({ userId: rival, name: "Zed", number: 9 } as typeof playersTable.$inferInsert).returning({ id: playersTable.id });
  const [batter] = await db.insert(playersTable).values({ userId: nine, name: "Yan", number: 4 } as typeof playersTable.$inferInsert).returning({ id: playersTable.id });

  const MIN = 60;
  // 40-minute game (the default, two 20-minute halves): 8 players × 25 minutes = 200 player-minutes.
  const even = { starterIds: ids.slice(0, 5), playedSec: Object.fromEntries(ids.map((id) => [String(id), 25 * MIN])) };
  const finished = await addGame(coach, "Pretend Pumas");

  // ── Who may save ────────────────────────────────────────────────────────
  assert.equal((await save(finished, even, {})).status, 401, "signed out");
  assert.equal((await save(finished, even, { user: viewer, team: coach })).status, 403, "a view-only member");
  assert.equal((await save(finished, even, { user: rival })).status, 404, "another team's coach, on their own team");
  assert.equal((await save(finished, even, { user: rival, team: coach })).status, 403, "another team's coach, pointing at this team");
  assert.equal(await statsRow(finished), undefined, "nothing was saved by any of those");
  assert.equal((await save(999_999_999, even)).status, 404, "no such game");

  // ── Only a finished basketball game ─────────────────────────────────────
  const upcoming = await addGame(coach, "Made-Up Meteors", { status: "upcoming", ourScore: null, opponentScore: null });
  assert.equal((await save(upcoming, even)).status, 409, "not finished yet");
  const cancelled = await addGame(coach, "Rained Out", { status: "cancelled", ourScore: null, opponentScore: null });
  assert.equal((await save(cancelled, even)).status, 409, "cancelled");
  const diamond = await addGame(nine, "Sluggers");
  assert.equal((await save(diamond, { starterIds: [], playedSec: { [batter.id]: 600 } }, { user: nine })).status, 400, "a baseball team's game");
  assert.equal(await statsRow(diamond), undefined);

  // ── Totals that don't make sense ────────────────────────────────────────
  const bad = async (body: unknown, why: string) => {
    const r = await save(finished, body);
    assert.equal(r.status, 400, why);
    assert.ok(typeof r.body?.error === "string" && r.body.error.length > 0, `${why}: says why`);
  };
  await bad({ starterIds: [], playedSec: {} }, "nobody ticked");
  await bad({ ...even, playedSec: { ...even.playedSec, [ids[0]]: 25 * MIN + 1 } }, "more than five on at once");
  await bad({ starterIds: [], playedSec: { [ids[0]]: 41 * MIN } }, "one player over the game length");
  await bad({ starterIds: [], playedSec: { [stranger.id]: 10 * MIN } }, "a player from another team");
  await bad({ starterIds: [stranger.id], playedSec: { [ids[0]]: 10 * MIN } }, "a starter from another team");
  await bad({ starterIds: ids.slice(0, 6), playedSec: even.playedSec }, "six starters");
  await bad({ starterIds: [ids[7]], playedSec: { [ids[0]]: 10 * MIN } }, "a starter with no minutes");
  await bad({ starterIds: [], playedSec: { [ids[0]]: -5 } }, "negative minutes");
  await bad({ starterIds: [], playedSec: { [ids[0]]: 10.5 } }, "part seconds");
  await bad({ starterIds: "all", playedSec: even.playedSec }, "a body in the wrong shape");
  assert.equal(await statsRow(finished), undefined, "nothing was saved by any of those");

  // ── A good save, by an assistant coach ──────────────────────────────────
  assert.deepEqual((await call("GET", `/basketball-games/${finished}/stats`, asCoach)).body, { tracked: false, byHand: false, players: [] });
  const saved = await save(finished, even, { user: assistant, team: coach });
  assert.deepEqual([saved.status, saved.body], [200, { ok: true }]);
  const row = await statsRow(finished);
  assert.deepEqual([...row.starterIds].sort(), [...even.starterIds].sort());
  assert.deepEqual(row.playedSec, even.playedSec);
  assert.deepEqual(row.scoreLog, [], "no scoring log");
  assert.deepEqual((await rulesOf(coach))?.handMinutes, [String(finished)]);
  const shown = (await call("GET", `/basketball-games/${finished}/stats`, { user: viewer, team: coach })).body!;
  assert.deepEqual([shown.tracked, shown.byHand, shown.players.length], [true, true, 8]);
  assert.ok(shown.players.every((p: any) => p.seconds === 25 * MIN && p.points === 0));
  assert.equal(shown.players.filter((p: any) => p.started).length, 5);

  // ── Editing a hand entry; players left at zero aren't stored ────────────
  const fewer = { starterIds: ids.slice(0, 5), playedSec: { ...Object.fromEntries(ids.slice(0, 6).map((id) => [String(id), 30 * MIN])), [ids[6]]: 0 } };
  assert.equal((await save(finished, fewer)).status, 200);
  assert.deepEqual(Object.keys((await statsRow(finished)).playedSec).sort(), ids.slice(0, 6).map(String).sort());
  assert.deepEqual((await rulesOf(coach))?.handMinutes, [String(finished)], "flagged once, not twice");

  // ── One tap, one save (the save guard) ──────────────────────────────────
  const twice = await addGame(coach, "Fictional Foxes");
  const first = await save(twice, even, { user: coach, key: `${tag}-key-1` });
  await db.update(basketballGameStatsTable).set({ starterIds: [] }).where(eq(basketballGameStatsTable.gameId, twice));
  const replay = await save(twice, { starterIds: [], playedSec: { [ids[0]]: MIN } }, { user: coach, key: `${tag}-key-1` });
  assert.deepEqual([first.status, replay.status, replay.body], [200, 200, { ok: true }], "the same key answers the same way");
  assert.deepEqual((await statsRow(twice)).playedSec, even.playedSec, "and doesn't write again");
  assert.deepEqual((await statsRow(twice)).starterIds, []);

  // ── The flag survives other saves of the team's rules ───────────────────
  const both = [String(finished), String(twice)];
  assert.deepEqual((await rulesOf(coach))?.handMinutes, both);
  assert.equal((await call("PATCH", "/basketball-rotation/rules", asCoach, { maxBenchSec: 480, neverTogether: [[String(ids[0]), String(ids[1])]] })).status, 200);
  assert.equal((await call("PATCH", "/basketball-rotation/rules", asCoach, { maxBenchSec: null, handMinutes: null } as unknown)).status, 200, "a rules save can't name the flag");
  assert.equal((await call("PUT", `/basketball-games/${finished}/timeouts`, asCoach, { rule: { count: 3, per: "half" }, usual: true })).status, 200);
  assert.equal((await call("PUT", `/basketball-games/${finished}/timeouts`, asCoach, { rule: { count: 2, per: "game" }, usual: false })).status, 200);
  assert.equal((await call("PATCH", "/basketball-rotation/default-sub-size", asCoach, { defaultSubSize: 3 })).status, 200);
  assert.equal((await call("PATCH", "/basketball-rotation/group-layout", asCoach, { groupLayout: "five-out" })).status, 200);
  assert.equal((await call("PATCH", "/basketball-rotation/group-layout", asCoach, { groupLayout: "guards-front" })).status, 200);
  assert.equal(
    (await call("PUT", "/basketball-rotation", asCoach, { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, playerTags: {}, gameDay: { absentIds: [], order: ids } })).status,
    200,
  );
  const after = (await rulesOf(coach))!;
  assert.deepEqual(after.handMinutes, both, "still flagged after every other kind of save");
  assert.deepEqual([after.neverTogether?.length, after.timeouts?.count, after.gameTimeouts?.[String(finished)]?.count], [1, 3, 2], "and those saves kept their own changes");
  // Many saves at once: none is lost.
  const third = await addGame(coach, "Imaginary Ibexes");
  const results = await Promise.all([
    save(third, even),
    call("PATCH", "/basketball-rotation/rules", asCoach, { maxOnSec: 420 }),
    call("PUT", `/basketball-games/${third}/timeouts`, asCoach, { rule: { count: 4, per: "game" }, usual: false }),
    call("PATCH", "/basketball-rotation/rules", asCoach, { minShareGapSec: 180 }),
  ]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  const raced = (await rulesOf(coach))!;
  assert.deepEqual([raced.handMinutes, raced.maxOnSec, raced.minShareGapSec, raced.gameTimeouts?.[String(third)]?.count], [[...both, String(third)], 420, 180, 4]);

  // ── Never over a game the court display tracked, or one being played ────
  const tracked = await addGame(coach, "Tracked Tigers");
  const trackedSec = Object.fromEntries(ids.slice(0, 5).map((id) => [String(id), 40 * MIN]));
  await db.insert(basketballGameStatsTable).values({ gameId: tracked, userId: coach, starterIds: ids.slice(0, 5), playedSec: trackedSec, scoreLog: [] });
  const refused = await save(tracked, even);
  assert.equal(refused.status, 409, "tracked, even with no scoring log (an older game)");
  assert.match(refused.body!.error, /Court Display/);
  assert.deepEqual((await statsRow(tracked)).playedSec, trackedSec, "untouched");
  assert.equal((await call("GET", `/basketball-games/${tracked}/stats`, asCoach)).body!.byHand, false);
  for (const phase of ["live", "halftime"]) {
    const playing = await addGame(coach, `Playing ${phase}`);
    await db.insert(basketballLiveGamesTable).values({ gameId: playing, userId: coach, state: { phase } });
    assert.equal((await save(playing, even)).status, 409, `a live game at ${phase}`);
    assert.equal(await statsRow(playing), undefined);
  }
  const opened = await addGame(coach, "Opened Only");
  await db.insert(basketballLiveGamesTable).values({ gameId: opened, userId: coach, state: { phase: "pregame" } });
  assert.equal((await save(opened, even)).status, 200, "a court display that was opened but never started doesn't block it");

  // ── Quarters: the game length follows the team's format ─────────────────
  await call("PATCH", "/basketball-rotation/rules", asCoach, { format: { periods: 4, periodMinutes: 8 } });
  const short = await addGame(coach, "Quarter Queens");
  assert.equal((await save(short, { starterIds: [], playedSec: { [ids[0]]: 33 * MIN } })).status, 400, "33 minutes in a 32-minute game");
  assert.equal((await save(short, { starterIds: [], playedSec: Object.fromEntries(ids.slice(0, 5).map((id) => [String(id), 32 * MIN])) })).status, 200);
  await call("PATCH", "/basketball-rotation/rules", asCoach, { format: { periods: 2, periodMinutes: 20 } });

  // ── A reopened game: Reset clears the hand entry and its flag ───────────
  await db.update(gamesTable).set({ status: "upcoming" }).where(eq(gamesTable.id, short));
  assert.equal((await call("DELETE", `/basketball-games/${short}/stats`, asCoach)).status, 204);
  assert.equal(await statsRow(short), undefined);
  assert.ok(!(await rulesOf(coach))!.handMinutes!.includes(String(short)), "no longer flagged");
  assert.ok((await rulesOf(coach))!.handMinutes!.includes(String(finished)), "the others still are");
  // …and one that's then played on the court display is tracked from there on.
  await db.update(gamesTable).set({ status: "upcoming" }).where(eq(gamesTable.id, opened));
  const run = { starterIds: ids.slice(0, 5), playedSec: Object.fromEntries(ids.map((id) => [String(id), 25 * MIN + 30])), log: [{ kind: "lineup", at: 0, on: ids.slice(0, 5).map(String) }] };
  assert.deepEqual((await call("PUT", `/basketball-games/${opened}/stats`, asCoach, run)).body, { ok: true });
  assert.ok(!(await rulesOf(coach))!.handMinutes!.includes(String(opened)));
  await db.update(gamesTable).set({ status: "completed" }).where(eq(gamesTable.id, opened));
  assert.equal((await save(opened, even)).status, 409, "now tracked, so no hand entry over it");

  // ── Season Stats: minutes count; no plus/minus, points or lineup rows ───
  const season = (await call("GET", "/basketball-season", asCoach)).body!;
  const handGames = [finished, twice, third];
  for (const id of handGames) assert.ok(season.games.some((g: any) => g.gameId === id && g.gameSec > 0), "the game is in the season, with a length");
  assert.ok(season.games.every((g: any) => Number.isFinite(g.gameSec)));
  for (const p of season.players) {
    for (const value of [p.seconds, p.availableSec, p.benchSec, p.games, p.starts]) assert.ok(Number.isFinite(value), "no broken numbers");
    assert.ok(p.pctAvailable === null || (Number.isFinite(p.pctAvailable) && p.pctAvailable >= 0 && p.pctAvailable <= 1));
  }
  assert.ok(season.fairnessScore === null || Number.isFinite(season.fairnessScore));
  const ava = season.players.find((p: any) => p.playerId === ids[0]);
  assert.equal(ava.perGame.find((g: any) => g.gameId === finished).seconds, 30 * MIN);
  // Hal was left out of the edited entry and the game has no saved lineup: counted as out, not as benched.
  const hal = season.players.find((p: any) => p.playerId === ids[7]);
  assert.deepEqual(hal.perGame.find((g: any) => g.gameId === finished), { gameId: finished, seconds: 0, started: false, available: false });
  // With a saved lineup, who was out follows it instead.
  await db.insert(basketballGameLineupsTable).values({ gameId: finished, userId: coach, absentIds: [ids[6]] });
  const again = (await call("GET", "/basketball-season", asCoach)).body!;
  assert.equal(again.players.find((p: any) => p.playerId === ids[7]).perGame.find((g: any) => g.gameId === finished).available, true);
  assert.equal(again.players.find((p: any) => p.playerId === ids[6]).perGame.find((g: any) => g.gameId === finished).available, false);
  const lineups = (await call("GET", "/basketball-lineups", asCoach)).body!;
  for (const id of handGames) assert.ok(!lineups.games.some((g: any) => g.gameId === id), "no lineup or plus/minus rows for a hand entry");
  assert.ok(lineups.games.some((g: any) => g.gameId === opened), "the tracked game still has them");

  // ── Audit fault 1: a court display's late save and a hand entry, in any order ──
  // A device that lost its connection re-sends its totals after the final score is in. (It is
  // accepted on an untracked finished game when it was recorded within a day of the game.)
  const today = { gameDate: new Date() };
  const late = (sec: number) => ({
    starterIds: ids.slice(0, 5),
    playedSec: Object.fromEntries(ids.map((id) => [String(id), sec])),
    log: [{ kind: "lineup", at: 0, on: ids.slice(0, 5).map(String) }, { team: "us", pts: 2, at: 30, on: ids.slice(0, 5).map(String), by: String(ids[0]) }],
    ageSec: 30,
  });
  // Hand entry first: the late save is refused, and nothing about the entry changes.
  const handFirst = await addGame(coach, "Hand First", today);
  assert.equal((await save(handFirst, even)).status, 200);
  assert.deepEqual((await call("PUT", `/basketball-games/${handFirst}/stats`, asCoach, late(25 * MIN + 30))).body, { ok: false, kept: "final" }, "same starters, nobody's minutes lower: still refused");
  assert.deepEqual([(await statsRow(handFirst)).playedSec, (await statsRow(handFirst)).scoreLog], [even.playedSec, []], "the hand entry is untouched");
  assert.equal((await call("GET", `/basketball-games/${handFirst}/stats`, asCoach)).body!.byHand, true, "and still says entered by hand");
  assert.equal((await save(handFirst, fewer)).status, 200, "the coach can still edit it");
  assert.deepEqual((await call("PUT", `/basketball-games/${handFirst}/stats`, asCoach, late(30 * MIN))).body, { ok: false, kept: "final" });
  assert.deepEqual((await statsRow(handFirst)).scoreLog, []);
  // Late save first: it is tracked data from then on, and the hand route refuses.
  const lateFirst = await addGame(coach, "Late First", today);
  assert.deepEqual((await call("PUT", `/basketball-games/${lateFirst}/stats`, asCoach, late(25 * MIN))).body, { ok: true });
  assert.equal((await save(lateFirst, even)).status, 409, "tracked, so no hand entry over it");
  assert.equal((await statsRow(lateFirst)).scoreLog.length, 2, "the tracked log is still there");
  assert.equal((await call("GET", `/basketball-games/${lateFirst}/stats`, asCoach)).body!.byHand, false);
  assert.ok(!(await rulesOf(coach))!.handMinutes!.includes(String(lateFirst)));
  // Both at the same moment: whichever lands first wins, and the other is refused. Never both.
  for (let i = 0; i < 12; i++) {
    const g = await addGame(coach, `Same Moment ${i}`, today);
    const [put, post] = await Promise.all([call("PUT", `/basketball-games/${g}/stats`, asCoach, late(25 * MIN)), save(g, even)]);
    const row = await statsRow(g);
    const flagged = (await rulesOf(coach))!.handMinutes!.includes(String(g));
    assert.ok(put.body!.ok !== (post.status === 200), `exactly one of the two is accepted (run ${i})`);
    if (put.body!.ok) assert.deepEqual([post.status, row.scoreLog.length, flagged], [409, 2, false], "the court display's save stands, unmarked");
    else assert.deepEqual([post.status, row.scoreLog.length, flagged], [200, 0, true], "the hand entry stands, marked");
  }

  // ── Audit fault 2: the game's real length is kept; no share over 100% ───
  assert.equal(gameLengthSec(90 * MIN, [40 * MIN, 10 * MIN], false, undefined), 18 * MIN, "tracked: total ÷ 5, as before");
  assert.equal(gameLengthSec(90 * MIN, [40 * MIN, 10 * MIN], true, 40 * MIN), 40 * MIN, "by hand: the length kept with the entry");
  assert.equal(gameLengthSec(90 * MIN, [40 * MIN, 10 * MIN], true, undefined), 40 * MIN, "by hand with none kept: at least its longest player");
  // The coach hands out 90 of the 200 player-minutes: Ava the whole 40, five others 10 each.
  const partial = await addGame(coach, "Partly Entered");
  const some = { starterIds: [ids[0]], playedSec: { [ids[0]]: 40 * MIN, ...Object.fromEntries(ids.slice(1, 6).map((id) => [String(id), 10 * MIN])) } };
  assert.equal((await save(partial, some)).status, 200, "minutes may be left over");
  assert.equal((await rulesOf(coach))!.handGameSec![String(partial)], 40 * MIN, "the 40-minute length is stored with the entry");
  assert.equal((await call("GET", `/basketball-games/${partial}/stats`, asCoach)).body!.gameSec, 40 * MIN);
  const shareOf = async (playerId: number, gameId: number) => {
    const all = (await call("GET", `/basketball-season?gameIds=${gameId}`, asCoach)).body!;
    return [all.games[0].gameSec, all.players.find((p: any) => p.playerId === playerId).pctAvailable];
  };
  assert.deepEqual(await shareOf(ids[0], partial), [40 * MIN, 1], "Ava played 100% of a 40-minute game (it read 222% of an 18-minute one)");
  assert.deepEqual(await shareOf(ids[1], partial), [40 * MIN, 0.25]);
  for (const p of (await call("GET", "/basketball-season", asCoach)).body!.players) assert.ok(p.pctAvailable === null || p.pctAvailable <= 1, "nobody over 100% across the season");
  // The team moves to four 6-minute quarters: the old 40-minute entry can still be edited, at its own length.
  await call("PATCH", "/basketball-rotation/rules", asCoach, { format: { periods: 4, periodMinutes: 6 } });
  assert.equal((await save(partial, some)).status, 200, "a 40-minute player in an entry saved as a 40-minute game");
  assert.equal((await save(partial, { ...some, playedSec: { ...some.playedSec, [ids[0]]: 41 * MIN } })).status, 400, "but not more than that game");
  const quarters = await addGame(coach, "Short Quarters");
  assert.equal((await save(quarters, { starterIds: [], playedSec: { [ids[0]]: 25 * MIN } })).status, 400, "a new entry follows today's 24-minute format");
  assert.equal((await save(quarters, { starterIds: [], playedSec: { [ids[0]]: 24 * MIN } })).status, 200);
  assert.equal((await rulesOf(coach))!.handGameSec![String(quarters)], 24 * MIN);
  await call("PATCH", "/basketball-rotation/rules", asCoach, { format: { periods: 2, periodMinutes: 20 } });
  // Saving again without one of the players doesn't shrink the game.
  const { [String(ids[5])]: _gone, ...without } = some.playedSec as Record<string, number>;
  assert.equal((await save(partial, { starterIds: [ids[0]], playedSec: without })).status, 200);
  assert.deepEqual(await shareOf(ids[0], partial), [40 * MIN, 1], "still a 40-minute game");
  // The bookkeeping is the server's own: nobody's setup lists which games were entered by hand.
  for (const who of [asCoach, { user: assistant, team: coach }, { user: viewer, team: coach }]) {
    const setup = (await call("GET", "/basketball-rotation", who)).body!;
    assert.deepEqual([setup.rules.handMinutes, setup.rules.handGameSec], [undefined, undefined]);
  }
  assert.equal((await call("PATCH", "/basketball-rotation/rules", asCoach, { handGameSec: null } as unknown)).status, 200, "and a rules save can't name it");
  assert.equal((await rulesOf(coach))!.handGameSec![String(partial)], 40 * MIN);
  // A reopened game played on the court display drops its mark and its kept length together.
  await db.update(gamesTable).set({ status: "upcoming" }).where(eq(gamesTable.id, quarters));
  assert.deepEqual((await call("PUT", `/basketball-games/${quarters}/stats`, asCoach, run)).body, { ok: true });
  const cleared = (await rulesOf(coach))!;
  assert.deepEqual([cleared.handMinutes!.includes(String(quarters)), cleared.handGameSec![String(quarters)]], [false, undefined]);
  assert.equal(cleared.handGameSec![String(partial)], 40 * MIN, "the others keep theirs");

  // ── Many saves at once never stop the server (more than the 10 database connections) ──
  // A save that holds the team's settings lock must not wait for a second connection: with the pool
  // used up by saves waiting for that lock, nothing would ever move again, for any team.
  const within = <T,>(ms: number, what: string, p: Promise<T>) =>
    Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))]);
  const rush = await addGame(coach, "All At Once", today);
  const burst = await within(20_000, "25 saves at once", Promise.all(
    Array.from({ length: 25 }, (_, i) => (i % 2 ? save(rush, even) : call("PUT", `/basketball-games/${rush}/stats`, asCoach, late(25 * MIN)))),
  ));
  assert.ok(burst.every((r) => [200, 409].includes(r.status)), `all 25 answered: ${burst.map((r) => r.status).join(" ")}`);
  const puts = burst.filter((_, i) => i % 2 === 0);
  const posts = burst.filter((_, i) => i % 2 === 1);
  const rushRow = await statsRow(rush);
  if (rushRow.scoreLog.length) assert.ok(posts.every((r) => r.status === 409) && puts.every((r) => r.body!.ok), "the court display got there first: every hand entry refused");
  else assert.ok(posts.every((r) => r.status === 200) && puts.every((r) => r.body!.ok === false), "the hand entry got there first: every court display save refused");
  assert.equal((await within(5_000, "another team's request afterwards", call("GET", "/basketball-rotation", { user: rival }))).status, 200, "the server still answers other teams");
  // Eleven court display saves on an untracked finished game (the case that froze the server).
  const eleven = await addGame(coach, "Eleven Saves", today);
  const sent = await within(20_000, "11 court display saves at once", Promise.all(Array.from({ length: 11 }, () => call("PUT", `/basketball-games/${eleven}/stats`, asCoach, late(25 * MIN)))));
  assert.ok(sent.every((r) => r.status === 200 && r.body!.ok === true), "all 11 answered and accepted");
  assert.equal((await within(5_000, "a request afterwards", call("GET", "/basketball-rotation", { user: rival }))).status, 200);
  // And if the lock really is stuck somewhere, a save gives up and says so; it doesn't wait for ever.
  let release!: () => void;
  const gate = new Promise<void>((yes) => (release = yes));
  let held!: () => void;
  const holding = new Promise<void>((yes) => (held = yes));
  const holder = db.transaction(async (tx) => {
    await tx.select().from(basketballRotationSettingsTable).where(eq(basketballRotationSettingsTable.userId, coach)).for("update");
    held();
    await gate;
  });
  await holding;
  const stuck = await addGame(coach, "Stuck Lock", today);
  const [busyPut, busyPost] = await within(15_000, "saves against a held lock", Promise.all([call("PUT", `/basketball-games/${stuck}/stats`, asCoach, late(25 * MIN)), save(stuck, even)]));
  assert.deepEqual([busyPut.status, busyPost.status], [503, 503], "both say busy, try again");
  assert.match(busyPost.body!.error, /busy right now/);
  release();
  await holder;
  assert.equal(await statsRow(stuck), undefined, "nothing was half-saved");
  assert.equal((await save(stuck, even)).status, 200, "and it saves once the lock is free");

  console.log("basketball-hand-minutes: all checks passed");
} finally {
  if (made.length) {
    for (const t of [basketballLiveGamesTable, basketballGameStatsTable, basketballGameLineupsTable]) await db.delete(t).where(inArray(t.gameId, made));
    await db.delete(gamesTable).where(inArray(gamesTable.id, made));
  }
  await db.delete(playersTable).where(inArray(playersTable.userId, teams));
  await db.delete(basketballRotationSettingsTable).where(inArray(basketballRotationSettingsTable.userId, teams));
  await db.delete(teamMembershipsTable).where(eq(teamMembershipsTable.ownerUserId, coach));
  await db.delete(teamSettingsTable).where(inArray(teamSettingsTable.userId, teams));
  await db.delete(idempotencyKeysTable).where(like(idempotencyKeysTable.key, `${tag}%`));
  server.close();
}
process.exit(0);
