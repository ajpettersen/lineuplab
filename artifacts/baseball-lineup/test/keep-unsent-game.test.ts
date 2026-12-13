// A game that exists only on this device isn't replaced by the server's without asking
// (lib/live-sync-engine.ts, lib/basketball-unsent.ts).
import assert from "node:assert/strict";
import { addPoints, nudgeClock, startClock, startState, stopClock, type LiveState } from "../src/lib/basketball-live.ts";
import { createLiveSync, keptKey, pendingKey, seenKey, type LiveChoice, type RemoteLive } from "../src/lib/live-sync-engine.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const fresh = startState({ players, settings, order: players.map((p) => p.id) });
const T = 1_000_000;
const started = stopClock(startClock(fresh, T), T);
const played = addPoints(stopClock(nudgeClock(started, T, -900), T), "us", 20, T);
const finished: LiveState = { ...played, phase: "final", runningSince: null };

const server = { live: null as RemoteLive | null, puts: 0 };
const save = (state: LiveState, by: string, baseVersion: number | null) => {
  const replaced = server.live && baseVersion !== server.live.version ? server.live : null;
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? by, updatedBy: by, updatedByName: null, lastChange: "x", updatedAt: new Date(0).toISOString() };
  return { live: server.live, replaced };
};
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  if (init.method === "DELETE") {
    server.live = null;
    return new Response(null, { status: 204 });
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

/** One court display. `local` is the game the page holds (the page writes what the engine applies). */
function display(storage: Map<string, string>, start: LiveState | null, canWrite = true, me = "d_ipad") {
  const page = { state: start, choice: undefined as LiveChoice | null | undefined, asked: 0, canWrite };
  const engine = createLiveSync({
    gameId: 7, me, base: "", name: () => "Sam", canWrite: () => page.canWrite,
    applyRemote: (s) => (page.state = s), localState: () => page.state,
    on: { clockDevice() {}, clockName() {}, activity() {}, online() {}, conflict() {}, ready() {}, gone() {}, choice: (c) => { page.choice = c; if (c) page.asked++; } },
    fetch: fakeFetch, now: () => T,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    later: () => undefined,
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, page, settle };
}
const reset = () => Object.assign(server, { live: null, puts: 0 });

// The case that lost a real game: a finished game only on this device; another device has pressed Start.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, finished);
  await d.engine.tick();
  assert.equal(d.page.state, finished, "this device's game is still the one on screen");
  assert.equal(d.page.choice?.mine, finished);
  assert.equal(d.page.choice?.theirs.phase, "live");
  assert.equal(server.puts, 0, "nothing is sent until the coach chooses");
  assert.equal(storage.get(keptKey(7)), undefined);
  // The other device goes on changing its game: still not taken, and the question shows their latest.
  save(addPoints(started, "them", 3, T), "d_phone", 1);
  await d.engine.tick();
  assert.equal(d.page.state, finished);
  assert.equal(d.page.choice?.theirs.score?.them, 3);
  // Keep this one: the other devices get it, theirs is put aside here.
  d.engine.keepMine();
  await d.settle();
  assert.equal(d.page.choice, null);
  assert.equal(server.live!.state.phase, "final");
  assert.equal(server.live!.state.score?.us, 20);
  assert.equal(JSON.parse(storage.get(keptKey(7))!).which, "server");
  assert.equal(JSON.parse(storage.get(keptKey(7))!).state.score.them, 3);
  assert.equal(storage.get(seenKey(7)), "1");
  assert.equal(storage.get(pendingKey(7)), undefined);
}
// The same, and the coach takes the other devices' game: this device's is put aside, nothing is sent.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, finished);
  await d.engine.tick();
  d.engine.useTheirs();
  await d.settle();
  assert.equal(d.page.state?.phase, "live");
  assert.equal(d.page.choice, null);
  assert.equal(server.puts, 0);
  const kept = JSON.parse(storage.get(keptKey(7))!);
  assert.equal(kept.which, "device");
  assert.equal(kept.state.phase, "final");
  assert.equal(kept.state.score.us, 20);
  // From here on it is an ordinary follower: the next change elsewhere is taken without a question.
  save(addPoints(started, "them", 2, T), "d_phone", 1);
  await d.engine.tick();
  assert.equal(d.page.state?.score?.them, 2);
  assert.equal(d.page.asked, 1);
}
// After a reload with the question unanswered, it is asked again and the game is still there.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  await display(storage, finished).engine.tick();
  const again = display(storage, finished);
  await again.engine.tick();
  assert.equal(again.page.state, finished);
  assert.equal(again.page.asked, 1);
}
// A change sent while the question is open (a tap, a drag, taking the clock) does not answer it: nothing is
// sent and the question stays. Only its two buttons answer it. (Before, any change counted as keeping it.)
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, finished);
  await d.engine.tick();
  const asked = d.page.choice;
  assert.ok(asked);
  const before = server.live!.version;
  const more = addPoints(finished, "us", 1, T);
  d.engine.push(more, "+1 us");
  d.engine.push(finished, "took over the clock", { takeClock: true });
  await d.settle();
  await d.engine.flush();
  await d.settle();
  assert.equal(server.live!.version, before, "nothing sent");
  assert.equal(server.live!.state.score?.us ?? 0, 0);
  assert.equal(d.engine.pending, null, "nothing left waiting to go later either");
  assert.equal(storage.has(pendingKey(7)), false);
  assert.ok(d.page.choice, "still asked");
  assert.equal(d.engine.asking, true);
  // Nor Reset game (Auditor 3: it deleted the other device's game, which wasn't told): refused, no DELETE.
  assert.equal(await d.engine.clear(), false, "Reset refused while asked");
  assert.ok(server.live, "the other device's game is still there");
  assert.equal(server.live!.state.score?.us ?? 0, 0);
  assert.ok(d.page.choice, "still asked");
  // The buttons still work afterwards.
  d.engine.keepMine();
  await d.settle(); await d.settle();
  assert.equal(server.live!.state.score?.us, 20);
  assert.equal(JSON.parse(storage.get(keptKey(7))!).which, "server");
}
// A coach who can't save: asked the same; "keep" sends nothing and isn't asked again at every change elsewhere.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, finished, false);
  await d.engine.tick();
  assert.equal(d.page.asked, 1);
  d.engine.keepMine();
  await d.settle();
  assert.equal(server.puts, 0);
  assert.equal(d.page.state, finished);
  save(addPoints(started, "them", 2, T), "d_phone", 1);
  await d.engine.tick();
  assert.equal(d.page.state, finished);
  assert.equal(d.page.asked, 1);
  // The head coach gives them access: asked again, with the other devices' latest, and now "keep" sends it.
  d.page.canWrite = true;
  await d.engine.tick();
  assert.equal(d.page.asked, 2);
  assert.equal(d.page.choice?.theirs.score?.them, 2);
  assert.equal(d.page.state, finished);
  d.engine.keepMine();
  await d.settle();
  assert.equal(server.live!.state.phase, "final");
  assert.equal(JSON.parse(storage.get(keptKey(7))!).state.score.them, 2);
}

// The ordinary two-device game. A follower never gets a question.
{
  reset();
  // The clock device starts the game.
  const clock = display(new Map(), null, true, "d_ipad");
  await clock.engine.tick();
  clock.page.state = started;
  clock.engine.push(started, "started", { takeClock: true });
  await clock.settle();
  // A second device opens with nothing: takes it.
  const fStore = new Map<string, string>();
  const follower = display(fStore, null, true, "d_phone");
  await follower.engine.tick();
  assert.equal(follower.page.state?.phase, "live");
  assert.equal(fStore.get(seenKey(7)), "1");
  // The clock device plays on; the follower follows every change.
  let s = started;
  for (let i = 1; i <= 5; i++) {
    s = addPoints(stopClock(nudgeClock(s, T, -60), T), "us", 2, T);
    clock.page.state = s;
    clock.engine.push(s, "+2 us");
    await clock.settle();
    await follower.engine.tick();
    assert.equal(follower.page.state?.score?.us, i * 2);
  }
  // The follower scores; the clock device takes that too.
  const theirs = addPoints(follower.page.state!, "them", 3, T);
  follower.page.state = theirs;
  follower.engine.push(theirs, "+3 them");
  await follower.settle();
  await clock.engine.tick();
  assert.equal(clock.page.state?.score?.them, 3);
  // The follower reloads holding its (now older) copy while the game moves on: taken, no question.
  const older = follower.page.state!;
  s = addPoints(clock.page.state!, "us", 2, T);
  clock.page.state = s;
  clock.engine.push(s, "+2 us");
  await clock.settle();
  const reloaded = display(fStore, older, true, "d_phone");
  await reloaded.engine.tick();
  assert.equal(reloaded.page.state?.score?.us, 12);
  // Another device resets the game: a follower's copy has MORE play than the fresh game, and is still replaced
  // without a question, because it is known to be a copy of the server's.
  save(fresh, "reset_x", server.live!.version);
  await reloaded.engine.tick();
  assert.equal(reloaded.page.state?.phase, "pregame");
  assert.equal(follower.page.asked + reloaded.page.asked + clock.page.asked, 0);
}
// A device from before this change (no note) holding an older copy of the server's game: taken, no question.
{
  reset();
  save(played, "d_ipad", null);
  const d = display(new Map(), started, true, "d_phone");
  await d.engine.tick();
  assert.equal(d.page.state?.score?.us, 20);
  assert.equal(d.page.asked, 0);
}
// The clock device from before this change reloads (the server's game is its own save), then the other device
// changes something: taken, no question.
{
  reset();
  save(played, "d_ipad", null);
  const storage = new Map<string, string>();
  const d = display(storage, played, true, "d_ipad");
  await d.engine.tick();
  assert.equal(storage.get(seenKey(7)), "1");
  save(addPoints(played, "them", 2, T), "d_phone", 1);
  await d.engine.tick();
  assert.equal(d.page.state?.score?.them, 2);
  assert.equal(d.page.asked, 0);
}
// Offline, then back (a save is waiting here): as before, this device's game wins on the first look and is sent.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>([[pendingKey(7), "1"], [seenKey(7), "1"]]);
  const d = display(storage, played);
  await d.engine.tick();
  await d.settle();
  assert.equal(d.page.asked, 0);
  assert.equal(server.live!.state.score?.us, 20);
  assert.equal(storage.get(pendingKey(7)), undefined);
}
// A coach who can't save changes something here anyway (an older page): the copy stops counting as the server's.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, null, false);
  await d.engine.tick();
  assert.equal(storage.get(seenKey(7)), "1");
  d.page.state = finished;
  d.engine.push(finished, "ran the game here");
  assert.equal(storage.get(seenKey(7)), undefined);
  save(addPoints(started, "them", 2, T), "d_phone", 1);
  await d.engine.tick();
  assert.equal(d.page.state, finished);
  assert.equal(d.page.asked, 1);
}
// Reset on this device clears the note with the game.
{
  reset();
  save(started, "d_phone", null);
  const storage = new Map<string, string>();
  const d = display(storage, null);
  await d.engine.tick();
  await d.engine.clear();
  assert.equal(storage.get(seenKey(7)), undefined);
}
console.log("keep-unsent-game: ok");
