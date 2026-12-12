// Saving a basketball game's lineup from two devices, against a real, local
// database through the real route. A save that says which saved lineup it was
// made on (baseUpdatedAt) is refused with 409 when that lineup has changed
// since; a save that doesn't say is stored as it always was. Makes its own
// coach, players and game and removes them. Needs DATABASE_URL on this machine.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db, basketballGameLineupsTable, gamesTable, playersTable } from "@workspace/db";
import rotationRouter from "../src/routes/basketball-rotation";

const host = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("lineup-save-409 test only runs against a database on this machine");

const coach = `test_l409_${Date.now()}`;
const app = express().use(express.json());
app.use((req, _res, next) => {
  // Stands in for requireAuth + resolveTeamContext: the coach on their own team.
  req.userId = coach;
  req.ownerUserId = coach;
  next();
});
app.use("/api", rotationRouter);
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).type("text/plain").send(`Internal Server Error: ${String(err)}`);
});
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

type Lineup = { absentIds: number[]; order: number[]; subSize: number; customShifts: number[][] | null; updatedAt: string };
const put = async (gameId: number, body: unknown) => {
  const r = await fetch(`${base}/basketball-games/${gameId}/lineup`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as { ok?: boolean; updatedAt?: string; error?: string; lineup?: Lineup | null } };
};
const get = async (gameId: number) => ((await (await fetch(`${base}/basketball-games/${gameId}/lineup`)).json()) as { lineup: Lineup | null }).lineup;

let gameIds: number[] = [];
try {
  const players = await db
    .insert(playersTable)
    .values(Array.from({ length: 7 }, (_, i) => ({ userId: coach, name: `Kid ${i + 1}`, firstName: `Kid${i + 1}` })))
    .returning({ id: playersTable.id });
  const ids = players.map((p) => p.id);
  const games = await db
    .insert(gamesTable)
    .values([1, 2, 3].map((n) => ({ userId: coach, opponent: `Test ${n}`, gameDate: new Date() })))
    .returning({ id: gamesTable.id });
  gameIds = games.map((g) => g.id);
  const [g1, g2, g3] = gameIds;
  const lineup = (order: number[], extra: Record<string, unknown> = {}) => ({ absentIds: [], order, subSize: 2, ...extra });
  const swapped = [ids[1], ids[0], ...ids.slice(2)];

  // ── No row yet ─────────────────────────────────────────────────────────────
  // The page read "no lineup" (null) and there is none: stored, and the answer carries the new stamp.
  const first = await put(g1, lineup(ids, { baseUpdatedAt: null }));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.ok, true);
  const stored = await get(g1);
  assert.deepEqual(stored?.order, ids);
  assert.equal(first.body.updatedAt, stored?.updatedAt, "the answer's stamp is the one a read gives");

  // ── Match ──────────────────────────────────────────────────────────────────
  const second = await put(g1, lineup(swapped, { baseUpdatedAt: first.body.updatedAt }));
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.notEqual(second.body.updatedAt, first.body.updatedAt);
  assert.ok(Date.parse(second.body.updatedAt!) > Date.parse(first.body.updatedAt!), "each save has a later stamp than the one it replaced");
  // A coach's own saves one after another, each on the stamp the last answer gave: never refused.
  let stamp = second.body.updatedAt;
  for (let i = 0; i < 5; i++) {
    const r = await put(g1, lineup(i % 2 ? swapped : ids, { baseUpdatedAt: stamp }));
    assert.equal(r.status, 200, `own save ${i + 3}: ${JSON.stringify(r.body)}`);
    stamp = r.body.updatedAt;
  }
  const mine = await get(g1);
  assert.equal(mine?.updatedAt, stamp);

  // ── Mismatch ───────────────────────────────────────────────────────────────
  // Another device still holds the first stamp: refused, nothing stored, and it is handed the lineup as it stands.
  const stale = await put(g1, lineup([...ids].reverse(), { absentIds: [ids[6]], baseUpdatedAt: first.body.updatedAt }));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, "This plan changed on another device.");
  assert.deepEqual(stale.body.lineup, mine, "the 409 carries what is saved now");
  assert.deepEqual(await get(g1), mine, "nothing was stored");
  // It read "no lineup" but one has been saved since.
  const late = await put(g1, lineup([...ids].reverse(), { baseUpdatedAt: null }));
  assert.equal(late.status, 409);
  assert.deepEqual(await get(g1), mine);
  // It holds a stamp but the lineup has been removed since: refused, with "none" as what stands.
  await put(g2, lineup(ids));
  const held = (await get(g2))!.updatedAt;
  await fetch(`${base}/basketball-games/${g2}/lineup`, { method: "DELETE" });
  const gone = await put(g2, lineup(swapped, { baseUpdatedAt: held }));
  assert.equal(gone.status, 409);
  assert.equal(gone.body.lineup, null);
  assert.equal(await get(g2), null, "not put back");

  // ── Absent field: exactly as before ────────────────────────────────────────
  // Over a row that has moved on, and with the stamp the page reads echoed back as `updatedAt` (not a check).
  const old = await put(g1, { ...lineup(ids), updatedAt: first.body.updatedAt });
  assert.equal(old.status, 200);
  assert.equal(old.body.ok, true);
  assert.deepEqual((await get(g1))?.order, ids, "the last save wins when no check is asked for");
  // And with no row.
  assert.equal((await put(g2, lineup(ids))).status, 200);
  assert.deepEqual((await get(g2))?.order, ids);

  // ── Bad values ─────────────────────────────────────────────────────────────
  assert.equal((await put(g1, lineup(ids, { baseUpdatedAt: "yesterday" }))).status, 400);
  assert.equal((await put(g1, lineup(ids, { baseUpdatedAt: 5 }))).status, 400);
  // Somebody else's game, or none: not found, whatever the stamp.
  assert.equal((await put(999_999_999, lineup(ids, { baseUpdatedAt: null }))).status, 404);

  // ── Two saves racing ───────────────────────────────────────────────────────
  // Both made on the same saved lineup, sent at once: exactly one is stored, the other is told.
  for (let round = 0; round < 12; round++) {
    const at = (await get(g1))!.updatedAt;
    const a = lineup(ids, { absentIds: [ids[5]], baseUpdatedAt: at });
    const b = lineup(swapped, { absentIds: [ids[6]], baseUpdatedAt: at });
    const [ra, rb] = await Promise.all([put(g1, a), put(g1, b)]);
    assert.deepEqual([ra.status, rb.status].sort(), [200, 409], `round ${round}: ${ra.status} and ${rb.status}`);
    const now = await get(g1);
    const [won, lost] = ra.status === 200 ? [ra, rb] : [rb, ra];
    assert.equal(now?.updatedAt, won.body.updatedAt);
    assert.deepEqual(now?.absentIds, ra.status === 200 ? [ids[5]] : [ids[6]], "what is saved is the winner's, whole");
    assert.deepEqual(lost.body.lineup, now, "the other is handed the winner's lineup");
  }
  // Two FIRST saves at once (no row to lock): still exactly one.
  for (const g of [g3]) {
    const [ra, rb] = await Promise.all([put(g, lineup(ids, { baseUpdatedAt: null })), put(g, lineup(swapped, { baseUpdatedAt: null }))]);
    assert.deepEqual([ra.status, rb.status].sort(), [200, 409], `first saves: ${ra.status} and ${rb.status}`);
    const now = await get(g);
    assert.deepEqual(now?.order, ra.status === 200 ? ids : swapped);
    assert.deepEqual((ra.status === 409 ? ra : rb).body.lineup, now);
  }
  // Many at once: one winner, and the server still answers afterwards (no lock left held).
  {
    const at = (await get(g1))!.updatedAt;
    const all = await Promise.all(Array.from({ length: 15 }, (_, i) => put(g1, lineup(i % 2 ? ids : swapped, { baseUpdatedAt: at }))));
    assert.equal(all.filter((r) => r.status === 200).length, 1);
    assert.equal(all.filter((r) => r.status === 409).length, 14);
    assert.equal((await put(g1, lineup(ids, { baseUpdatedAt: (await get(g1))!.updatedAt }))).status, 200);
  }

  // ── With locks and hand moves (planMarks, on the same row) ──────────────────
  {
    const cur = await get(g1);
    const five = ids.slice(0, 5);
    const plan = [five, [ids[5], ...five.slice(1)]];
    // A lock saved on the stamp just read: stored, and read back.
    const locked = await put(g1, lineup(ids, { customShifts: plan, lockedShifts: [1], planSource: "app", baseUpdatedAt: cur?.updatedAt ?? null }));
    assert.equal(locked.status, 200, JSON.stringify(locked.body));
    const withLock = (await get(g1)) as (Lineup & { lockedShifts?: number[]; planSource?: string | null }) | null;
    assert.deepEqual(withLock?.lockedShifts, [1]);
    assert.equal(withLock?.planSource, "app");
    // A stale device sends marks that don't fit its plan: "it changed" is the answer, before the marks are looked at.
    const staleBad = await put(g1, lineup(ids, { customShifts: plan, lockedShifts: [7], baseUpdatedAt: cur?.updatedAt ?? null }));
    assert.equal(staleBad.status, 409, JSON.stringify(staleBad.body));
    assert.deepEqual((staleBad.body.lineup as { lockedShifts?: number[] } | null)?.lockedShifts, [1], "the 409 hands back the marks as they stand");
    // The same on the current stamp: refused for the marks (400), and nothing is stored.
    const freshBad = await put(g1, lineup(ids, { customShifts: plan, lockedShifts: [7], baseUpdatedAt: locked.body.updatedAt }));
    assert.equal(freshBad.status, 400, JSON.stringify(freshBad.body));
    const after = (await get(g1)) as (Lineup & { lockedShifts?: number[] }) | null;
    assert.equal(after?.updatedAt, locked.body.updatedAt, "a save refused for its marks changes nothing");
    assert.deepEqual(after?.lockedShifts, [1]);
    // Marks left out keep what's saved, judged against the row the save holds locked.
    const kept = await put(g1, lineup(ids, { customShifts: plan, absentIds: [ids[6]], baseUpdatedAt: locked.body.updatedAt }));
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual(((await get(g1)) as { lockedShifts?: number[] } | null)?.lockedShifts, [1]);
    // A stale save without marks must not wipe them either.
    const staleNoMarks = await put(g1, lineup(ids, { baseUpdatedAt: locked.body.updatedAt }));
    assert.equal(staleNoMarks.status, 409);
    assert.deepEqual(((await get(g1)) as { lockedShifts?: number[] } | null)?.lockedShifts, [1]);
  }

  console.log("lineup-save-409: ok");
} finally {
  if (gameIds.length) {
    await db.delete(basketballGameLineupsTable).where(inArray(basketballGameLineupsTable.gameId, gameIds));
    await db.delete(gamesTable).where(inArray(gamesTable.id, gameIds));
  }
  await db.delete(playersTable).where(eq(playersTable.userId, coach));
  server.close();
  server.closeAllConnections();
}
process.exit(0);
