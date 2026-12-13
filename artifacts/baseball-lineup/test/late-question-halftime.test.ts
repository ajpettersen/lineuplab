// Auditor 4 on PR 131: the late question is up ("the game went on without the changes made here") on the
// device running the clock, nobody touches anything, and the half ends. The page records the end of the half
// with a push; before PR 135 the engine took any push while asked as "Keep mine", and the member's game
// (5-0) went over the head coach's (2-4) without a word. Now nothing the device does by itself answers it:
// the half ending, a look, a reload, coming back online.
import assert from "node:assert/strict";
import { addPoints, settle, startClock, startState, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, pendingKey, type LiveChoice, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const game = startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0);
const HALF_OVER = 21 * 60 * 1000;

const server = { live: null as RemoteLive | null, puts: 0, refuse: 0, down: false };
const save = (state: LiveState, by: string, baseVersion: number | null) => {
  const replaced = server.live && baseVersion !== server.live.version ? server.live : null;
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? by, updatedBy: by, updatedByName: null, lastChange: "x", updatedAt: "" };
  return { live: server.live, replaced };
};
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (server.down) throw new TypeError("offline");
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

function display(storage: Map<string, string>, start: LiveState | null) {
  const page = { state: start, choice: null as LiveChoice | null };
  const timers: { fn: () => void; ms: number }[] = [];
  const engine = createLiveSync({
    gameId: 7, me: "d_member", base: "", name: () => "Sam", canWrite: () => true, refused: () => {},
    applyRemote: (s) => (page.state = s), localState: () => page.state,
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict() {}, ready() {}, gone() {}, choice: (c) => (page.choice = c) },
    fetch: fakeFetch,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: (fn, ms) => void timers.push({ fn, ms }),
  });
  const settle_ = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, page, settle: settle_, async runTimers() { const due = timers.splice(0); due.forEach((t) => t.fn()); await settle_(); } };
}

const storage = new Map<string, string>();
const d = display(storage, null);
await d.engine.tick();
d.page.state = game;
d.engine.push(game, "started");
await d.settle();
// Lowered to read-only: the member's 5-0 is refused. The head coach plays on to 2-4.
server.refuse = 403;
const mine = addPoints(game, "us", 5, 1000);
d.page.state = mine;
d.engine.push(mine, "+5 us");
await d.settle();
save(addPoints(addPoints(game, "us", 2, 2000), "them", 4, 2100), "d_head", 1);
server.refuse = 0;
await d.engine.retry();
await d.settle();
assert.equal(d.page.choice?.late, true, "the late question is up");
const puts = server.puts;
const untouched = () => {
  assert.equal(server.puts, puts, "nothing sent");
  assert.equal(server.live?.state.score.us, 2);
  assert.equal(server.live?.state.score.them, 4);
  assert.ok(d.page.choice, "still asked");
};

// The half ends on the member's clock: the page records it (as its period-end effect does).
const halftime = settle(mine, HALF_OVER);
assert.notEqual(halftime.phase, mine.phase, "the clock ran out");
d.page.state = halftime;
d.engine.push(halftime, "end of the half");
await d.settle();
await d.runTimers();
untouched();

// A look, and the timers.
await d.engine.tick();
await d.engine.flush();
await d.runTimers();
untouched();

// Offline for a moment, then back (a look, a flush).
server.down = true;
await d.engine.tick();
await d.engine.flush();
server.down = false;
await d.engine.tick();
await d.engine.flush();
await d.runTimers();
untouched();

// A reload: asked again, still nothing sent; the half ending again is refused too.
const again = display(storage, halftime);
await again.engine.tick();
await again.engine.retry();
await again.settle();
assert.equal(again.page.choice?.late, true, "asked again after the reload");
again.engine.push(settle(halftime, HALF_OVER + 5000), "end of the half");
await again.settle();
await again.runTimers();
assert.equal(server.puts, puts, "nothing sent after the reload either");
assert.equal(server.live?.state.score.us, 2);

// Only the buttons answer it. Use theirs: the head coach's game, nothing waiting, nothing sent.
again.engine.useTheirs();
await again.settle();
assert.equal(again.page.state?.score.them, 4);
assert.equal(storage.has(pendingKey(7)), false);
assert.equal(server.puts, puts);
console.log("late-question-halftime: ok");
