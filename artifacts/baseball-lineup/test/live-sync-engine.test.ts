// The court display's sharing with other devices (lib/live-sync-engine.ts):
// a deleted game, a restore, and a reload in between.
import assert from "node:assert/strict";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, GONE_RETRY_MS, pendingKey, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const game = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0);

/** The server's live route for one game, which can be deleted and restored. */
const server = { live: null as RemoteLive | null, deleted: false, puts: 0 };
const save = (state: LiveState, by: string, baseVersion: number | null) => {
  const replaced = server.live && baseVersion !== server.live.version ? server.live : null;
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? by, updatedBy: by, updatedByName: null, lastChange: "x", updatedAt: "" };
  return { live: server.live, replaced };
};
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (server.deleted) {
    if (init.method === "PUT") server.puts++;
    return new Response(null, { status: 404 });
  }
  if (init.method === "PUT") {
    server.puts++;
    const b = JSON.parse(String(init.body));
    return Response.json(save(b.state, b.deviceId, b.baseVersion));
  }
  const since = new URL(url, "http://x").searchParams.get("since");
  if (server.live && since !== null && Number(since) === server.live.version) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

/** One court display: its own storage (survives a reload), timers run by hand. */
function display(storage: Map<string, string>, local: () => LiveState | null = () => null) {
  const timers: { fn: () => void; ms: number }[] = [];
  const seen = { gone: false, applied: null as LiveState | null };
  const engine = createLiveSync({
    gameId: 7, me: "d_ipad", base: "", name: () => "Sam", canWrite: () => true,
    applyRemote: (s) => (seen.applied = s), localState: local,
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict() {}, ready() {}, gone: (g) => (seen.gone = g) },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: (fn, ms) => void timers.push({ fn, ms }),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { engine, seen, timers, settle, async runTimers() { const due = timers.splice(0); due.forEach((t) => t.fn()); await settle(); await settle(); } };
}

// Deleted while open: a tap is kept here and the display says the game is gone.
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  save(game, "d_ipad", null);
  const storage = new Map<string, string>();
  const d = display(storage);
  await d.engine.tick();
  assert.equal(d.engine.version, 1);
  server.deleted = true;
  const scored = addPoints(game, "us", 3, 1000);
  d.engine.push(scored, "+3 us");
  await d.settle(); await d.settle();
  assert.equal(d.seen.gone, true);
  assert.equal(server.puts, 1);
  assert.deepEqual(d.timers.map((t) => t.ms), [GONE_RETRY_MS], "one slow retry is set (not lost inside the save)");
  assert.equal(storage.get(pendingKey(7)), "1", "the change is marked as waiting");
  // It keeps looking even with a change waiting, and stays gone while deleted.
  await d.engine.tick();
  assert.equal(d.seen.gone, true);
  // The slow retry runs: still deleted, so it sets another.
  await d.runTimers();
  assert.equal(server.puts, 2);
  assert.deepEqual(d.timers.map((t) => t.ms), [GONE_RETRY_MS]);
  // Restored: the next look notices, and the +3 goes up straight away.
  server.deleted = false;
  await d.engine.tick();
  await d.settle(); await d.settle();
  assert.equal(d.seen.gone, false);
  assert.equal(server.live!.state.score?.us, 3, "the +3 reached the server");
  assert.equal(d.engine.pending, null);
  assert.equal(storage.get(pendingKey(7)), undefined);
}

// Deleted, then the display is reloaded before the restore: the change kept on the device is sent once it's back.
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  save(game, "d_ipad", null);
  const storage = new Map<string, string>();
  const scored = addPoints(game, "us", 3, 1000);
  const first = display(storage);
  await first.engine.tick();
  server.deleted = true;
  first.engine.push(scored, "+3 us");
  await first.settle(); await first.settle();
  // Reload: a new engine, the same storage, and the game kept on the device.
  const again = display(storage, () => scored);
  await again.engine.tick();
  assert.equal(again.seen.gone, true);
  assert.equal(server.live!.state.score?.us ?? 0, 0);
  server.deleted = false;
  await again.engine.tick();
  await again.settle(); await again.settle();
  assert.equal(again.seen.applied, null, "the server's older copy doesn't replace the one here");
  assert.equal(server.live!.state.score?.us, 3, "and the one here is sent");
  assert.equal(storage.get(pendingKey(7)), undefined);
}

// Nothing waiting: a reload just follows the server, and sends nothing.
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  save(game, "d_phone", null);
  const d = display(new Map(), () => game);
  await d.engine.tick();
  assert.equal(server.puts, 0);
  assert.equal(d.seen.applied?.phase, "live");
}

// This device saved the game last and has since lost its copy (browser data cleared, or another coach signed
// in on it): the first look takes the game back from the server, and sends nothing.
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  const played = addPoints(game, "us", 2, 1000);
  save(played, "d_ipad", null);
  const d = display(new Map(), () => null);
  await d.engine.tick();
  assert.equal(d.seen.applied?.score?.us, 2, "the game it saved comes back");
  assert.equal(server.puts, 0);
  assert.equal(d.engine.version, 1);
}
// This device saved the game last and still has its copy: nothing is taken (its own copy is the game).
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  const played = addPoints(game, "us", 2, 1000);
  save(played, "d_ipad", null);
  const d = display(new Map(), () => played);
  await d.engine.tick();
  assert.equal(d.seen.applied, null);
  assert.equal(server.puts, 0);
}
// Only on the first look: while the page is open, its own saves coming back are never applied over the screen.
{
  Object.assign(server, { live: null, deleted: false, puts: 0 });
  let local: LiveState | null = null;
  const d = display(new Map(), () => local);
  await d.engine.tick(); // first look: no game on the server yet
  save(game, "d_ipad", null); // (as if saved from this device in another tab)
  await d.engine.tick();
  assert.equal(d.seen.applied, null, "not the first look, so its own save isn't applied");
  local = game;
}

console.log("live-sync-engine: ok");
