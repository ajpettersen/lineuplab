// The court display when the server refuses a save (lib/live-sync-engine.ts): the coach was lowered to
// read-only, or the sign-in ended, while the page was open. Neither is "offline".
import assert from "node:assert/strict";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, keptKey, pendingKey, refusedKey, type LiveChoice, type LiveRefused, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const game = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0);

/** The server's live route for one game; `refuse` makes it answer every save with that status. */
const server = { live: null as RemoteLive | null, puts: 0, refuse: 0 };
const save = (state: LiveState, by: string, baseVersion: number | null) => {
  const replaced = server.live && baseVersion !== server.live.version ? server.live : null;
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? by, updatedBy: by, updatedByName: null, lastChange: "x", updatedAt: "" };
  return { live: server.live, replaced };
};
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (init.method === "PUT") {
    server.puts++;
    if (server.refuse) return new Response(null, { status: server.refuse });
    const b = JSON.parse(String(init.body));
    return Response.json(save(b.state, b.deviceId, b.baseVersion));
  }
  const since = new URL(url, "http://x").searchParams.get("since");
  if (server.live && since !== null && Number(since) === server.live.version) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

/** One court display: its own storage, timers run by hand. */
function display(storage: Map<string, string>, start: LiveState | null = null, canWrite = true) {
  const page = { state: start, canWrite };
  const timers: { fn: () => void; ms: number }[] = [];
  const seen = { applied: null as LiveState | null, online: true, refused: null as LiveRefused | null, conflicts: 0, choice: null as LiveChoice | null };
  const engine = createLiveSync({
    gameId: 7, me: "d_ipad", base: "", name: () => "Sam", canWrite: () => page.canWrite,
    refused: (r) => (seen.refused = r),
    applyRemote: (s) => { seen.applied = s; page.state = s; }, localState: () => page.state,
    on: { clockDevice() {}, clockName() {}, activity() {}, online: (v) => (seen.online = v), conflict: () => void seen.conflicts++, ready() {}, gone() {}, choice: (c) => (seen.choice = c) },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: (fn, ms) => void timers.push({ fn, ms }),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { engine, seen, page, timers, settle, async runTimers() { const due = timers.splice(0); due.forEach((t) => t.fn()); await settle(); await settle(); } };
}

// Lowered to read-only mid-game: the save is refused. Not "offline", no retries, the play stays here.
{
  Object.assign(server, { live: null, puts: 0, refuse: 0 });
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  assert.equal(server.live?.version, 1);
  server.refuse = 403;
  const scored = addPoints(game, "us", 3, 1000);
  d.engine.push(scored, "+3 us");
  await d.settle(); await d.settle();
  assert.equal(server.puts, 2);
  assert.deepEqual(d.seen.refused, { why: "no-access", change: "+3 us" });
  assert.equal(d.seen.online, true, "refused is not offline");
  assert.deepEqual(d.timers, [], "no retry is set");
  assert.equal(storage.get(pendingKey(7)), "1", "the play is still marked as waiting here");
  // Another tap before the page learns the role: kept, not sent.
  d.engine.push(addPoints(scored, "us", 2, 2000), "+2 us");
  await d.settle();
  assert.equal(server.puts, 2);
  // The other device's change does not replace the play here by itself.
  save(addPoints(game, "them", 2, 1500), "d_phone", 1);
  d.seen.applied = null;
  await d.engine.tick();
  assert.equal(d.seen.applied, null);
  // "Show the saved game": the server's game, and the refusal is over.
  assert.equal(await d.engine.useSaved(), true);
  assert.equal(d.seen.applied?.score.them, 2);
  assert.equal(d.seen.applied?.score.us, 0);
  assert.equal(d.seen.refused, null);
  assert.equal(storage.has(pendingKey(7)), false);
  assert.equal(d.engine.pending, null);
  assert.equal(server.puts, 2, "nothing was sent");
  // From then on it follows.
  save(addPoints(game, "them", 3, 1800), "d_phone", 2);
  await d.engine.tick();
  assert.equal(d.seen.applied?.score.them, 3);
}

// Refused, then given the role back with the page open, and nobody else touched the game: the play goes up.
{
  Object.assign(server, { live: null, puts: 0, refuse: 0 });
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  server.refuse = 403;
  const scored = addPoints(game, "us", 3, 1000);
  d.page.state = scored;
  d.engine.push(scored, "+3 us");
  await d.settle(); await d.settle();
  assert.equal(d.seen.refused?.why, "no-access");
  assert.deepEqual(JSON.parse(storage.get(refusedKey(7))!), { change: "+3 us", version: 1, run: null }, "written down, with the version (and run, none here) it was made on");
  server.refuse = 0;
  await d.engine.retry();
  await d.settle(); await d.settle();
  assert.equal(server.live?.state.score.us, 3);
  assert.equal(d.seen.refused, null);
  assert.equal(d.seen.choice, null, "not asked: the server's game hadn't moved");
  assert.equal(storage.has(refusedKey(7)), false);
  await d.engine.retry(); // nothing refused: does nothing
  await d.settle();
  assert.equal(server.puts, 3);
}

// Refused, and the head coach played on meanwhile. Before: the moment the role came back, the member's old
// game replaced the one being played, and the head coach's screen changed without a word. Now nothing is
// sent: the member is asked, with the game being played offered first.
for (const answer of ["theirs", "mine"] as const) {
  Object.assign(server, { live: null, puts: 0, refuse: 0 });
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  server.refuse = 403;
  const mine = addPoints(game, "us", 5, 1000);
  d.page.state = mine;
  d.engine.push(mine, "+3 us");
  await d.settle(); await d.settle();
  // The head coach's device plays on to 8-4.
  const theirs = addPoints(addPoints(game, "us", 8, 2000), "them", 4, 2100);
  save(theirs, "d_head", 1);
  assert.equal(server.live?.version, 2);
  server.refuse = 0;
  const puts = server.puts;
  await d.engine.retry();
  await d.settle(); await d.settle();
  assert.equal(server.puts, puts, "nothing sent");
  assert.equal(server.live?.state.score.us, 8, "the game being played is untouched");
  assert.equal(d.seen.refused, null, "the question replaces the refusal bar");
  assert.equal(d.seen.choice?.late, true);
  assert.equal(d.seen.choice?.mine.score.us, 5);
  assert.equal(d.seen.choice?.theirs.score.us, 8);
  // Still nothing goes by itself while the question is up (a look, a flush).
  await d.engine.tick();
  await d.engine.flush();
  assert.equal(server.puts, puts);
  if (answer === "theirs") {
    d.engine.useTheirs();
    assert.equal(d.page.state?.score.us, 8);
    assert.equal(d.page.state?.score.them, 4);
    assert.equal(storage.has(pendingKey(7)), false);
    assert.equal(storage.has(refusedKey(7)), false);
    assert.equal(d.engine.pending, null);
    assert.equal(JSON.parse(storage.get(keptKey(7))!).state.score.us, 5, "the member's game is put aside on the device");
    assert.equal(server.puts, puts);
    // And it follows from there.
    save(addPoints(theirs, "them", 2, 3000), "d_head", 2);
    await d.engine.tick();
    assert.equal(d.page.state?.score.them, 6);
  } else {
    d.engine.keepMine();
    await d.settle(); await d.settle();
    assert.equal(server.puts, puts + 1);
    assert.equal(server.live?.state.score.us, 5, "kept on purpose: sent");
    assert.equal(storage.has(refusedKey(7)), false);
    assert.equal(storage.has(pendingKey(7)), false);
  }
}

// Reload while lowered: the play is still waiting on the device, so the refusal is said again, nothing is
// sent, and the other devices' game doesn't replace it by itself.
for (const headPlaysOn of [true, false]) {
  Object.assign(server, { live: null, puts: 0, refuse: 0 });
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  server.refuse = 403;
  const mine = addPoints(game, "us", 3, 1000);
  d.page.state = mine;
  d.engine.push(mine, "+3 us");
  await d.settle(); await d.settle();
  if (headPlaysOn) save(addPoints(game, "them", 4, 2000), "d_head", 1);

  const again = display(storage, mine, false); // the page reloaded; still read-only
  assert.equal(again.seen.refused, null);
  await again.runTimers();
  assert.deepEqual(again.seen.refused, { why: "no-access", change: "+3 us" }, "said again after the reload");
  const puts = server.puts;
  await again.engine.tick();
  await again.engine.tick();
  assert.equal(again.page.state?.score.us, 3, "the play is still on the screen");
  assert.equal(server.puts, puts);
  assert.equal(storage.get(pendingKey(7)), "1");
  // Given the role back.
  server.refuse = 0;
  again.page.canWrite = true;
  await again.engine.retry();
  await again.settle(); await again.settle();
  if (headPlaysOn) {
    assert.equal(server.puts, puts, "the game moved on: asked, not sent");
    assert.equal(again.seen.choice?.late, true);
    assert.equal(server.live?.state.score.them, 4);
    // The engine's routine looks go on with the question up; none of them sends the waiting change.
    for (let i = 0; i < 3; i++) await again.engine.tick();
    await again.settle(); await again.settle();
    assert.equal(server.puts, puts, "still not sent while the question is unanswered");
    assert.equal(server.live?.state.score.them, 4);
    assert.equal(again.seen.choice?.late, true);
  } else {
    assert.equal(server.puts, puts + 1, "nothing happened meanwhile: sent");
    assert.equal(server.live?.state.score.us, 3);
    assert.equal(again.seen.choice, null);
    assert.equal(storage.has(refusedKey(7)), false);
  }
}

// Reload with the role already given back: the engine is asked to send before the page has its game on the
// screen. It waits for the page instead of letting the change go unasked.
{
  Object.assign(server, { live: null, puts: 0, refuse: 0 });
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  server.refuse = 403;
  const mine = addPoints(game, "us", 3, 1000);
  d.page.state = mine;
  d.engine.push(mine, "+3 us");
  await d.settle(); await d.settle();
  save(addPoints(game, "them", 4, 2000), "d_head", 1);
  server.refuse = 0;
  const again = display(storage, null, true); // the page's game isn't loaded yet
  const puts = server.puts;
  await again.engine.retry();
  await again.engine.tick();
  await again.settle();
  assert.equal(server.puts, puts, "nothing sent while the page has no game to show");
  assert.equal(again.seen.choice, null);
  again.page.state = mine; // now it has
  await again.runTimers();
  await again.settle();
  assert.equal(again.seen.choice?.late, true, "asked once the page is ready");
  assert.equal(server.puts, puts);
  assert.equal(server.live?.state.score.them, 4);
}

// The sign-in ended: said so, not "offline"; it keeps trying, and signing in again sends the play.
{
  Object.assign(server, { live: null, puts: 0, refuse: 401 });
  const storage = new Map<string, string>();
  const d = display(storage);
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  assert.deepEqual(d.seen.refused, { why: "signed-out", change: "started" });
  assert.equal(d.seen.online, true);
  assert.equal(d.timers.length, 1, "one retry is set");
  assert.equal(storage.get(pendingKey(7)), "1");
  await d.runTimers();
  assert.equal(server.puts, 2);
  assert.equal(d.seen.refused?.why, "signed-out");
  server.refuse = 0;
  await d.runTimers();
  assert.equal(server.live?.state.phase, "live");
  assert.equal(d.seen.refused, null);
  assert.equal(storage.has(pendingKey(7)), false);
}

// A server error or no connection is still "offline", as before.
{
  Object.assign(server, { live: null, puts: 0, refuse: 500 });
  const d = display(new Map());
  d.engine.push(game, "started");
  await d.settle(); await d.settle();
  assert.equal(d.seen.online, false);
  assert.equal(d.seen.refused, null);
  assert.equal(d.timers.length, 1);
  server.refuse = 0;
}

console.log("court-save-refused: ok");
