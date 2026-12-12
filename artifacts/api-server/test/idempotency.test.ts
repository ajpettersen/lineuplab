// The save guard (Idempotency-Key) against a real, local database. One key
// means one write, even when the caller hangs up on a slow save and tries
// again. Makes its own users and rows and removes them. Needs DATABASE_URL on
// this machine, and NODE_ENV=production (the script sets it) so the players
// route's logger writes plain lines instead of starting its pretty-printer.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { db, idempotencyKeysTable, playersTable } from "@workspace/db";
import { idempotent } from "../src/middlewares/idempotency";
import playersRouter from "../src/routes/players";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("idempotency test only runs against a database on this machine");

const tag = `test_idem_${Date.now()}`;
const alice = `${tag}_alice`;
const bob = `${tag}_bob`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A stand-in route whose speed and outcome the test controls.
let writes = 0;
const app = express().use(express.json());
app.use((req, _res, next) => {
  // Stands in for requireAuth + resolveTeamContext: each coach on their own team.
  req.userId = req.header("x-test-user") ?? undefined;
  req.ownerUserId = req.userId;
  next();
});
app.post("/api/thing", idempotent("testThing"), async (req, res): Promise<void> => {
  const { waitMs = 0, outcome = "ok" } = req.body as { waitMs?: number; outcome?: string };
  if (outcome === "hang") return; // never answers: a handler that died
  await sleep(waitMs);
  if (outcome === "throw") throw new Error("boom");
  if (outcome === "bad") {
    res.status(400).json({ error: "no good" });
    return;
  }
  if (outcome === "fail") {
    res.status(500).json({ error: "server fault" });
    return;
  }
  writes += 1;
  res.status(201).json({ write: writes });
});
app.use("/api", playersRouter);
// Express 5 passes a rejected handler here; answer the way the real app's last resort does.
app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).type("text/plain").send("Internal Server Error");
});
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

const post = async (path: string, user: string, key: string | null, body: unknown, signal?: AbortSignal) => {
  const r = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": user, ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  const text = await r.text();
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: r.status, replayed: r.headers.get("idempotency-replayed") === "true", body: json };
};
/** Sends a request and hangs up after `afterMs`, like a page timing out. */
const postAndHangUp = async (user: string, key: string, body: unknown, afterMs: number) => {
  const ac = new AbortController();
  const sent = post("/thing", user, key, body, ac.signal).then(
    () => "answered",
    () => "hung up",
  );
  await sleep(afterMs);
  ac.abort();
  return sent;
};
const claim = async (user: string, key: string) =>
  (await db.select().from(idempotencyKeysTable).where(and(eq(idempotencyKeysTable.userId, user), eq(idempotencyKeysTable.key, key))))[0];
const key = (name: string) => `${tag}-${name}`;

try {
  // ── 1. The caller hangs up on a slow save, then retries the same key ────
  writes = 0;
  assert.equal(await postAndHangUp(alice, key("slow"), { waitMs: 700 }, 150), "hung up");
  await sleep(100);
  assert.equal((await claim(alice, key("slow")))?.responseStatus, 0, "the claim is kept while the save is still running");
  await sleep(900); // the first save lands
  assert.equal(writes, 1);
  const retry = await post("/thing", alice, key("slow"), { waitMs: 0 });
  assert.deepEqual([retry.status, retry.replayed, retry.body], [201, true, { write: 1 }], "the retry gets the first save's reply");
  assert.equal(writes, 1, "one write, not two");

  // Retrying at once, before the slow save has landed, waits for it rather than writing again.
  writes = 0;
  assert.equal(await postAndHangUp(alice, key("slow-now"), { waitMs: 900 }, 100), "hung up");
  const atOnce = await post("/thing", alice, key("slow-now"), { waitMs: 0 });
  assert.deepEqual([atOnce.status, atOnce.replayed, atOnce.body, writes], [201, true, { write: 1 }, 1]);

  // ── 2. A retry while the first is still in flight is told so ───────────
  writes = 0;
  const first = post("/thing", alice, key("inflight"), { waitMs: 3200 });
  await sleep(150);
  const during = await post("/thing", alice, key("inflight"), { waitMs: 0 });
  assert.deepEqual([during.status, during.body.code], [409, "idempotency_in_flight"]);
  assert.deepEqual([(await first).status, writes], [201, 1], "the first still finishes, once");
  const after = await post("/thing", alice, key("inflight"), { waitMs: 0 });
  assert.deepEqual([after.status, after.replayed, writes], [201, true, 1]);

  // ── 3. A handler that died frees the key only after the stale limit ────
  writes = 0;
  assert.equal(await postAndHangUp(alice, key("dead"), { outcome: "hang" }, 150), "hung up");
  const tooSoon = await post("/thing", alice, key("dead"), {});
  assert.deepEqual([tooSoon.status, tooSoon.body.code, writes], [409, "idempotency_in_flight", 0], "inside the limit the key is still held");
  await db
    .update(idempotencyKeysTable)
    .set({ createdAt: sql`now() - interval '61 seconds'` })
    .where(and(eq(idempotencyKeysTable.userId, alice), eq(idempotencyKeysTable.key, key("dead"))));
  const takeover = await post("/thing", alice, key("dead"), {});
  assert.deepEqual([takeover.status, takeover.replayed, writes], [201, false, 1], "past the limit a retry takes the key over");

  // ── 4. Error replies release the key, as before ─────────────────────────
  for (const outcome of ["bad", "fail", "throw"]) {
    writes = 0;
    const k = key(`err-${outcome}`);
    const failed = await post("/thing", alice, k, { outcome });
    assert.equal(failed.status, outcome === "bad" ? 400 : 500, outcome);
    await sleep(100);
    assert.equal(await claim(alice, k), undefined, `${outcome}: the key is released`);
    const again = await post("/thing", alice, k, {});
    assert.deepEqual([again.status, again.replayed, writes], [201, false, 1], `${outcome}: the retry runs for real`);
  }

  // ── 5. Keys belong to one user ──────────────────────────────────────────
  writes = 0;
  const hers = await post("/thing", alice, key("shared"), {});
  const his = await post("/thing", bob, key("shared"), {});
  assert.deepEqual([hers.replayed, his.replayed, writes], [false, false, 2], "the same key from another user is a different save");
  assert.notDeepEqual(his.body, hers.body, "and never returns the first user's reply");

  // No key: every request writes, as before.
  writes = 0;
  await post("/thing", alice, null, {});
  await post("/thing", alice, null, {});
  assert.equal(writes, 2);

  // ── 6. The real Add Player route ────────────────────────────────────────
  const avery = { firstName: "Avery", lastName: "Lee", number: 4, eligiblePositions: [], preferredPositions: [], canPitch: false };
  const one = await post("/players", alice, key("avery-1"), avery);
  assert.equal(one.status, 201, JSON.stringify(one.body));
  const oneAgain = await post("/players", alice, key("avery-1"), avery);
  assert.deepEqual([oneAgain.status, oneAgain.replayed, oneAgain.body.id], [201, true, one.body.id], "same press: the same player back");
  const two = await post("/players", alice, key("avery-2"), avery);
  assert.equal(two.status, 201);
  assert.notEqual(two.body.id, one.body.id, "a second press with the same name is a second player");
  const roster = await db.select({ id: playersTable.id }).from(playersTable).where(eq(playersTable.userId, alice));
  assert.equal(roster.length, 2, "two Averys added on purpose stay two");

  console.log("idempotency: ok");
} finally {
  await db.delete(playersTable).where(inArray(playersTable.userId, [alice, bob]));
  await db.delete(idempotencyKeysTable).where(like(idempotencyKeysTable.userId, `${tag}%`));
  server.close();
  server.closeAllConnections();
}
process.exit(0);
