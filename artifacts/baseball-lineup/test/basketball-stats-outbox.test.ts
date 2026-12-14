import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
let answer: (signal?: AbortSignal | null) => Promise<Response> | Response = () => { throw new TypeError("offline"); };
let sent: { url: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  const r = await answer(init.signal);
  sent.push({ url, body });
  return r;
};
const ok = () => new Response("{}", { status: 200 });

const { queueStats, sendAllPendingStats, sendPendingStats, hasPendingStats, clearPendingStats, pendingStatsKey, holdStats } = await import("../src/lib/basketball-stats-outbox.ts");
const { getOfflineQueueCount } = await import("../src/lib/offline-queue.ts");
const stats = (sec: number) => ({ starterIds: [1], playedSec: { "1": sec }, log: [] });

// A game played here that follows none of the server's (offline from Start): its totals wait while its own live
// save hasn't been accepted (Auditor 3: they went first, and the refused game's minutes kept the real game's out).
{
  const liveWaiting = "lineuplab:basketball-live-pending:31";
  store.set(liveWaiting, "1");
  answer = ok;
  sent = [];
  await queueStats(31, stats(2400));
  assert.equal(await sendAllPendingStats(), false);
  assert.equal(sent.length, 0, "not sent before the game's own save is accepted");
  assert.ok(hasPendingStats(31), "kept on the device");
  // Totals naming a run are sent (the server checks the run).
  store.set("lineuplab:basketball-live-run:32", "run-32");
  store.set("lineuplab:basketball-live-pending:32", "1");
  await queueStats(32, stats(60));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.run, "run-32");
  // The game's save was accepted (the flag clears): they go.
  store.delete(liveWaiting);
  assert.equal(await sendPendingStats(31), true);
  assert.equal(sent.length, 2);
  assert.ok(!hasPendingStats(31));
  for (const k of ["lineuplab:basketball-live-run:32", "lineuplab:basketball-live-pending:32"]) store.delete(k);
  // Held, then the coach picks "Use the other" (or the game turns out reset): the court display drops them
  // before the flag clears, so the given-up game's minutes never go. The next totals are the kept game's,
  // tagged with its run.
  store.set(liveWaiting, "1");
  await queueStats(31, stats(2400));
  clearPendingStats(31);
  store.delete(liveWaiting);
  store.set("lineuplab:basketball-live-run:31", "run-a");
  assert.equal(await sendAllPendingStats(), false, "nothing of the given-up game is sent");
  await queueStats(31, stats(45));
  assert.equal(sent.length, 3);
  assert.deepEqual([sent[2].body.playedSec["1"], sent[2].body.run], [45, "run-a"]);
  store.delete("lineuplab:basketball-live-run:31");
  // Held across a reload: everything is on the device (the flag and the totals), so a fresh start of the app
  // still holds them, and sends them once the game's save is accepted.
  store.set(liveWaiting, "1");
  await queueStats(31, stats(2400));
  const reloaded = await import(`../src/lib/basketball-stats-outbox.ts?reload=${Date.now()}`);
  assert.equal(await reloaded.sendAllPendingStats(), false, "still held after a reload");
  assert.equal(sent.length, 3);
  store.delete(liveWaiting);
  assert.equal(await reloaded.sendAllPendingStats(), true);
  assert.equal(sent[3].body.playedSec["1"], 2400);
  answer = () => { throw new TypeError("offline"); };
  sent = [];
}

// Offline: kept on the device, newest only.
await queueStats(7, stats(10));
await queueStats(7, stats(20));
assert.ok(hasPendingStats(7));
assert.equal(getOfflineQueueCount(), 1, "counted as waiting to sync");
await assert.rejects(sendPendingStats(7));
assert.equal(await sendAllPendingStats(), false);
assert.ok(hasPendingStats(7), "a failed try keeps it");

// Signed out or a server error: still kept.
for (const status of [401, 404, 500]) {
  answer = () => new Response("", { status });
  await sendAllPendingStats();
  assert.ok(hasPendingStats(7), `kept after ${status}`);
}

// Back online: the newest totals go, with their age, and the key clears.
sent = [];
const key = pendingStatsKey(7);
store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)!), at: Date.now() - 90_000 }));
answer = ok;
assert.equal(await sendAllPendingStats(), true);
assert.equal(sent.length, 1);
assert.equal(sent[0].url, "/api/basketball-games/7/stats");
assert.equal(sent[0].body.playedSec["1"], 20);
assert.ok(Math.abs(sent[0].body.ageSec - 90) <= 1);
assert.ok(!hasPendingStats(7));
assert.equal(getOfflineQueueCount(), 0);

// Newer totals while a request is out: both go, in order, one at a time.
sent = [];
let release!: () => void;
answer = () => new Promise<Response>((r) => { release = () => { answer = ok; r(ok()); }; });
const first = queueStats(7, stats(30));
await queueStats(7, stats(40));
release();
await first;
assert.deepEqual(sent.map((s) => s.body.playedSec["1"]), [30, 40]);
assert.ok(!hasPendingStats(7));

// One game failing doesn't hold up another.
answer = () => { throw new TypeError("offline"); };
await queueStats(1, stats(1));
await queueStats(2, stats(2));
let n = 0;
answer = () => (++n === 1 ? new Response("", { status: 500 }) : ok());
await sendAllPendingStats();
assert.deepEqual([hasPendingStats(1), hasPendingStats(2)], [true, false]);

// A request that hangs on weak signal is given up on, so the next try can go.
{
  const realTimeout = globalThis.setTimeout;
  (globalThis as any).setTimeout = (f: () => void, ms: number) => realTimeout(f, ms / 1000);
  answer = (signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  const gaveUp = await Promise.race([queueStats(9, stats(50)).then(() => true), new Promise((r) => realTimeout(() => r(false), 1000))]);
  globalThis.setTimeout = realTimeout;
  assert.ok(gaveUp, "a hung request blocks the next try");
  assert.ok(hasPendingStats(9), "kept for the next try");
  answer = ok;
  assert.equal(await sendPendingStats(9), true);
  assert.ok(!hasPendingStats(9));
}

// Reset game forgets it; very old or unreadable ones are dropped unsent.
clearPendingStats(1);
assert.ok(!hasPendingStats(1));
sent = [];
answer = ok;
store.set(pendingStatsKey(3), JSON.stringify({ payload: stats(1), at: Date.now() - 15 * 24 * 3600_000 }));
store.set(pendingStatsKey(4), "{oops");
await sendAllPendingStats();
assert.equal(sent.length, 0);
assert.equal(store.size, 0);

// Totals carry which live game they were recorded in, when the device knows it; and totals from a game
// that was reset on another device since are refused, dropped, and not announced as "no access".
{
  const { runKey } = await import("../src/lib/live-sync-engine.ts");
  let refusedSaid = 0;
  (globalThis as any).window = { dispatchEvent: () => void refusedSaid++ };
  sent = [];
  answer = ok;
  await queueStats(21, stats(30));
  assert.equal("run" in sent[0].body, false, "no run known: none sent");
  store.set(runKey(21), "run-old");
  await queueStats(21, stats(40));
  assert.equal(sent[1].body.run, "run-old");
  answer = () => new Response(JSON.stringify({ reset: true }), { status: 409 });
  await queueStats(21, stats(50));
  assert.ok(!hasPendingStats(21), "dropped: the game they belong to is gone");
  assert.equal(refusedSaid, 0, "not announced as losing access");
  // Any other 409 is not that: kept for another try.
  answer = () => new Response("{}", { status: 409 });
  await queueStats(21, stats(60));
  assert.ok(hasPendingStats(21));
  clearPendingStats(21);
  delete (globalThis as any).window;
  store.delete(runKey(21));
}

// Held while the court display asks "which game?" (Auditor 4): nothing sends them, not the page's own
// tries and not the app-wide send on reconnect, until the hold is lifted.
{
  answer = ok;
  sent = [];
  holdStats(9, true);
  await queueStats(9, stats(30));
  assert.ok(hasPendingStats(9), "kept on the device");
  assert.equal(await sendPendingStats(9), false);
  await sendAllPendingStats();
  assert.equal(sent.filter((x) => x.url.endsWith("/9/stats")).length, 0, "nothing sent while held");
  holdStats(9, false);
  await sendAllPendingStats();
  assert.equal(sent.filter((x) => x.url.endsWith("/9/stats")).length, 1, "sent once the hold is lifted");
  // "Use theirs" / "Use the other": the totals are dropped with the game.
  holdStats(9, true);
  await queueStats(9, stats(40));
  clearPendingStats(9);
  holdStats(9, false);
  await sendAllPendingStats();
  assert.equal(sent.filter((x) => x.url.endsWith("/9/stats")).length, 1, "nothing more sent");
}
console.log("basketball-stats-outbox: ok");

// Refused (this coach no longer has access to the team): dropped, and the coach is told. Trying again can't work.
{
  const { SAVE_REFUSED_EVENT } = await import("../src/lib/save-refused.ts");
  let told = 0;
  (globalThis as any).window = { dispatchEvent: (e: Event) => { if (e.type === SAVE_REFUSED_EVENT) told += 1; return true; } };
  answer = () => { throw new TypeError("offline"); };
  await queueStats(9, stats(50));
  assert.ok(hasPendingStats(9));
  answer = () => new Response("", { status: 403 });
  sent = [];
  assert.equal(await sendAllPendingStats(), false);
  assert.ok(!hasPendingStats(9), "a refused save is dropped");
  assert.equal(sent.length, 1, "asked once, not retried");
  assert.equal(told, 1);
  delete (globalThis as any).window;
}

// Not for anyone but the coach they belong to: while the sign-in isn't confirmed (or someone else is signed in),
// nothing is sent and nothing is lost.
{
  const { setReplayGate } = await import("../src/lib/session-gate.ts");
  answer = () => { throw new TypeError("offline"); };
  await queueStats(11, stats(60));
  answer = ok;
  sent = [];
  setReplayGate(async () => false);
  assert.equal(await sendAllPendingStats(), false);
  assert.equal(await sendPendingStats(11), false);
  await queueStats(11, stats(70));
  assert.equal(sent.length, 0, "nothing goes out");
  assert.ok(hasPendingStats(11), "and it's still here");
  setReplayGate(async () => true);
  assert.equal(await sendAllPendingStats(), true);
  assert.deepEqual(sent.map((s) => s.body.playedSec["1"]), [70], "once, the newest totals, no doubles");
  assert.ok(!hasPendingStats(11));
  setReplayGate(null);
}
