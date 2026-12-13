// A copy of a game that was since reset and restarted on another device is dropped, never offered as
// "this device has a game the other devices don't" (so nothing on it can go over the new game).
// Needs the run id (follow a Reset made on another device); until that is in, this only checks the part
// that holds without it: a tap can't answer the question.
import assert from "node:assert/strict";
import { addPoints, nudgeClock, startClock, startState, stopClock, type LiveState } from "../src/lib/basketball-live.ts";
import * as engineModule from "../src/lib/live-sync-engine.ts";
import { createLiveSync, type LiveChoice, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const runKey = (engineModule as unknown as { runKey?: (id: number) => string }).runKey;
const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const T = 1_000_000;
const us = (s: LiveState | null | undefined) => s?.score?.us ?? 0;
const started = stopClock(startClock(startState({ players, settings, order: players.map((p) => p.id) }), T), T);
const old: LiveState = addPoints(stopClock(nudgeClock(started, T, -900), T), "us", 20, T);

type Live = RemoteLive & { run?: string };
const server = { live: null as Live | null, runs: 0, puts: 0 };
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (init.method === "DELETE") { server.live = null; return new Response(null, { status: 204 }); }
  if (init.method === "PUT") {
    server.puts++;
    const b = JSON.parse(String(init.body));
    if (b.run && (!server.live || server.live.run !== b.run)) return Response.json({ reset: true }, { status: 409 });
    const replaced = server.live && b.baseVersion !== server.live.version ? server.live : null;
    server.live = { version: (server.live?.version ?? 0) + 1, run: server.live?.run ?? `run-${++server.runs}`, state: b.state, clockDevice: server.live?.clockDevice ?? b.deviceId, updatedBy: b.deviceId, updatedByName: b.name, lastChange: b.change, updatedAt: new Date(0).toISOString() };
    return Response.json({ live: server.live, replaced });
  }
  const q = new URL(url, "http://x").searchParams;
  if (server.live && q.get("since") !== null && Number(q.get("since")) === server.live.version && (!q.get("run") || q.get("run") === server.live.run)) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

function display(me: string, storage: Map<string, string>, start: LiveState | null) {
  const page = { state: start, choice: null as LiveChoice | null, asked: 0, resets: 0 };
  const engine = createLiveSync({
    gameId: 7, me, base: "", name: () => "Sam", canWrite: () => true,
    applyRemote: (s) => (page.state = s), localState: () => page.state,
    // The page drops its copy when told the game was reset.
    ...({ reset: () => { page.resets++; page.state = null; } } as object),
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict() {}, ready() {}, gone() {}, choice: (c) => { page.choice = c; if (c) page.asked++; } },
    fetch: fakeFetch, now: () => T, storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: () => undefined,
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, page, settle, async tap(next: LiveState, change: string) { page.state = next; engine.push(next, change); await settle(); } };
}

// While the question is up, the engine says so: the court display refuses changes until it is answered.
{
  server.live = null;
  const ipad = display("d_ipad", new Map(), null);
  await ipad.tap(started, "started the game");
  const phone = display("d_phon", new Map(), old); // a copy nobody received, with no "seen" note
  await phone.engine.tick();
  assert.equal(phone.page.asked, 1);
  assert.equal(phone.engine.asking, true);
  assert.equal(us(server.live?.state), 0, "nothing sent while it is unanswered");
  phone.engine.useTheirs();
  assert.equal(phone.engine.asking, false);
  assert.equal(us(phone.page.state), 0);
}

if (!runKey) {
  console.log("reset-copy-not-asked: ok (run id not in this build: reset part skipped)");
} else {
  // The phone followed the game (so it knows its run), then was closed. The iPad reset it and started again.
  server.live = null;
  server.runs = 0;
  const ipad = display("d_ipad", new Map(), null);
  await ipad.tap(started, "started the game");
  await ipad.tap(old, "+20 us");
  const phoneStore = new Map<string, string>();
  const phone = display("d_phon", phoneStore, null);
  await phone.engine.tick();
  assert.equal(us(phone.page.state), 20);
  assert.equal(phoneStore.get(runKey(7)), "run-1");

  // Reset, as the court display does it (it forgets the run, then clears the shared copy).
  (ipad.engine as unknown as { forgetRun: () => void }).forgetRun();
  await ipad.engine.clear();
  await ipad.tap(started, "started the game");
  assert.equal(server.live?.run, "run-2");

  // The phone opens again holding the old game (which "holds more" than the new 0-0 one). Even with its
  // "seen" note gone, it is not asked: the game its copy came from no longer exists.
  phoneStore.delete(engineModule.seenKey(7));
  const again = display("d_phon", phoneStore, phone.page.state);
  await again.engine.tick();
  await again.settle();
  assert.equal(again.page.asked, 0, "never asked");
  assert.equal(again.engine.asking, false);
  assert.equal(again.page.resets, 1, "told it was reset");
  assert.equal(us(again.page.state), 0, "shows the new game");
  const puts = server.puts;
  await again.tap(addPoints(again.page.state!, "us", 1, T), "+1 us");
  assert.equal(server.puts, puts + 1);
  assert.equal(us(server.live?.state), 1, "a +1 now lands on the new game, not the old one over it");
  assert.equal(server.live?.run, "run-2");
  console.log("reset-copy-not-asked: ok");
}
