import assert from "node:assert/strict";
import { onlineManager, MutationObserver, QueryObserver } from "@tanstack/react-query";
import { GatedQueryClient } from "../src/lib/gated-query-client.ts";
import { setReplayGate } from "../src/lib/session-gate.ts";
import { wipeQueryCache, wipeSavedDataKeepQueue } from "../src/lib/query-wipe.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const paused = (qc: GatedQueryClient) => qc.getMutationCache().getAll().filter((m) => m.state.isPaused).length;

/** A coach with no connection saves something: it waits, as it does when the signal drops mid-session. */
function offlineSave(qc: GatedQueryClient, sent: string[], name = "Player One") {
  const save = new MutationObserver(qc, {
    mutationKey: ["createPlayer"],
    mutationFn: async (v: { name: string }) => {
      sent.push(v.name);
      return { ok: true };
    },
  });
  void save.mutate({ name }).catch(() => {});
}

// The app opened with no connection. React Query has to be TOLD (it assumes a connection until the
// browser says otherwise); App.tsx does this at start-up. Then a save waits instead of failing.
onlineManager.setOnline(false);

// --- The same coach: the save waits, and goes out ONCE when the server confirms them.
{
  const qc = new GatedQueryClient();
  qc.mount();
  const sent: string[] = [];
  let confirmed = false;
  setReplayGate(async () => confirmed);
  offlineSave(qc, sent);
  await wait(10);
  assert.equal(paused(qc), 1, "held, not failed");
  assert.deepEqual(sent, []);

  // The connection is back but the server hasn't confirmed the coach yet: React Query tries by itself; nothing goes.
  onlineManager.setOnline(true);
  await wait(20);
  assert.deepEqual(sent, [], "nothing goes out before the sign-in is confirmed");
  assert.equal(paused(qc), 1, "and nothing is lost");
  await qc.resumePausedMutations();
  assert.deepEqual(sent, []);

  // Confirmed.
  confirmed = true;
  await qc.resumePausedMutations();
  await qc.resumePausedMutations();
  assert.deepEqual(sent, ["Player One"], "sent once, no doubles");
  assert.equal(paused(qc), 0);
  qc.unmount();
}

// --- The sign-in ran out while offline. The saved data goes; the waiting save stays on the device.
onlineManager.setOnline(false);
{
  const qc = new GatedQueryClient();
  qc.mount();
  const sent: string[] = [];
  setReplayGate(async () => false); // the server said: not signed in
  qc.setQueryData(["players"], [{ id: 1, name: "Coach A's player" }]);
  // A page still on screen, showing saved data; once nobody is signed in the server answers 401.
  qc.setQueryData(["team"], { teamName: "Coach A's team" });
  const page = new QueryObserver(qc, { queryKey: ["team"], queryFn: async () => { throw new Error("401"); }, retry: false, staleTime: Infinity });
  const stop = page.subscribe(() => {});
  offlineSave(qc, sent);
  await wait(10);
  onlineManager.setOnline(true);
  await wait(20);
  assert.deepEqual(sent, [], "not burned on a 'not signed in' error");

  await wipeSavedDataKeepQueue(qc);
  assert.equal(qc.getQueryData(["players"]), undefined, "saved data is gone");
  assert.equal(qc.getQueryData(["team"]), undefined, "even on a page still on screen");
  assert.equal(paused(qc), 1, "the waiting save is kept");
  stop();

  // The same coach signs in again: it goes out, once.
  setReplayGate(async () => true);
  await qc.resumePausedMutations();
  assert.deepEqual(sent, ["Player One"]);
  qc.unmount();
}

// --- ...or a different coach signs in: coach A's waiting save is dropped and never sent.
onlineManager.setOnline(false);
{
  const qc = new GatedQueryClient();
  qc.mount();
  const sent: string[] = [];
  setReplayGate(async () => false); // B is signed in, but what's waiting is A's
  qc.setQueryData(["players"], [{ id: 1, name: "Coach A's player" }]);
  offlineSave(qc, sent, "Coach A's new player");
  await wait(10);
  onlineManager.setOnline(true);
  await wait(20);
  assert.deepEqual(sent, [], "A's save does not go out under B");

  // What App.tsx does for a different user (lib/session-change.ts: wipe "all"), before B is noted as the owner.
  qc.getMutationCache().clear();
  await wipeQueryCache(qc);
  setReplayGate(async () => true);
  await qc.resumePausedMutations();
  await wait(20);
  assert.deepEqual(sent, [], "never sent");
  assert.equal(qc.getMutationCache().getAll().length, 0);
  assert.equal(qc.getQueryData(["players"]), undefined, "and B sees none of A's saved data");
  qc.unmount();
}

setReplayGate(null);
onlineManager.setOnline(true);
console.log("offline-queue-gate: ok");
