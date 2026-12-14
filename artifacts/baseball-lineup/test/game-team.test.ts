// The shared /games/:id/display page and the court display go by the GAME's team, not the account's active
// team (lib/game-team.ts, lib/live-sync-engine.ts). The active team is one setting for every device: switched
// on a phone, it changes under an iPad running the court display.
import assert from "node:assert/strict";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, pendingKey, refusedKey, type LiveRefused, type RemoteLive } from "../src/lib/live-sync-engine.ts";
import { displaySport, fieldOnOtherTeam, headerNames, readGameTeam, teamStanding, type GameTeam, type TeamStanding } from "../src/lib/game-team.ts";
import { refusedNote } from "../src/lib/court-cant-save.ts";

// ---- Which display: the game's sport.
const bb: GameTeam = { kind: "on", ownerUserId: "usr_head", sport: "basketball", teamName: "Testville Tigers" };
const base: GameTeam = { kind: "on", ownerUserId: "usr_head", sport: "baseball", teamName: "Owls" };
// The game's own sport wins over the active team's, both ways (baseball is the mirror case).
assert.equal(displaySport({ gameTeam: bb, gameTeamLoading: false, courtGameHere: false, activeSport: "baseball" }), "basketball");
assert.equal(displaySport({ gameTeam: base, gameTeamLoading: false, courtGameHere: false, activeSport: "basketball" }), "baseball");
// Not known yet: wait (null), unless a court game is kept here for it.
assert.equal(displaySport({ gameTeam: undefined, gameTeamLoading: true, courtGameHere: false, activeSport: "baseball" }), null);
assert.equal(displaySport({ gameTeam: undefined, gameTeamLoading: true, courtGameHere: true, activeSport: "baseball" }), "basketball");
// Taken off the team (or no answer, offline): play kept here means the court; else the active team's sport, as before.
assert.equal(displaySport({ gameTeam: { kind: "not-on-team" }, gameTeamLoading: false, courtGameHere: true, activeSport: "baseball" }), "basketball");
assert.equal(displaySport({ gameTeam: undefined, gameTeamLoading: false, courtGameHere: false, activeSport: "baseball" }), "baseball");
assert.equal(displaySport({ gameTeam: { kind: "missing" }, gameTeamLoading: false, courtGameHere: false, activeSport: "basketball" }), "basketball");

// ---- Where the coach stands with the game's team.
assert.equal(teamStanding(bb, "usr_head"), "on");
assert.equal(teamStanding(bb, "usr_other"), "other-team");
assert.equal(teamStanding({ kind: "not-on-team" }, "usr_other"), "left-team");
assert.equal(teamStanding({ kind: "missing" }, "usr_head"), "unknown", "deleted is the existing 'gone' handling");
assert.equal(teamStanding(undefined, "usr_head"), "unknown");
assert.equal(teamStanding(bb, null), "unknown");

// ---- The server's answer.
const res = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
assert.deepEqual(await readGameTeam(res(200, { ownerUserId: "usr_head", sport: "basketball", teamName: "Testville Tigers", teamShortName: "Tigers" })), { ...bb, teamShortName: "Tigers" });
assert.equal((await readGameTeam(res(200, { ownerUserId: "usr_head", sport: "basketball", teamName: "Testville Tigers" }))).kind, "on", "a server without the short name still answers");
assert.deepEqual(await readGameTeam(res(403, { notOnTeam: true })), { kind: "not-on-team" });
assert.deepEqual(await readGameTeam(res(404, {})), { kind: "missing" });
await assert.rejects(readGameTeam(res(500, {})), "no answer: the last one is kept");
await assert.rejects(readGameTeam(res(403, {})), "a 403 that isn't 'not on team' is not taken as one");

// ---- The court header's names (Auditor 1 on 144): off the team, the game's team's, never the active team's.
{
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  const active = { teamName: "Bats Baseball", teamShortName: "BATS" };
  const tigers: GameTeam = { ...bb, teamShortName: "Tigers" };
  // On the team: the game's team's names, not the settings kept on the device, which may be the last team used
  // here (Auditor 1: "BATS" on a Tiles game until a reload). The names are noted on the device.
  assert.deepEqual(headerNames({ gameId: 5, gameTeam: tigers, offTeam: false, settings: active, store }), { teamName: "Testville Tigers", teamShortName: "Tigers" });
  // On the team with no answer yet (offline, nothing saved): its settings, as before.
  assert.deepEqual(headerNames({ gameId: 7, gameTeam: undefined, offTeam: false, settings: active, store }), active);
  // Another team active (also after a reload): the game's team's names from the server.
  assert.deepEqual(headerNames({ gameId: 5, gameTeam: tigers, offTeam: true, settings: active, store }), { teamName: "Testville Tigers", teamShortName: "Tigers" });
  // Taken off the team (the server no longer says the names): the ones kept on the device.
  assert.deepEqual(headerNames({ gameId: 5, gameTeam: { kind: "not-on-team" }, offTeam: true, settings: active, store }), { teamName: "Testville Tigers", teamShortName: "Tigers" });
  // Nothing kept: empty (the header says "Us"), never the active team's.
  assert.deepEqual(headerNames({ gameId: 6, gameTeam: { kind: "not-on-team" }, offTeam: true, settings: active, store }), { teamName: "", teamShortName: "" });
}

// ---- A baseball game opened while another team is active: say whose it is, with a switch.
assert.deepEqual(fieldOnOtherTeam(base, "usr_bb"), { ownerUserId: "usr_head", teamName: "Owls" });
assert.equal(fieldOnOtherTeam(base, "usr_head"), null, "its own team: the field, as before");
assert.equal(fieldOnOtherTeam(bb, "usr_bb"), null, "basketball: the court handles it");
assert.equal(fieldOnOtherTeam({ kind: "not-on-team" }, "usr_bb"), null);
assert.equal(fieldOnOtherTeam(base, null), null, "active team not known: nothing said");

// ---- The words.
assert.equal(refusedNote({ why: "left-team", change: "Tigers +3" }), "Not saved: Tigers +3. You are no longer on this team.");
assert.match(refusedNote({ why: "other-team", change: "Tigers +3", teamName: "Testville Tigers" }), /^Not saved: Tigers \+3\. .*Switch back to Testville Tigers.*kept on this device/);
for (const why of ["other-team", "left-team"] as const) assert.doesNotMatch(refusedNote({ why, change: "x" }), /offline|sync|deleted/i);

// ---- The court display's saves (the engine), with a server whose games are read through the active team.
const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const game = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0);

const server = { live: null as RemoteLive | null, puts: 0, gets: 0, deletedGame: false, teamActive: true, firstSaveRule: false };
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  // Another team active (or the game deleted): the game isn't found.
  if (!server.teamActive || server.deletedGame) {
    if (init.method === "PUT") server.puts++; else server.gets++;
    return new Response(null, { status: 404 });
  }
  if (init.method === "PUT") {
    server.puts++;
    const b = JSON.parse(String(init.body));
    // The server's rule (PR 134): a save that carries no version, over a game under way, is a second first save.
    if (server.firstSaveRule && b.baseVersion == null && server.live) return Response.json({ exists: true, live: server.live }, { status: 409 });
    server.live = { version: (server.live?.version ?? 0) + 1, state: b.state, clockDevice: server.live?.clockDevice ?? b.deviceId, updatedBy: b.deviceId, updatedByName: null, lastChange: b.change, updatedAt: "" };
    return Response.json({ live: server.live, replaced: null });
  }
  server.gets++;
  const since = new URL(url, "http://x").searchParams.get("since");
  if (server.live && since !== null && Number(since) === server.live.version) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

/** One court display. `team.now` is what the page knows; `team.server` is what a fresh look finds. */
function display(storage: Map<string, string>, team: { now: TeamStanding; server: TeamStanding }, start: LiveState | null = null) {
  const page = { state: start };
  const timers: { fn: () => void; ms: number }[] = [];
  const seen = { refused: null as LiveRefused | null, gone: false, online: true, rechecks: 0, asked: 0, resets: 0 };
  const engine = createLiveSync({
    gameId: 9, me: "d_ipad", base: "", name: () => "Sam", canWrite: () => true,
    refused: (r) => (seen.refused = r),
    applyRemote: (s) => { page.state = s; }, localState: () => page.state,
    standing: () => team.now,
    reset: () => void seen.resets++,
    recheckTeam: async () => { seen.rechecks++; team.now = team.server; return team.now; },
    on: { clockDevice() {}, clockName() {}, activity() {}, online: (v) => (seen.online = v), conflict() {}, ready() {}, gone: (v) => (seen.gone = v), choice: (c) => { if (c) seen.asked++; } },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: (fn, ms) => void timers.push({ fn, ms }),
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, seen, page, timers, settle, async runTimers() { const due = timers.splice(0); due.forEach((t) => t.fn()); await settle(); } };
}

// Switched to another team on a phone mid-game; the iPad scores before it has heard. The save isn't found:
// it's the team, not a deleted game. Refused, kept here, said as "other team", never "deleted" or "offline".
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: true });
  const storage = new Map<string, string>();
  const team = { now: "on" as TeamStanding, server: "on" as TeamStanding };
  const d = display(storage, team);
  await d.engine.tick();
  d.page.state = game;
  d.engine.push(game, "started");
  await d.settle();
  assert.equal(server.live?.version, 1);
  server.teamActive = false;
  team.server = "other-team";
  const scored = addPoints(game, "us", 3, 1000);
  d.page.state = scored;
  d.engine.push(scored, "Tigers +3");
  await d.settle();
  assert.equal(d.seen.rechecks, 1, "a 404 makes the page look again at the team");
  assert.deepEqual(d.seen.refused, { why: "other-team", change: "Tigers +3" });
  assert.equal(d.seen.gone, false, "not 'deleted'");
  assert.equal(d.seen.online, true, "not 'offline'");
  assert.equal(storage.get(pendingKey(9)), "1", "the play is kept here");
  assert.equal(JSON.parse(storage.get(refusedKey(9))!).why, "other-team");
  assert.deepEqual(d.timers, [], "nothing is retried against the other team");
  // More play while off the team: kept here, nothing sent, no looks either.
  const puts = server.puts, gets = server.gets;
  const more = addPoints(scored, "us", 2, 2000);
  d.page.state = more;
  d.engine.push(more, "Tigers +2");
  await d.engine.tick();
  await d.settle();
  assert.equal(server.puts, puts);
  assert.equal(server.gets, gets);

  // A reload while still off the team: still says why (from the device), still sends nothing.
  const r = display(storage, { now: "other-team", server: "other-team" }, more);
  await r.runTimers();
  assert.equal(r.seen.refused?.why, "other-team");
  await r.engine.tick();
  assert.equal(server.puts, puts);

  // Switched back (the page learns it): what was kept goes out, nothing lost, the bar goes.
  server.teamActive = true;
  team.now = "on"; team.server = "on";
  d.engine.teamChanged();
  await d.settle();
  assert.equal(d.seen.refused, null);
  assert.equal(server.live?.version, 2);
  assert.equal(server.live?.state.score.us, 5, "both baskets made while off the team are saved");
  assert.equal(storage.has(refusedKey(9)), false);
}

// Reloaded while off the team, then switched back (with the server's first-save rule): the page looks first and
// sends on top of the game it saw, not as a save without a version (which would ask "which game?" for nothing).
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: true, firstSaveRule: true });
  const storage = new Map<string, string>();
  const team = { now: "on" as TeamStanding, server: "on" as TeamStanding };
  const d = display(storage, team);
  d.page.state = game;
  d.engine.push(game, "started");
  await d.settle();
  assert.equal(server.live?.version, 1);
  server.teamActive = false; team.server = "other-team";
  const scored = addPoints(game, "us", 3, 1000);
  d.page.state = scored;
  d.engine.push(scored, "Tigers +3");
  await d.settle();
  assert.equal(d.seen.refused?.why, "other-team");
  // Reload: a new page knows no version.
  const t2 = { now: "other-team" as TeamStanding, server: "other-team" as TeamStanding };
  const r = display(storage, t2, scored);
  await r.runTimers();
  server.teamActive = true; t2.now = "on"; t2.server = "on";
  r.engine.teamChanged();
  await r.settle(); await r.settle();
  assert.equal(r.seen.refused, null);
  assert.equal(server.live?.version, 2, "sent as a change to the game it saw");
  assert.equal(server.live?.state.score.us, 3);
  server.firstSaveRule = false;
}

// Auditor 3, F-B: the game was started on another device and this one followed it. Refused off the team, the
// page reloaded (still off it), then the team back with nothing played meanwhile: same run, same version. It
// is sent as it is, without "the game went on" and without a "reset" bar. With and without the reload.
for (const reload of [true, false]) {
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: true, firstSaveRule: true });
  server.live = { version: 1, state: game, clockDevice: "d_phone", updatedBy: "d_phone", updatedByName: "Alex", lastChange: "started", updatedAt: "", run: "run-1" } as RemoteLive;
  const storage = new Map<string, string>();
  const team = { now: "on" as TeamStanding, server: "on" as TeamStanding };
  const d = display(storage, team);
  await d.engine.tick();
  await d.settle();
  assert.deepEqual(d.page.state, game, "follows the phone's game");
  server.teamActive = false; team.server = "other-team"; team.now = "other-team";
  d.engine.teamChanged();
  const scored = addPoints(game, "us", 3, 1000);
  d.page.state = scored;
  d.engine.push(scored, "Tigers +3");
  await d.settle();
  assert.equal(d.seen.refused?.why, "other-team");
  let e = d;
  if (reload) {
    const t2 = { now: "other-team" as TeamStanding, server: "other-team" as TeamStanding };
    e = display(storage, t2, scored);
    // The page tells the engine where it stands, as it does on every load.
    e.engine.teamChanged();
    await e.runTimers();
    server.teamActive = true; t2.now = "on"; t2.server = "on";
  } else {
    server.teamActive = true; team.now = "on"; team.server = "on";
  }
  e.engine.teamChanged();
  await e.settle(); await e.settle();
  assert.equal(e.seen.asked, 0, `${reload ? "after a reload" : "no reload"}: nothing happened meanwhile, so nothing to ask`);
  assert.equal(e.seen.resets, 0, `${reload ? "after a reload" : "no reload"}: no "reset on another device"`);
  assert.equal(e.seen.refused, null);
  assert.equal(server.live?.version, 2, "sent as a change to the game it was made on");
  assert.equal(server.live?.state.score.us, 3);
  server.firstSaveRule = false;
}

// Taken off the game's team: refused as "no longer on this team"; the play stays here.
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: true });
  const storage = new Map<string, string>();
  const team = { now: "on" as TeamStanding, server: "on" as TeamStanding };
  const d = display(storage, team);
  d.page.state = game;
  d.engine.push(game, "started");
  await d.settle();
  server.teamActive = false;
  team.server = "left-team";
  const scored = addPoints(game, "us", 3, 1000);
  d.page.state = scored;
  d.engine.push(scored, "Tigers +3");
  await d.settle();
  assert.deepEqual(d.seen.refused, { why: "left-team", change: "Tigers +3" });
  assert.equal(d.seen.gone, false);
  assert.equal(storage.get(pendingKey(9)), "1");
  // Added back to the team later: it goes out, after a look.
  server.teamActive = true;
  team.now = "on";
  d.engine.teamChanged();
  await d.settle();
  assert.equal(d.seen.refused, null);
  assert.equal(server.live?.state.score.us, 3);
}

// The page already knows another team is active: the change isn't even sent.
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: false });
  const storage = new Map<string, string>();
  const d = display(storage, { now: "other-team", server: "other-team" });
  d.page.state = game;
  d.engine.push(game, "started");
  await d.settle();
  assert.equal(server.puts, 0);
  assert.deepEqual(d.seen.refused, { why: "other-team", change: "started" });
}

// A look (no change waiting) finds nothing because the team changed: no "deleted" bar, no refusal (nothing
// unsaved), and no more looks until the team is back.
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: false, teamActive: false });
  const storage = new Map<string, string>();
  const team = { now: "on" as TeamStanding, server: "other-team" as TeamStanding };
  const d = display(storage, team);
  await d.engine.tick();
  await d.settle();
  assert.equal(d.seen.gone, false);
  assert.equal(d.seen.refused, null);
  const gets = server.gets;
  await d.engine.tick();
  assert.equal(server.gets, gets);
}

// A deleted game is still "deleted" (the team didn't change): unchanged behavior.
{
  Object.assign(server, { live: null, puts: 0, gets: 0, deletedGame: true, teamActive: true });
  const storage = new Map<string, string>();
  const d = display(storage, { now: "on", server: "unknown" });
  d.page.state = game;
  d.engine.push(game, "started");
  await d.settle();
  assert.equal(d.seen.gone, true);
  assert.equal(d.seen.refused, null);
}
console.log("game-team: ok");
