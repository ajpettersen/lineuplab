// When a coach keeps their own device's game over the shared one, the other devices are told, and the game
// they were showing is put aside on them (lib/live-sync-engine.ts).
import assert from "node:assert/strict";
import { addPoints, nudgeClock, startClock, startState, stopClock, type LiveState } from "../src/lib/basketball-live.ts";
import { gameLabel, takenOverNote } from "../src/lib/basketball-unsent.ts";
import { KEPT_CHANGE, createLiveSync, keptKey, type LiveChoice, type LiveTakenOver, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const T = 1_000_000;
const started = stopClock(startClock(startState({ players, settings, order: players.map((p) => p.id) }), T), T);
const played = addPoints(addPoints(stopClock(nudgeClock(started, T, -900), T), "us", 5, T), "them", 3, T);
const finished: LiveState = { ...played, phase: "final", runningSince: null };

const server = { live: null as RemoteLive | null };
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (init.method === "PUT") {
    const b = JSON.parse(String(init.body));
    const replaced = server.live && b.baseVersion !== server.live.version ? server.live : null;
    server.live = { version: (server.live?.version ?? 0) + 1, state: b.state, clockDevice: server.live?.clockDevice ?? b.deviceId, updatedBy: b.deviceId, updatedByName: b.name, lastChange: b.change, updatedAt: new Date(0).toISOString() };
    return Response.json({ live: server.live, replaced });
  }
  const since = new URL(url, "http://x").searchParams.get("since");
  if (server.live && since !== null && Number(since) === server.live.version) return new Response(null, { status: 204 });
  return Response.json({ live: server.live });
}) as typeof fetch;

function display(me: string, name: string | null, start: LiveState | null) {
  const storage = new Map<string, string>();
  const page = { state: start, choice: null as LiveChoice | null, told: [] as LiveTakenOver[] };
  const engine = createLiveSync({
    gameId: 7, me, base: "", name: () => name, canWrite: () => true,
    takenOver: (t) => void page.told.push(t),
    applyRemote: (s) => (page.state = s), localState: () => page.state,
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict() {}, ready() {}, gone() {}, choice: (c) => (page.choice = c) },
    fetch: fakeFetch, now: () => T, storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: () => undefined,
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, page, storage, settle, async tap(next: LiveState, change: string) { page.state = next; engine.push(next, change); await settle(); } };
}

// The head coach's iPad runs a fresh game; the assistant's phone holds a finished one nobody received.
{
  server.live = null;
  const head = display("d_head", "Coach Pat", null);
  const other = display("d_othr", "Coach Lee", null);
  await head.tap(started, "started the game");
  await other.engine.tick();
  assert.equal(other.page.state?.phase, "live");
  const phone = display("d_phon", "Sam", finished);
  await phone.engine.tick();
  assert.ok(phone.page.choice, "the phone is asked which to keep");
  assert.equal(head.page.told.length, 0);

  phone.engine.keepMine();
  await phone.settle();
  assert.equal(server.live?.lastChange, KEPT_CHANGE);
  assert.equal(server.live?.state.phase, "final");
  assert.equal(phone.page.told.length, 0, "the device that kept its game is not told about itself");

  // Both other devices switch to it, and both are told whose device did it and what the game is.
  for (const d of [head, other]) {
    await d.engine.tick();
    assert.equal(d.page.state?.phase, "final");
    assert.equal(d.page.told.length, 1);
    assert.equal(d.page.told[0].name, "Sam");
    assert.equal(takenOverNote(d.page.told[0].name, gameLabel(d.page.told[0].state, T)), "Sam's device replaced this game with its own: FINAL 5–3.");
    // The game they were showing is put aside on the device, not destroyed.
    const kept = JSON.parse(d.storage.get(keptKey(7))!);
    assert.equal(kept.which, "device");
    assert.equal(kept.state.phase, "live");
    await d.engine.tick();
    assert.equal(d.page.told.length, 1, "told once");
  }
  // The next ordinary change is followed without a word.
  await phone.tap(addPoints(finished, "us", 1, T), "+1 us");
  await head.engine.tick();
  assert.equal(head.page.told.length, 1);
  assert.equal(head.page.state?.score?.us, 6);
}

// A coach with no name on record.
{
  server.live = null;
  const head = display("d_head", "Coach Pat", null);
  await head.tap(started, "started the game");
  const phone = display("d_phon", null, finished);
  await phone.engine.tick();
  phone.engine.keepMine();
  await phone.settle();
  await head.engine.tick();
  assert.equal(head.page.told[0].name, "Another coach");
}

// A device that had nothing of its own (opened later, before the start) just takes it: nothing to tell.
{
  server.live = null;
  const head = display("d_head", "Coach Pat", null);
  await head.tap(started, "started the game");
  const phone = display("d_phon", "Sam", finished);
  await phone.engine.tick();
  phone.engine.keepMine();
  await phone.settle();
  const late = display("d_late", "Coach Lee", null);
  await late.engine.tick();
  assert.equal(late.page.state?.phase, "final");
  assert.equal(late.page.told.length, 0);
  assert.equal(late.storage.has(keptKey(7)), false);
}

console.log("kept-game-told: ok");
