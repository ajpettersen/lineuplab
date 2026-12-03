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

const { queueStats, sendAllPendingStats, sendPendingStats, hasPendingStats, clearPendingStats, pendingStatsKey } = await import("../src/lib/basketball-stats-outbox.ts");
const { getOfflineQueueCount } = await import("../src/lib/offline-queue.ts");
const stats = (sec: number) => ({ starterIds: [1], playedSec: { "1": sec }, log: [] });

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

console.log("basketball-stats-outbox: ok");
