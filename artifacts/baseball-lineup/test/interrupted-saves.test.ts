import assert from "node:assert/strict";
import { dehydrate, hydrate, onlineManager, MutationObserver, QueryObserver } from "@tanstack/react-query";
import { GatedQueryClient } from "../src/lib/gated-query-client.ts";
import { asWaiting, shouldKeepSave } from "../src/lib/interrupted-saves.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Which saves are written to the device.
assert.equal(shouldKeepSave({ state: { status: "pending", isPaused: true, variables: {} } }), true, "waiting for a connection");
assert.equal(shouldKeepSave({ state: { status: "pending", isPaused: false, variables: { _sync: { key: "k1" } } } }), true, "being sent, with a repeat key");
assert.equal(shouldKeepSave({ state: { status: "pending", isPaused: false, variables: { data: 1 } } }), false, "being sent WITHOUT a repeat key: sending it twice could double it");
assert.equal(shouldKeepSave({ state: { status: "pending", isPaused: false, variables: { _sync: { key: "" } } } }), false);
assert.equal(shouldKeepSave({ state: { status: "success", isPaused: false, variables: { _sync: { key: "k1" } } } }), false);
assert.equal(shouldKeepSave({ state: { status: "error", isPaused: false, variables: { _sync: { key: "k1" } } } }), false);
assert.equal(shouldKeepSave({ state: { status: "idle", isPaused: false, variables: undefined } }), false);

// The server's side of the repeat key: the same key twice is one player.
const server = { byKey: new Map<string, { id: number; name: string }>(), players: [] as { id: number; name: string }[], calls: [] as string[] };
async function serverCreatePlayer(vars: { name: string; _sync: { key: string } }, delayMs = 0) {
  server.calls.push(vars._sync.key);
  if (delayMs) await wait(delayMs);
  const done = server.byKey.get(vars._sync.key);
  if (done) return done;
  const player = { id: server.players.length + 1, name: vars.name };
  server.players.push(player);
  server.byKey.set(vars._sync.key, player);
  return player;
}

function client() {
  const qc = new GatedQueryClient();
  qc.setMutationDefaults(["createPlayer"], { mutationFn: (v: { name: string; _sync: { key: string } }) => serverCreatePlayer(v) });
  qc.mount();
  return qc;
}
/** What the app writes to the device, and reads back after a reload (App.tsx + lib/query-persister.ts). */
const saveToDevice = (qc: GatedQueryClient) => JSON.stringify(asWaiting({ timestamp: Date.now(), buster: "t", clientState: dehydrate(qc, { shouldDehydrateMutation: shouldKeepSave }) }));
const afterReload = (saved: string) => {
  const qc = client();
  hydrate(qc, JSON.parse(saved).clientState);
  return qc;
};

onlineManager.setOnline(true);

// --- Auditor 1's case: a save queued offline, a slow reconnect, and a reload WHILE it is being sent.
// (a) The reload cut it off before it reached the server.
{
  const qc = new GatedQueryClient();
  qc.mount();
  let reached = 0;
  const save = new MutationObserver(qc, {
    mutationKey: ["createPlayer"],
    mutationFn: async () => {
      reached += 1;
      await new Promise(() => {}); // slow connection: never answers before the reload
      return null as never;
    },
  });
  void save.mutate({ name: "Slow Reconnect", _sync: { key: "key-a" } } as never).catch(() => {});
  await wait(10);
  assert.equal(reached, 1, "it was being sent");
  const saved = saveToDevice(qc); // ...and the page reloads here
  qc.unmount();
  assert.equal(JSON.parse(saved).clientState.mutations.length, 1, "kept on the device (before: lost)");

  const next = afterReload(saved);
  assert.equal(next.getMutationCache().getAll().filter((m) => m.state.isPaused).length, 1);
  await next.resumePausedMutations();
  assert.deepEqual(server.players.map((p) => p.name), ["Slow Reconnect"], "sent again after the reload");
  assert.equal(next.getMutationCache().getAll().filter((m) => m.state.isPaused).length, 0);
  next.unmount();
}

// (b) It DID reach the server; the reload came before the answer. Sent again with the same key: still one player.
{
  const qc = client();
  const save = new MutationObserver(qc, { mutationKey: ["createPlayer"], mutationFn: (v: { name: string; _sync: { key: string } }) => serverCreatePlayer(v, 200) });
  void save.mutate({ name: "Landed Already", _sync: { key: "key-b" } }).catch(() => {});
  await wait(10);
  const saved = saveToDevice(qc); // reload while the request is out
  await wait(250); // the first request lands on the server anyway
  qc.unmount();
  assert.deepEqual(server.players.map((p) => p.name), ["Slow Reconnect", "Landed Already"]);

  const next = afterReload(saved);
  // The page's roster, as saved on the device before the player existed. After the queue drains it is fetched again.
  next.setQueryData(["players"], []);
  let fetches = 0;
  const roster = new QueryObserver(next, { queryKey: ["players"], queryFn: async () => { fetches += 1; return [...server.players]; }, staleTime: 30_000 });
  const stop = roster.subscribe(() => {});
  await wait(10);
  assert.equal(fetches, 0, "saved data counts as fresh, so nothing would refetch it by itself");
  assert.deepEqual(roster.getCurrentResult().data, [], "the empty roster Auditor 1 saw");

  await next.resumePausedMutations();
  await next.invalidateQueries(); // lib/resume-waiting-saves.ts does both, in this order, at start-up and at reconnect
  assert.equal(server.calls.filter((k) => k === "key-b").length, 2, "asked twice");
  assert.equal(server.players.filter((p) => p.name === "Landed Already").length, 1, "one player: no double");
  assert.deepEqual((roster.getCurrentResult().data as { name: string }[]).map((p) => p.name), ["Slow Reconnect", "Landed Already"], "the roster now shows what the server has");
  stop();
  next.unmount();
}

// --- Several saves waiting, the first one slow: all go out, in the order they were made, one at a time.
onlineManager.setOnline(false);
{
  const qc = new GatedQueryClient();
  qc.mount();
  const order: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const save = (name: string, ms: number) => {
    const o = new MutationObserver(qc, {
      mutationKey: ["createPlayer"],
      mutationFn: async (v: { name: string }) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await wait(ms);
        order.push(v.name);
        inFlight -= 1;
        return v;
      },
    });
    void o.mutate({ name, _sync: { key: name } } as never).catch(() => {});
  };
  save("first (slow)", 120);
  save("second", 5);
  save("third", 5);
  await wait(10);
  assert.equal(qc.getMutationCache().getAll().filter((m) => m.state.isPaused).length, 3);
  onlineManager.setOnline(true);
  await qc.resumePausedMutations();
  await wait(200);
  assert.deepEqual(order, ["first (slow)", "second", "third"]);
  assert.equal(maxInFlight, 1, "never two at once, so a later save can't overtake an earlier one");
  qc.unmount();
}

// --- Partway through, the answer becomes no (the active team was switched on another device, or the sign-in
// ended): the saves not yet sent stay on the device. None of them goes to the wrong team.
onlineManager.setOnline(false);
{
  const { setReplayGate } = await import("../src/lib/session-gate.ts");
  const qc = new GatedQueryClient();
  qc.mount();
  const sent: string[] = [];
  let allowed = true;
  setReplayGate(async () => allowed);
  for (const name of ["one", "two", "three"]) {
    const o = new MutationObserver(qc, {
      mutationKey: ["createPlayer"],
      mutationFn: async (v: { name: string }) => {
        await wait(20);
        sent.push(v.name);
        if (v.name === "one") allowed = false; // the team changes while the first is being sent
        return v;
      },
    });
    void o.mutate({ name, _sync: { key: name } } as never).catch(() => {});
    await wait(2);
  }
  onlineManager.setOnline(true);
  await qc.resumePausedMutations();
  await wait(60);
  assert.deepEqual(sent, ["one"]);
  assert.equal(qc.getMutationCache().getAll().filter((m) => m.state.isPaused).length, 2, "the other two are still waiting");
  // Back on the right team: they go, in order.
  allowed = true;
  await qc.resumePausedMutations();
  assert.deepEqual(sent, ["one", "two", "three"]);
  setReplayGate(null);
  qc.unmount();
}

console.log("interrupted-saves: ok");
