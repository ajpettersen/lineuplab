// Reset from the game page, with court displays open on other devices.
import assert from "node:assert/strict";
import { addPoints, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { hasPlay, inUse, playOnThisDevice, resetGame, type SharedLive } from "../src/lib/basketball-reset.ts";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; } },
});

const players = Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 5, groupLayout: "guards-front" as const };
const fresh = startState({ players, settings, order: players.map((p) => p.id) });
const played = addPoints(startClock(fresh, 0), "us", 2, 1000);

/** The server's live and stats routes, and what fails. */
const server = { live: null as SharedLive | null, stats: false, fail: (_: string) => false, calls: [] as string[] };
const save = (state: LiveState, deviceId: string, name: string | null = null) => {
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? deviceId, updatedBy: deviceId, updatedByName: name, updatedAt: "" };
};
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const call = `${init.method ?? "GET"} ${url.split("/").at(-1)}`;
  server.calls.push(call);
  if (server.fail(call)) throw new Error("offline");
  if (call === "PUT live") {
    const b = JSON.parse(String(init.body));
    save(b.state, b.deviceId, b.name);
  }
  if (call === "DELETE stats") server.stats = false;
  if (init.method === "DELETE") return new Response(null, { status: 204 });
  return Response.json(call.endsWith("live") ? { live: server.live } : { tracked: server.stats });
}) as typeof fetch;

/** A court display elsewhere, as lib/use-live-sync.ts: takes newer versions that aren't its own, and saves when tapped. */
function display(id: string) {
  const d = {
    state: server.live!.state, version: server.live!.version,
    look() {
      if (server.live && server.live.version > d.version) {
        d.version = server.live.version;
        if (server.live.updatedBy !== id) d.state = server.live.state;
      }
    },
    tap() { d.state = addPoints(d.state, "us", 2, 2000); save(d.state, id); d.version = server.live!.version; },
    saveStats() { if (d.state.phase !== "pregame") server.stats = true; },
  };
  return d;
}
const begin = () => {
  Object.assign(server, { live: null, stats: true, fail: () => false, calls: [] });
  store.clear();
  save(played, "d_ipad", "Sam");
  store.set("lineuplab:basketball-live:7", JSON.stringify(played));
  store.set("lineuplab:basketball-live-pending:7", "1");
  store.set("lineuplab:basketball-stats-pending:7", JSON.stringify({ payload: {}, at: Date.now() }));
  store.set("lineuplab:basketball-live:8", JSON.stringify(played));
};
const reset = (wait: () => void = () => {}) => resetGame({ gameId: 7, fresh, name: "AJ", wait: async () => wait() });
const untouched = () => assert.deepEqual([...store.keys()], ["lineuplab:basketball-live:8"], "only this game goes from this device");

assert.deepEqual([hasPlay(null), hasPlay(fresh), hasPlay(played), hasPlay(addPoints(fresh, "them", 1, 0)), hasPlay({ ...fresh, fouls: { "1": 0 } })], [false, false, true, true, false]);

// An open display, and one in another tab here, take the reset; their next tap starts from it.
begin();
assert.equal(playOnThisDevice(7), true);
assert.deepEqual([inUse(server.live, "d_ipad"), inUse(server.live, "d_phone"), inUse(null, "d_phone")], [{ running: true, other: null }, { running: true, other: "Sam" }, { running: false, other: null }]);
{
  const displays = [display("d_ipad"), display("d_phone")];
  assert.equal(await reset(() => displays.forEach((d) => { d.saveStats(); d.look(); })), "done");
  assert.deepEqual([server.stats, hasPlay(server.live!.state), playOnThisDevice(7)], [false, false, false]);
  untouched();
  displays.forEach((d) => { assert.equal(hasPlay(d.state), false); d.saveStats(); });
  assert.equal(server.stats, false);
  displays[0].tap();
  assert.deepEqual(server.live!.state.score, { us: 2, them: 0 });
}

// Minutes saved just as it was reset are cleared on another look.
begin();
{
  let looks = 0;
  const late = () => { if (looks++ === 1) server.stats = false; };
  server.fail = () => false;
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string, i?: RequestInit) => {
    const r = await real(u, i);
    if (i?.method === "DELETE" && looks === 1) server.stats = true; // arrives right after the first clear
    return r;
  }) as typeof fetch;
  assert.equal(await reset(late), "done");
  assert.equal(server.calls.filter((c) => c === "DELETE stats").length, 2);
  globalThis.fetch = real;
}

// A display that was offline saves the old game over it: said, not hidden.
begin();
{
  const ipad = display("d_ipad");
  assert.equal(await reset(() => ipad.tap()), "back");
}

// Failures: before anything changed, nothing is touched here either; after, it says what's left.
for (const call of ["GET live", "PUT live"]) {
  begin();
  server.fail = (c) => c === call;
  assert.equal(await reset(), "nothing");
  assert.deepEqual([server.stats, server.live!.state, playOnThisDevice(7), store.size], [true, played, true, 4]);
}
begin();
server.fail = (c) => c === "DELETE stats";
assert.equal(await reset(), "stats");
assert.deepEqual([server.stats, hasPlay(server.live!.state)], [true, false]);

// Only on this device (never shared): nothing is shared now either.
begin();
server.live = null;
assert.equal(await reset(), "done");
assert.ok(!server.calls.includes("PUT live"));
untouched();
console.log("basketball-reset: all checks passed");
