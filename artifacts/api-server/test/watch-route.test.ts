// The public watch link against a real, local database: baseball is exactly as
// it was, and basketball follows the live game. Makes its own teams and removes
// them. Needs DATABASE_URL on this machine.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { basketballLiveGamesTable, db, gameEventsTable, gamesTable, lineupEntriesTable, playersTable, teamSettingsTable } from "@workspace/db";
import { hashPassword } from "../src/lib/passwords";
import watchRouter from "../src/routes/watch";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("watch-route only runs against a database on this machine");

const app = express().use(express.json()).use("/api", watchRouter);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/watch`;
const tag = `test_watch_${Date.now()}`;
const users = [`${tag}_base`, `${tag}_hoops`];
const token = (name: string) => `${tag}_${name}`.padEnd(32, "x");
const get = async (name: string, cookie = "") => {
  const r = await fetch(`${base}/${token(name)}`, { headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
};
const gameDate = new Date("2026-06-01T17:00:00Z");
const made: number[] = [];
const addGame = async (userId: string, name: string, over: Record<string, unknown> = {}) => {
  const [g] = await db.insert(gamesTable).values({ userId, opponent: "Rivals", gameDate, location: "Field 1", watchToken: token(name), ...over } as typeof gamesTable.$inferInsert).returning({ id: gamesTable.id });
  made.push(g.id);
  return g.id;
};

try {
  await db.insert(teamSettingsTable).values([
    { userId: users[0], teamName: "Test Nine", teamShortName: "Nine", sport: "baseball" },
    { userId: users[1], teamName: "Test Hoops", teamShortName: "Hoops", sport: "basketball" },
  ] as (typeof teamSettingsTable.$inferInsert)[]);

  // ── Baseball, word for word ─────────────────────────────────────────────
  const roster = await db.insert(playersTable).values([1, 2].map((n) => ({ userId: users[0], name: `Kid ${n}`, number: n })) as (typeof playersTable.$inferInsert)[]).returning({ id: playersTable.id });
  const scored = await addGame(users[0], "base", { homeAway: "away" });
  await db.insert(lineupEntriesTable).values(roster.map((p, i) => ({ userId: users[0], gameId: scored, playerId: p.id, inning: 1, battingOrder: i + 1, position: i ? "C" : "P" })) as (typeof lineupEntriesTable.$inferInsert)[]);
  await db.insert(gameEventsTable).values([
    { userId: users[0], gameId: scored, seq: 1, clientEventId: `${tag}_1`, type: "play", payload: { result: "home_run", batterId: roster[0].id } },
    { userId: users[0], gameId: scored, seq: 2, clientEventId: `${tag}_2`, type: "play", payload: { result: "single", batterId: roster[1].id } },
  ] as unknown as (typeof gameEventsTable.$inferInsert)[]);
  const baseball = (await get("base")).body;
  assert.deepEqual(Object.keys(baseball), ["teamName", "teamShortName", "opponent", "gameDate", "location", "innings", "scored", "state", "pitcher", "pitchCount", "atBat", "playByPlay", "streamUrl", "streamDelaySeconds"]);
  assert.deepEqual(Object.keys(baseball.state), ["inning", "half", "outs", "balls", "strikes", "bases", "us", "them", "ourRuns", "theirRuns", "complete"]);
  assert.deepEqual([baseball.teamName, baseball.scored, baseball.pitcher, baseball.playByPlay.length > 0], ["Test Nine", true, "#1", true]);
  assert.ok(!JSON.stringify(baseball).includes("Kid"));
  await addGame(users[0], "plain", { status: "completed", ourScore: 5, opponentScore: 4 });
  const plain = (await get("plain")).body;
  assert.deepEqual([plain.scored, plain.state.us, plain.state.them, plain.state.complete], [false, 5, 4, true]);

  // ── Basketball ──────────────────────────────────────────────────────────
  const hoops = await addGame(users[1], "hoops");
  assert.deepEqual((({ sport, status, score, teamName, opponent }) => ({ sport, status, score, teamName, opponent }))((await get("hoops")).body), { sport: "basketball", status: "upcoming", score: null, teamName: "Test Hoops", opponent: "Rivals" });
  const state = {
    phase: "live", half: 2, clockSec: 300, runningSince: Date.now(), score: { us: 2, them: 0 },
    scoreLog: [{ team: "us", pts: 2, half: 1, at: 30, on: ["1"] }], teamFouls: { "2": 3 }, oppFouls: {}, settings: { halfMinutes: 18, periods: 2 },
    players: [{ id: "1", name: "Secret Kid" }], playedSec: { "1": 30 }, undo: [{ queues: [["1"]] }], outIds: ["1"],
  };
  await db.insert(basketballLiveGamesTable).values({ gameId: hoops, userId: users[1], version: 1, state });
  let live = await get("hoops");
  assert.deepEqual([live.body.status, live.body.statusLabel, live.body.score, live.body.clock.running, live.body.fouls], ["live", "2nd half", { us: 2, them: 0 }, true, { us: 3, them: 0 }]);
  assert.ok(live.body.clock.seconds > 290 && live.body.clock.seconds <= 300);
  assert.equal(live.body.recent[0].clock, 18 * 60 - 30, "this game's own period length");
  for (const word of ["Secret", "playedSec", "undo", "outIds", "players"]) assert.ok(!JSON.stringify(live.body).includes(word), word);
  // Who scored: by number, by name once the coach allows it, never another team's player.
  const [kid] = await db.insert(playersTable).values({ userId: users[1], name: "Hoops Kid", number: 12 } as typeof playersTable.$inferInsert).returning({ id: playersTable.id });
  const by = (id: number) => ({ team: "us", pts: 2, half: 1, at: 40, on: [], by: String(id) });
  await db.update(basketballLiveGamesTable).set({ state: { ...state, scoreLog: [by(kid.id), by(roster[0].id)] } }).where(eq(basketballLiveGamesTable.gameId, hoops));
  assert.deepEqual((await get("hoops")).body.scorers, [{ name: "#12", points: 2 }, { name: "A player", points: 2 }]);
  await db.update(gamesTable).set({ watchShowNames: true }).where(eq(gamesTable.id, hoops));
  assert.deepEqual((await get("hoops")).body.recent.map((r: { by: string }) => r.by), ["A player", "Hoops"]);
  assert.ok(!JSON.stringify((await get("hoops")).body).includes("Kid"), "no last names");
  // Changing who scored changes the page; taking the basket back takes it off.
  await db.update(basketballLiveGamesTable).set({ state: { ...state, score: { us: 4, them: 0 }, scoreLog: [by(kid.id), by(kid.id)] } }).where(eq(basketballLiveGamesTable.gameId, hoops));
  assert.deepEqual((await get("hoops")).body.scorers, [{ name: "Hoops", points: 4 }]);
  await db.update(basketballLiveGamesTable).set({ state: { ...state, scoreLog: [by(kid.id), { ...by(kid.id), pts: 0, by: undefined }] } }).where(eq(basketballLiveGamesTable.gameId, hoops));
  assert.deepEqual((await get("hoops")).body.scorers, [{ name: "Hoops", points: 2 }]);
  await db.update(gamesTable).set({ watchShowNames: false }).where(eq(gamesTable.id, hoops));
  // Another team's live game under this game's number is never shown.
  await db.update(basketballLiveGamesTable).set({ userId: users[0] }).where(eq(basketballLiveGamesTable.gameId, hoops));
  assert.equal((await get("hoops")).body.status, "upcoming");
  await db.update(basketballLiveGamesTable).set({ userId: users[1] }).where(eq(basketballLiveGamesTable.gameId, hoops));

  // With a code: nothing until it's typed.
  await db.update(gamesTable).set({ watchCodeHash: await hashPassword("hoops1") }).where(eq(gamesTable.id, hoops));
  assert.deepEqual(await get("hoops"), { status: 401, body: { needsCode: true } });
  const open = (code: string) => fetch(`${base}/${token("hoops")}/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  assert.equal((await open("wrong")).status, 401);
  const cookie = (await open("hoops1")).headers.get("set-cookie")!.split(";")[0];
  assert.equal((await get("hoops", cookie)).body.status, "live");
  await db.update(gamesTable).set({ watchCodeHash: await hashPassword("other1") }).where(eq(gamesTable.id, hoops));
  assert.equal((await get("hoops", cookie)).status, 401, "a new code ends old visits");
  await db.update(gamesTable).set({ watchCodeHash: null }).where(eq(gamesTable.id, hoops));

  // Saved result, then a Reset, then turned off, then deleted.
  await db.update(gamesTable).set({ status: "completed", ourScore: 31, opponentScore: 30 }).where(eq(gamesTable.id, hoops));
  live = await get("hoops");
  assert.deepEqual([live.body.status, live.body.score], ["final", { us: 31, them: 30 }]);
  await db.delete(basketballLiveGamesTable).where(eq(basketballLiveGamesTable.gameId, hoops));
  assert.deepEqual((await get("hoops")).body.score, { us: 31, them: 30 });
  await db.update(gamesTable).set({ status: "upcoming", ourScore: null, opponentScore: null }).where(eq(gamesTable.id, hoops));
  assert.equal((await get("hoops")).body.status, "upcoming");
  await db.update(gamesTable).set({ watchToken: null }).where(eq(gamesTable.id, hoops));
  assert.equal((await get("hoops")).status, 404);
  await db.update(gamesTable).set({ watchToken: token("hoops"), deletedAt: new Date() }).where(eq(gamesTable.id, hoops));
  assert.equal((await get("hoops")).status, 404);
  console.log("watch-route: all checks passed");
} finally {
  if (made.length) {
    for (const t of [basketballLiveGamesTable, gameEventsTable, lineupEntriesTable]) await db.delete(t).where(inArray(t.gameId, made));
    await db.delete(gamesTable).where(inArray(gamesTable.id, made));
  }
  await db.delete(playersTable).where(inArray(playersTable.userId, users));
  await db.delete(teamSettingsTable).where(inArray(teamSettingsTable.userId, users));
  server.close();
}
process.exit(0);
