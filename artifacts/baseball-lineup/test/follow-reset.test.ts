// The court display when another device presses Reset game, and then Start (lib/live-sync-engine.ts).
// The server here behaves as routes/basketball-rotation.ts does: every game has a run id, version numbers
// start again at 1 after a Reset, and a save that follows a run that is gone is refused.
import assert from "node:assert/strict";
import { resetNote } from "../src/lib/live-reset-note.ts";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, pendingKey, runKey, type LiveChoice, type LiveResetInfo, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const game = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0);

const server = { live: null as RemoteLive | null, runs: 0, puts: 0, refused: 0, down: false };
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (server.down) throw new TypeError("offline");
  if (init.method === "DELETE") {
    server.live = null;
    return new Response(null, { status: 204 });
  }
  if (init.method === "PUT") {
    server.puts++;
    const b = JSON.parse(String(init.body));
    if (b.run && (!server.live || server.live.run !== b.run)) {
      server.refused++;
      return Response.json({ error: "reset", reset: true }, { status: 409 });
    }
    if (server.live && b.baseVersion === null && !b.run && b.state.phase === "pregame" && server.live.state.phase !== "pregame") {
      server.refused++;
      return Response.json({ error: "started", started: true, live: server.live }, { status: 409 });
    }
    if (server.live && b.baseVersion === null && server.live.state.phase !== "pregame") {
      server.refused++;
      return Response.json({ error: "exists", exists: true, live: server.live }, { status: 409 });
    }
    const replaced = server.live && b.baseVersion !== server.live.version ? server.live : null;
    server.live = { version: (server.live?.version ?? 0) + 1, run: server.live?.run ?? `run${++server.runs}`, state: b.state, clockDevice: server.live?.clockDevice ?? b.deviceId, updatedBy: b.deviceId, updatedByName: null, lastChange: b.change, updatedAt: "" };
    return Response.json({ live: server.live, replaced });
  }
  const q = new URL(url, "http://x").searchParams;
  const since = q.get("since");
  const run = q.get("run");
  if (server.live && since !== null && Number(since) === server.live.version && (!run || run === server.live.run)) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

/** One device: its own storage (survives a reload) and its own copy of the game, as the page keeps it. */
function device(me: string, storage = new Map<string, string>(), copy: { state: LiveState | null } = { state: null }) {
  const seen = { resets: 0, conflicts: 0, info: null as LiveResetInfo | null, choice: null as LiveChoice | null, asked: 0 };
  const engine = createLiveSync({
    gameId: 7, me, base: "", name: () => me, canWrite: () => true,
    applyRemote: (s) => (copy.state = s), localState: () => copy.state,
    reset: (info) => { seen.resets++; seen.info = info; copy.state = null; },
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict: () => void seen.conflicts++, ready() {}, gone() {}, choice: (c) => { seen.choice = c; if (c) seen.asked++; } },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: () => undefined,
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return {
    engine, seen, storage, copy, settle,
    /** A tap on this device: the page changes its copy, then shares it. */
    async tap(next: LiveState, change: string) { copy.state = next; engine.push(next, change); await settle(); },
    /** Reset game on this device, as the page and the hook do it. */
    async resetHere() { copy.state = null; engine.forgetRun(); await engine.clear(); },
  };
}
const fresh = () => Object.assign(server, { live: null, runs: 0, puts: 0, refused: 0, down: false });
/** A game nobody has scored in yet has no score: 0. */
const us = (s: LiveState | null | undefined) => (s ? (s.score?.us ?? 0) : undefined);
const them = (s: LiveState | null | undefined) => (s ? (s.score?.them ?? 0) : undefined);

// The fault: A starts and scores, B follows. A resets, starts again, scores for them. B must follow all of it.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.engine.tick(); await b.engine.tick();
  await a.tap(game, "started");
  await a.tap(addPoints(game, "us", 3, 1000), "+3 us");
  await b.engine.tick();
  assert.equal(us(b.copy.state), 3);
  assert.equal(b.storage.get(runKey(7)), "run1", "B remembers which game it follows");

  await a.resetHere();
  assert.equal(server.live, null);
  await a.engine.tick();
  assert.equal(a.seen.resets, 0, "the device that pressed Reset is not told it was reset elsewhere");
  await b.engine.tick();
  assert.equal(b.seen.resets, 1, "B is told");
  assert.deepEqual(b.seen.info, { unsent: false });
  assert.equal(resetNote(b.seen.info!), "This game was reset on another device.");
  assert.equal(b.copy.state, null, "B is back to before the start");
  await b.engine.tick();
  assert.equal(b.seen.resets, 1, "told once");

  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 2, 1000), "+2 them");
  assert.equal(server.live?.version, 2, "the new game's numbers started again");
  await b.engine.tick();
  assert.equal(them(b.copy.state), 2);
  assert.equal(us(b.copy.state), 0);
  assert.equal(b.seen.resets, 1);
  // From here it is an ordinary two-device game, both ways.
  await b.tap(addPoints(b.copy.state!, "us", 1, 2000), "+1 us");
  assert.equal(server.refused, 0);
  await a.engine.tick();
  assert.equal(us(a.copy.state), 1);
  assert.equal(them(a.copy.state), 2);
  assert.equal(a.seen.resets + a.seen.conflicts + b.seen.conflicts, 0);
}

// B didn't look between the reset and the restart (tab hidden), and the new game reached the SAME version
// number B holds. Before: "nothing new", and B's tap replaced the new game. Now B takes the new game.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await a.tap(addPoints(game, "us", 3, 1000), "+3 us");
  await b.engine.tick();
  assert.equal(b.engine.version, 2);
  await a.resetHere();
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 2, 1000), "+2 them");
  assert.equal(server.live?.version, 2);
  await b.engine.tick();
  assert.equal(b.seen.resets, 1);
  assert.equal(them(b.copy.state), 2);
  assert.equal(us(b.copy.state), 0);
}

// B taps on the old game before it has looked (or with the new game further along than B's number):
// the server refuses it and the new game is untouched. B's change is not dropped: B is asked which game to
// keep (Auditor 3: a reset only ever drops a copy that IS the server's game). "Use the other": B takes it.
for (const extra of [0, 3]) {
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await a.tap(addPoints(game, "us", 3, 1000), "+3 us");
  await b.engine.tick();
  await a.resetHere();
  await a.tap(game, "started");
  let now = addPoints(game, "them", 2, 1000);
  await a.tap(now, "+2 them");
  for (let i = 0; i < extra; i++) { now = addPoints(now, "them", 1, 1100 + i); await a.tap(now, "+1 them"); }
  await b.tap(addPoints(b.copy.state!, "us", 1, 2000), "+1 us");
  assert.equal(server.refused, 1, "B's save on the old game is refused");
  assert.equal(us(server.live?.state), 0, "the new game is untouched");
  assert.equal(them(server.live?.state), 2 + extra);
  assert.equal(b.seen.resets, 0, "nothing dropped");
  assert.ok(b.seen.choice, "B is asked");
  assert.equal(us(b.seen.choice!.mine), 4);
  assert.equal(them(b.seen.choice!.theirs), 2 + extra);
  assert.equal(us(b.copy.state), 4, "B's game is still on B");
  assert.equal(b.engine.version, null, "while asked, B follows no game");
  assert.equal(b.storage.has(runKey(7)), false);
  const putsWhileAsked = server.puts;
  await b.engine.tick();
  await b.engine.flush();
  await b.settle();
  assert.equal(server.puts, putsWhileAsked, "nothing sent while asked");
  b.engine.useTheirs();
  await b.settle();
  assert.equal(b.storage.has(pendingKey(7)), false, "nothing is left waiting to be sent");
  await b.engine.tick();
  assert.equal(them(b.copy.state), 2 + extra);
  assert.equal(a.seen.conflicts, 0);
  await a.engine.tick();
  assert.equal(us(a.copy.state), 0, "A's screen never switched");
}

// Reset only (no restart yet), and B taps on the old game: refused, nothing is created.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await b.engine.tick();
  await a.resetHere();
  await b.tap(addPoints(b.copy.state!, "us", 1, 2000), "+1 us");
  assert.equal(server.live, null);
  assert.equal(b.seen.resets, 1);
}

// B played offline on the old game, reloaded, and comes back after a reset and restart: its waiting changes
// belong to a game that no longer exists. They don't go in over the new game, and aren't dropped: B is asked.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await b.engine.tick();
  server.down = true;
  await b.tap(addPoints(b.copy.state!, "us", 2, 2000), "+2 us");
  assert.equal(b.storage.get(pendingKey(7)), "1");
  server.down = false;
  await a.resetHere();
  await a.tap(game, "started");
  const b2 = device("d_bbbb", b.storage, b.copy); // the reload
  await b2.engine.tick();
  await b2.settle();
  assert.equal(b2.seen.resets, 0);
  assert.equal(us(server.live?.state), 0, "the offline +2 did not go in over the new game");
  assert.ok(b2.seen.choice, "B is asked which game to keep");
  assert.equal(us(b2.copy.state), 2);
  assert.equal(b2.engine.version, null);
  // Keep mine: B's game goes in over the new one, knowingly (A is told, as for any kept game).
  b2.engine.keepMine();
  await b2.settle();
  assert.equal(us(server.live?.state), 2);
  assert.equal(server.live?.run, "run2", "over the game B was shown, not a new run");
  assert.equal(b2.storage.has(pendingKey(7)), false);
  await a.engine.tick();
  assert.equal(us(a.copy.state), 2);
  assert.equal(a.seen.resets, 0);
}

// The same with "Use the other": B takes the new game, its offline changes are put aside, nothing is sent.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await b.engine.tick();
  server.down = true;
  await b.tap(addPoints(b.copy.state!, "us", 2, 2000), "+2 us");
  server.down = false;
  await a.resetHere();
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 2, 1000), "+2 them");
  const b2 = device("d_bbbb", b.storage, b.copy);
  await b2.engine.tick();
  await b2.settle();
  assert.ok(b2.seen.choice);
  b2.engine.useTheirs();
  await b2.settle();
  assert.equal(them(b2.copy.state), 2);
  assert.equal(us(b2.copy.state), 0);
  assert.equal(b2.storage.has(pendingKey(7)), false);
  assert.equal(b2.storage.get(runKey(7)), "run2");
  assert.equal(us(server.live?.state), 0);
}

// Offline play with NO reset is as before: after a reload the waiting change wins and is sent.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await b.engine.tick();
  server.down = true;
  await b.tap(addPoints(b.copy.state!, "us", 2, 2000), "+2 us");
  server.down = false;
  const b2 = device("d_bbbb", b.storage, b.copy);
  await b2.engine.tick();
  await b2.settle();
  assert.equal(b2.seen.resets, 0);
  assert.equal(us(server.live?.state), 2);
  assert.equal(server.refused, 0);
  // ...and without a reload: the retry sends it.
  server.down = true;
  await b2.tap(addPoints(b2.copy.state!, "us", 1, 3000), "+1 us");
  server.down = false;
  await b2.engine.flush();
  await b2.settle();
  assert.equal(us(server.live?.state), 3);
  assert.equal(b2.seen.resets, 0);
}

// A device that reopens the page after the game was reset while it was closed: back to before the start.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await b.engine.tick();
  await a.resetHere();
  const b2 = device("d_bbbb", b.storage, b.copy);
  await b2.engine.tick();
  assert.equal(b2.seen.resets, 1);
  assert.equal(b2.copy.state, null);
}

// A game that exists only on this device (never sent, so it follows no server game) is not "reset" by an
// empty server: nothing is dropped.
{
  fresh();
  const b = device("d_bbbb", new Map(), { state: addPoints(game, "us", 5, 1000) });
  await b.engine.tick();
  await b.engine.tick();
  assert.equal(b.seen.resets, 0);
  assert.equal(us(b.copy.state), 5);
}

// The resetting device's own restart, and a second reset, never look like someone else's.
{
  fresh();
  const a = device("d_aaaa");
  await a.tap(game, "started");
  await a.resetHere();
  await a.engine.tick();
  await a.tap(game, "started");
  await a.engine.tick();
  await a.resetHere();
  await a.engine.tick();
  await a.tap(game, "started");
  assert.equal(a.seen.resets, 0);
  assert.equal(server.refused, 0);
  assert.equal(server.live?.run, "run3");
}

// ── A screen that hasn't started must not replace a game that has ──────────────────────────────────────
const notStarted = startState({ players, settings, order: players.map((p) => p.id) });
assert.equal(notStarted.phase, "pregame");

// B's page was open before A pressed Start and hasn't looked since. Someone taps +1 on B's "Start game"
// screen. Before: B's not-started game replaced A's live game on both screens. Now it is refused and B
// takes A's game.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb", new Map(), { state: null });
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 4, 1000), "+4 them");
  await b.tap(addPoints(notStarted, "us", 1, 500), "+1 us");
  assert.equal(server.refused, 1);
  assert.equal(server.live?.state.phase, "live");
  assert.equal(them(server.live?.state), 4);
  assert.equal(us(server.live?.state), 0, "A's game is untouched");
  assert.deepEqual(b.seen.info, { unsent: true, started: true });
  assert.equal(resetNote(b.seen.info!), "This game was already started on another device. Your change here wasn't saved.");
  assert.equal(b.copy.state?.phase, "live", "B shows A's game at once");
  assert.equal(them(b.copy.state), 4);
  assert.equal(b.storage.has(pendingKey(7)), false);
  // From here B follows and can score, as in any two-device game.
  await b.tap(addPoints(b.copy.state!, "us", 2, 2000), "+2 us");
  assert.equal(server.refused, 1);
  assert.equal(us(server.live?.state), 2);
  await a.engine.tick();
  assert.equal(us(a.copy.state), 2);
  assert.equal(a.seen.resets + a.seen.conflicts, 0);
}

// The same tap made with no connection, then a reload: after its first look the device would know the
// game's version, so the server could no longer tell. The device drops the tap itself and takes the game.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  server.down = true;
  await b.tap(addPoints(notStarted, "us", 1, 500), "+1 us");
  assert.equal(b.storage.get(pendingKey(7)), "1");
  server.down = false;
  await a.tap(game, "started");
  const b2 = device("d_bbbb", b.storage, b.copy);
  await b2.engine.tick();
  await b2.settle();
  assert.equal(server.live?.state.phase, "live");
  assert.equal(us(server.live?.state), 0);
  assert.equal(b2.seen.info?.started, true);
  assert.equal(b2.copy.state?.phase, "live");
  assert.equal(b2.storage.has(pendingKey(7)), false);
}

// Before anyone has started: two not-started screens may both change the game (a point logged early).
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(addPoints(notStarted, "us", 1, 100), "+1 us");
  await b.tap(addPoints(notStarted, "them", 1, 200), "+1 them");
  assert.equal(server.refused, 0);
  assert.equal(b.seen.resets, 0);
}

// The first Start of an ordinary game, with nothing on the server: accepted.
{
  fresh();
  const a = device("d_aaaa");
  await a.engine.tick();
  await a.tap(notStarted, "set up the game");
  await a.tap(game, "started");
  assert.equal(server.refused, 0);
  assert.equal(server.live?.state.phase, "live");
  assert.equal(a.seen.resets, 0);
}

// PR 128's case: a FINISHED game that exists only on a device (never sent, so no version and no run).
// With nothing on the server it is accepted. With another device's started game there, a blind first save
// no longer replaces it (Auditor 3, offline FINAL): it is refused and the coach is asked; Keep mine sends it.
for (const serverHasOne of [false, true]) {
  fresh();
  const a = device("d_aaaa");
  if (serverHasOne) await a.tap(game, "started");
  const finished = { ...addPoints(game, "us", 20, 1000), phase: "final" as const };
  const b = device("d_bbbb", new Map(), { state: finished });
  await b.tap(finished, "kept this game");
  assert.equal(server.refused, serverHasOne ? 1 : 0);
  if (serverHasOne) {
    assert.equal(server.live?.state.phase, "live", "A's game untouched");
    assert.ok(b.seen.choice, "asked");
    b.engine.keepMine();
    await b.settle();
    assert.equal(server.live?.run, "run1", "kept over the game B was shown");
  }
  assert.equal(server.live?.state.phase, "final");
  assert.equal(us(server.live?.state), 20);
  assert.equal(b.seen.resets, 0);
}

// A device that followed the game and sends it back to before the start (the new-lineup offer) is let through.
{
  fresh();
  const a = device("d_aaaa");
  await a.tap(game, "started");
  await a.tap(notStarted, "new lineup, back to before the start");
  assert.equal(server.refused, 0);
  assert.equal(server.live?.state.phase, "pregame");
}


// Auditor 3: a game only this device has, with "which game?" open, and the other device presses Reset.
// The device-only game is not wiped; with no game on the server any more there is nothing to choose.
{
  fresh();
  const a = device("d_aaaa");
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 2, 1000), "+2 them");
  const b = device("d_bbbb", new Map(), { state: addPoints(game, "us", 9, 1000) });
  await b.engine.tick();
  assert.ok(b.seen.choice, "asked");
  assert.equal(b.engine.version, null, "while asked, B adopts neither the server's version...");
  assert.equal(b.storage.has(runKey(7)), false, "...nor its run");
  await a.resetHere();
  await b.engine.tick();
  assert.equal(b.seen.resets, 0, "not wiped");
  assert.equal(us(b.copy.state), 9);
  assert.equal(b.seen.choice, null, "nothing left to choose");
  // Its next change makes it the game.
  await b.tap(addPoints(b.copy.state!, "us", 1, 2000), "+1 us");
  assert.equal(us(server.live?.state), 10);
}

// The same, and the other device starts a new game after the Reset: B is asked against the new game.
{
  fresh();
  const a = device("d_aaaa");
  await a.tap(game, "started");
  const b = device("d_bbbb", new Map(), { state: addPoints(game, "us", 9, 1000) });
  await b.engine.tick();
  assert.ok(b.seen.choice);
  await a.resetHere();
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 3, 1000), "+3 them");
  await b.engine.tick();
  assert.equal(b.seen.resets, 0);
  assert.equal(us(b.copy.state), 9);
  assert.equal(them(b.seen.choice?.theirs), 3, "asked against the new game");
  assert.equal(b.engine.version, null);
  b.engine.keepMine();
  await b.settle();
  assert.equal(us(server.live?.state), 9);
  assert.equal(server.live?.run, "run2");
}

// Auditor 3: two devices press Start at the same moment. The one that lands second takes the other's game
// without a word: no reset bar on either, one run.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.engine.tick();
  await b.engine.tick();
  b.copy.state = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 400);
  await a.tap(game, "started");
  b.engine.push(b.copy.state, "started");
  await b.settle();
  assert.equal(server.refused, 1);
  assert.equal(b.seen.resets, 0, "no reset bar on the second");
  assert.equal(b.seen.choice, null, "and no question: it holds nothing the first doesn't");
  assert.equal(b.storage.get(runKey(7)), "run1");
  assert.equal(b.engine.version, 1);
  await a.tap(addPoints(game, "us", 2, 1000), "+2 us");
  await b.engine.tick();
  assert.equal(us(b.copy.state), 2);
  await a.engine.tick();
  assert.equal(a.seen.resets + a.seen.conflicts + b.seen.conflicts, 0);
  assert.equal(server.runs, 1);
}

// A first save with play the server's game doesn't have (a game run offline on a device that never saw the
// server's, finished there): it doesn't replace the game under way; the coach is asked.
{
  fresh();
  const a = device("d_aaaa");
  await a.tap(game, "started");
  await a.tap(addPoints(game, "them", 4, 1000), "+4 them");
  const b = device("d_bbbb", new Map(), { state: null });
  b.storage.set(pendingKey(7), "1");
  b.copy.state = { ...addPoints(game, "us", 30, 1000), phase: "final" } as LiveState;
  await b.engine.tick();
  await b.settle();
  assert.equal(them(server.live?.state), 4, "A's game untouched");
  assert.ok(b.seen.choice, "B is asked");
  assert.equal(us(b.seen.choice!.mine), 30);
}

// Auditor 3 (live on main): B followed the game, closed the page; A paused with 20 s left; B reopens and,
// before its first read, its old copy (run on to 0:00) is sent as FINAL. The page no longer does that
// (lib/period-end waits for the read), and if anything is sent before the read anyway, the server refuses a
// save with no version over a game under way even though it names the run: B is asked, A's game is untouched.
{
  fresh();
  const a = device("d_aaaa");
  const b = device("d_bbbb");
  await a.tap(game, "started");
  await a.tap(addPoints(game, "us", 2, 1000), "+2 us");
  await b.engine.tick();
  assert.equal(b.storage.get(runKey(7)), "run1");
  const paused = { ...addPoints(game, "us", 2, 1000), runningSince: null, clockSec: 20 } as LiveState;
  await a.tap(paused, "paused");
  // B reopens: a new page over the same storage, its copy settled past zero.
  const stale = { ...b.copy.state!, phase: "final", clockSec: 0, runningSince: null } as LiveState;
  const b2 = device("d_bbbb", b.storage, { state: stale });
  const before = server.live!.version;
  await b2.tap(stale, "updated the game");
  assert.equal(server.live!.version, before, "not saved");
  assert.equal(server.live!.state.phase, "live");
  assert.equal(server.live!.state.clockSec, 20, "A's paused game untouched");
  assert.ok(b2.seen.choice, "B is asked, not silently put over");
  b2.engine.useTheirs();
  await b2.settle();
  assert.equal(b2.copy.state?.clockSec, 20);
  assert.equal(b2.storage.has(pendingKey(7)), false);
}

console.log("follow-reset (rebuild): ok");
