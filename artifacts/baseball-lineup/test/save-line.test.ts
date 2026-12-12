// Lineup saves go out one at a time; after a refusal the ones already waiting are dropped, unsent.
import assert from "node:assert/strict";
import { createSaveLine } from "../src/lib/save-line.ts";

class Refused extends Error {}
class Dropped extends Error {}
const refused = (e: unknown) => e instanceof Refused;
const dropped = () => new Dropped();
const settle = (p: Promise<unknown>) => p.then(() => "saved", (e) => (e instanceof Refused ? "refused" : e instanceof Dropped ? "dropped" : "failed"));
const later = <T,>(ms: number, f: () => T) => new Promise<T>((res, rej) => setTimeout(() => { try { res(f()); } catch (e) { rej(e); } }, ms));

// One at a time, in order.
{
  const line = createSaveLine(); const log: string[] = [];
  const mk = (n: string, ms: number) => line(1, () => { log.push("start " + n); return later(ms, () => void log.push("end " + n)); }, refused, dropped);
  assert.deepEqual(await Promise.all([mk("a", 30), mk("b", 5), mk("c", 1)].map(settle)), ["saved", "saved", "saved"]);
  assert.deepEqual(log, ["start a", "end a", "start b", "end b", "start c", "end c"]);
}
// Three quick presses on a stale device: the first is refused, the two behind it are never sent.
{
  const line = createSaveLine(); let sent = 0;
  const a = line(1, () => { sent++; return later(20, () => { throw new Refused(); }); }, refused, dropped);
  const b = line(1, async () => void sent++, refused, dropped);
  const c = line(1, async () => void sent++, refused, dropped);
  assert.deepEqual(await Promise.all([a, b, c].map(settle)), ["refused", "dropped", "dropped"]);
  assert.equal(sent, 1);
  // A change made after the refusal goes out.
  assert.equal(await settle(line(1, async () => void sent++, refused, dropped)), "saved");
  assert.equal(sent, 2);
}
// A save made while the refused one was still on its way, but queued after another that succeeded first: still dropped.
{
  const line = createSaveLine(); let sent = 0;
  const a = line(1, () => { sent++; return later(5, () => undefined); }, refused, dropped);
  const b = line(1, () => { sent++; return later(5, () => { throw new Refused(); }); }, refused, dropped);
  const c = line(1, async () => void sent++, refused, dropped);
  assert.deepEqual(await Promise.all([a, b, c].map(settle)), ["saved", "refused", "dropped"]);
  assert.equal(sent, 2);
}
// An ordinary failure (the network) does not drop what waits behind it.
{
  const line = createSaveLine(); let sent = 0;
  const a = line(1, () => { sent++; return later(5, () => { throw new Error("offline"); }); }, refused, dropped);
  const b = line(1, async () => void sent++, refused, dropped);
  assert.deepEqual(await Promise.all([a, b].map(settle)), ["failed", "saved"]);
  assert.equal(sent, 2);
}
// Another game's saves are not touched by this game's refusal.
{
  const line = createSaveLine(); let sent = 0;
  const a = line(1, () => later(10, () => { throw new Refused(); }), refused, dropped);
  const other = line(2, () => later(20, () => void sent++), refused, dropped);
  const behind = line(2, async () => void sent++, refused, dropped);
  assert.deepEqual(await Promise.all([a, other, behind].map(settle)), ["refused", "saved", "saved"]);
  assert.equal(sent, 2);
}
console.log("save-line: ok");
