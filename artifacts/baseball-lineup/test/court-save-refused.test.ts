// The court display when the server refuses a save (lib/live-sync-engine.ts): the coach was lowered to
// read-only, or the sign-in ended, while the page was open. Neither is "offline".
import assert from "node:assert/strict";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, pendingKey, type LiveRefused, type RemoteLive } from "../src/lib/live-sync-engine.ts";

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
function display(storage: Map<string, string>) {
  const timers: { fn: () => void; ms: number }[] = [];
  const seen = { applied: null as LiveState | null, online: true, refused: null as LiveRefused | null, conflicts: 0 };
  const engine = createLiveSync({
    gameId: 7, me: "d_ipad", base: "", name: () => "Sam", canWrite: () => true,
    refused: (r) => (seen.refused = r),
    applyRemote: (s) => (seen.applied = s), localState: () => null,
    on: { clockDevice() {}, clockName() {}, activity() {}, online: (v) => (seen.online = v), conflict: () => void seen.conflicts++, ready() {}, gone() {} },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: (fn, ms) => void timers.push({ fn, ms }),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { engine, seen, timers, settle, async runTimers() { const due = timers.splice(0); due.forEach((t) => t.fn()); await settle(); await settle(); } };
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

// Refused, then given the role back with the page open: the play goes up.
{
  Object.assign(server, { live: null, puts: 0, refuse: 403 });
  const d = display(new Map());
  await d.engine.tick();
  const scored = addPoints(game, "us", 3, 1000);
  d.engine.push(scored, "+3 us");
  await d.settle(); await d.settle();
  assert.equal(d.seen.refused?.why, "no-access");
  // Meanwhile the other device scored; the play sent late replaces it, and the coach is offered Undo.
  save(addPoints(game, "them", 2, 1500), "d_phone", null);
  server.refuse = 0;
  d.engine.retry();
  await d.settle(); await d.settle();
  assert.equal(server.live?.state.score.us, 3);
  assert.equal(d.seen.refused, null);
  assert.equal(d.seen.conflicts, 1);
  d.engine.retry(); // nothing refused: does nothing
  await d.settle();
  assert.equal(server.puts, 2);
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
