// The basketball season follow link against a real, local database: the
// coach's controls (routes/season-watch.ts) and the families' page
// (routes/watch.ts, /watch/team/:token). Makes its own teams and removes
// them. Needs DATABASE_URL on this machine, with lib/db/sql/season-watch-link.sql applied.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { basketballLiveGamesTable, db, gamesTable, playersTable, seasonWatchLinksTable, teamMembershipsTable, teamSettingsTable } from "@workspace/db";
import watchRouter from "../src/routes/watch";
import seasonWatchRouter from "../src/routes/season-watch";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("season-watch only runs against a database on this machine");

const tag = `test_season_${Date.now()}`;
const hoops = `${tag}_hoops`;
const nine = `${tag}_nine`;
const viewer = `${tag}_viewer`;
// Who is signed in and which team they're on, as requireAuth + resolveTeamContext would set it.
let as = { userId: hoops, ownerUserId: hoops };
const app = express()
  .use(express.json())
  .use("/api", watchRouter)
  .use((req, _res, next) => {
    Object.assign(req, as);
    next();
  })
  .use("/api", seasonWatchRouter);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, any>, cache: r.headers.get("cache-control") };
};
const coach = (body: unknown) => call("PUT", "/season-watch", body);
const follow = (token: string) => call("GET", `/watch/team/${token}`);

const hour = 60 * 60 * 1000;
const made: number[] = [];
const addGame = async (userId: string, opponent: string, inHours: number, over: Record<string, unknown> = {}) => {
  const [g] = await db
    .insert(gamesTable)
    .values({ userId, opponent, gameDate: new Date(Date.now() + inHours * hour), location: "Gym 1", ...over } as typeof gamesTable.$inferInsert)
    .returning({ id: gamesTable.id });
  made.push(g.id);
  return g.id;
};

try {
  await db.insert(teamSettingsTable).values([
    { userId: hoops, teamName: "Test Hoops", teamShortName: "Hoops", sport: "basketball" },
    { userId: nine, teamName: "Test Nine", teamShortName: "Nine", sport: "baseball" },
  ] as (typeof teamSettingsTable.$inferInsert)[]);

  // ── Off by default, and only for coaches who can share ─────────────────
  assert.deepEqual((await call("GET", "/season-watch")).body, { sport: "basketball", enabled: false, token: null, showNames: false, hiddenGameIds: [] });
  await db.insert(teamMembershipsTable).values({ ownerUserId: hoops, memberUserId: viewer, permission: "view" } as typeof teamMembershipsTable.$inferInsert);
  as = { userId: viewer, ownerUserId: hoops };
  assert.equal((await call("GET", "/season-watch")).status, 403, "a view-only coach never sees the token");
  assert.equal((await coach({ enabled: true })).status, 403);
  as = { userId: hoops, ownerUserId: hoops };

  // ── Baseball keeps per-game links only ──────────────────────────────────
  as = { userId: nine, ownerUserId: nine };
  assert.equal((await coach({ enabled: true })).status, 400);
  assert.equal((await db.select().from(seasonWatchLinksTable).where(eq(seasonWatchLinksTable.userId, nine))).length, 0);
  as = { userId: hoops, ownerUserId: hoops };

  // ── On: a random 24-byte token, names off ───────────────────────────────
  const on = await coach({ enabled: true });
  assert.equal(on.status, 200);
  const token: string = on.body.token;
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(Buffer.from(token, "base64url").length, 24);
  assert.deepEqual(on.body, { enabled: true, token, showNames: false, hiddenGameIds: [] });
  assert.equal((await coach({ enabled: true })).body.token, token, "turning it on again keeps the link");

  // No games yet.
  let page = await follow(token);
  assert.deepEqual([page.status, page.body.noGames, page.body.teamName, page.body.schedule], [200, true, "Test Hoops", []]);
  assert.equal(page.cache, "no-store");

  // ── Every game on the schedule shows up by itself ───────────────────────
  const old = await addGame(hoops, "Old Rivals", -72, { status: "completed", ourScore: 30, opponentScore: 20 });
  const next = await addGame(hoops, "Next Rivals", 24, { watchToken: `${tag}_game`.padEnd(32, "x"), streamUrl: "https://youtube.com/live/abc" });
  const later = await addGame(hoops, "Later Rivals", 48);
  await addGame(hoops, "Practice", 30, { type: "practice" });
  const gone = await addGame(hoops, "Deleted Rivals", 12, { deletedAt: new Date() });
  await addGame(nine, "Baseball Rivals", 12);
  page = await follow(token);
  assert.deepEqual([page.body.sport, page.body.season, page.body.opponent, page.body.status, page.body.streamUrl], ["basketball", true, "Next Rivals", "upcoming", "https://youtube.com/live/abc"]);
  assert.deepEqual(
    page.body.schedule.map((g: any) => [g.opponent, g.status, g.score, g.current]),
    [["Old Rivals", "final", { us: 30, them: 20 }, false], ["Next Rivals", "upcoming", null, true], ["Later Rivals", "upcoming", null, false]],
    "no practices, no deleted games, no other team's games",
  );
  assert.deepEqual(Object.keys(page.body.schedule[0]), ["opponent", "gameDate", "location", "status", "score", "current"]);
  for (const word of ["Deleted Rivals", "Baseball Rivals", "Practice"]) assert.ok(!JSON.stringify(page.body).includes(word), word);

  // ── Live when it starts; who scored by number until names are on ───────
  const kids = await db
    .insert(playersTable)
    .values([
      { userId: hoops, name: "Secret Kidlastname", firstName: "Secret", lastName: "Kidlastname", number: 12 },
      { userId: hoops, name: "Other Hiddenname", firstName: "Other", lastName: "Hiddenname", number: null },
    ] as (typeof playersTable.$inferInsert)[])
    .returning({ id: playersTable.id });
  const state = {
    phase: "live", half: 1, clockSec: 300, runningSince: Date.now(), score: { us: 4, them: 0 },
    scoreLog: kids.map((k, i) => ({ team: "us", pts: 2, half: 1, at: 30 + i, on: kids.map((x) => String(x.id)), by: String(k.id) })),
    teamFouls: {}, oppFouls: {}, settings: { halfMinutes: 18, periods: 2 },
    players: [{ id: String(kids[0].id), name: "Secret Kidlastname" }], playedSec: { [kids[0].id]: 30 }, plusMinus: { [kids[0].id]: 4 }, lineupLog: [], outIds: [],
  };
  await db.insert(basketballLiveGamesTable).values({ gameId: later, userId: hoops, version: 1, state });
  page = await follow(token);
  assert.deepEqual([page.body.opponent, page.body.status, page.body.score], ["Later Rivals", "live", { us: 4, them: 0 }], "the live game, ahead of the next one");
  assert.deepEqual(page.body.scorers, [{ name: "#12", points: 2 }, { name: "A player", points: 2 }]);
  const coachOnly = ["Kidlastname", "Hiddenname", "Secret", "playedSec", "plusMinus", "lineupLog", "outIds", "players", '"on"'];
  for (const word of coachOnly) assert.ok(!JSON.stringify(page.body).includes(word), word);
  assert.deepEqual((await coach({ enabled: true, showNames: true })).body.showNames, true);
  page = await follow(token);
  assert.deepEqual(page.body.scorers.map((s: { name: string }) => s.name).sort(), ["Other", "Secret"], "first names once the coach allows it");
  for (const word of coachOnly.filter((w) => w !== "Secret")) assert.ok(!JSON.stringify(page.body).includes(word), word);
  await coach({ enabled: true, showNames: false });

  // ── A coach can hide one game ───────────────────────────────────────────
  const hide = (id: number, hidden: boolean) => call("PUT", `/season-watch/games/${id}`, { hidden });
  assert.deepEqual((await hide(later, true)).body.hiddenGameIds, [later]);
  assert.deepEqual((await hide(later, true)).body.hiddenGameIds, [later], "hiding twice keeps one");
  page = await follow(token);
  assert.equal(page.body.opponent, "Next Rivals", "a hidden live game isn't shown");
  assert.ok(!page.body.schedule.some((g: { opponent: string }) => g.opponent === "Later Rivals"));
  assert.equal((await hide(made[made.length - 1], true)).status, 404, "another team's game");
  assert.equal((await hide(gone, true)).status, 404, "a deleted game");
  assert.deepEqual((await hide(later, false)).body.hiddenGameIds, []);
  assert.equal((await follow(token)).body.opponent, "Later Rivals");

  // The game's own link is untouched by any of it.
  const own = await call("GET", `/watch/${`${tag}_game`.padEnd(32, "x")}`);
  assert.deepEqual([own.status, own.body.opponent, own.body.status], [200, "Next Rivals", "upcoming"]);
  assert.equal(own.body.season, undefined);

  // ── New link and off: the old token stops at once ───────────────────────
  const renewed = await coach({ enabled: true, newLink: true });
  assert.notEqual(renewed.body.token, token);
  assert.equal((await follow(token)).status, 404, "the old link");
  assert.equal((await follow(renewed.body.token)).status, 200);
  assert.deepEqual((await coach({ enabled: false })).body, { enabled: false, token: null, showNames: false, hiddenGameIds: [] });
  assert.equal((await follow(renewed.body.token)).status, 404);
  assert.equal((await hide(later, true)).status, 404, "nothing to hide from while it's off");
  const again = await coach({ enabled: true });
  assert.ok(again.body.token !== token && again.body.token !== renewed.body.token, "on again is a new link");
  assert.equal(again.body.showNames, false, "and back to the safer setting");

  // A team that switches to baseball loses the page; nonsense tokens find nothing.
  await db.update(teamSettingsTable).set({ sport: "baseball" }).where(eq(teamSettingsTable.userId, hoops));
  assert.equal((await follow(again.body.token)).status, 404);
  await db.update(teamSettingsTable).set({ sport: "basketball" }).where(eq(teamSettingsTable.userId, hoops));
  for (const bad of ["short", "x".repeat(200), `${tag}_game`.padEnd(32, "x")]) assert.equal((await follow(bad)).status, 404, bad);
  assert.equal((await call("GET", `/watch/${again.body.token}`)).status, 404, "a season token isn't a game token");

  console.log("season-watch: all checks passed");
} finally {
  if (made.length) {
    await db.delete(basketballLiveGamesTable).where(inArray(basketballLiveGamesTable.gameId, made));
    await db.delete(gamesTable).where(inArray(gamesTable.id, made));
  }
  await db.delete(playersTable).where(inArray(playersTable.userId, [hoops, nine]));
  await db.delete(seasonWatchLinksTable).where(inArray(seasonWatchLinksTable.userId, [hoops, nine]));
  await db.delete(teamMembershipsTable).where(eq(teamMembershipsTable.ownerUserId, hoops));
  await db.delete(teamSettingsTable).where(inArray(teamSettingsTable.userId, [hoops, nine]));
  server.close();
}
process.exit(0);
