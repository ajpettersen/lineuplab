import assert from "node:assert/strict";
import { askServer, nextSession, type Session } from "../src/lib/session-state.ts";
import { readSignedInHint, rememberSignedIn, forgetSignedIn, deviceOwner, clearDeviceTeamData, hasWaitingDeviceSaves } from "../src/lib/session-memory.ts";
import { replayAllowed, mayReplay, setReplayGate, markSessionSettled, sessionSettledFor } from "../src/lib/session-gate.ts";

const A = { userId: "user_a", email: "a@example.com", displayName: "Coach A" };
const B = { userId: "user_b", email: "b@example.com", displayName: "Coach B" };
const json = (body: unknown, ok = true) => async () => ({ ok, json: async () => body });

// --- Asking the server: three answers. Only the server saying so means signed out.
assert.deepEqual(await askServer(json({ signedIn: true, ...A, hasPassword: true }), "/s"), { kind: "signed-in", user: A });
assert.deepEqual(await askServer(json({ signedIn: false }), "/s"), { kind: "signed-out" });
// No connection.
assert.deepEqual(await askServer(async () => { throw new TypeError("Failed to fetch"); }, "/s"), { kind: "unknown" });
// The server is in trouble, or a proxy answered.
assert.deepEqual(await askServer(json({ error: "Internal server error" }, false), "/s"), { kind: "unknown" });
// A wifi sign-in page answered with HTML.
assert.deepEqual(await askServer(async () => ({ ok: true, json: async () => { throw new SyntaxError("Unexpected token <"); } }), "/s"), { kind: "unknown" });
// An answer that says neither.
for (const body of [null, {}, { signedIn: "yes" }, { signedIn: true }, { signedIn: true, userId: "" }, []]) {
  assert.deepEqual(await askServer(json(body), "/s"), { kind: "unknown" }, JSON.stringify(body));
}

// --- What the app goes by after each answer.
const hintA = { kind: "user" as const, user: A };
const signedIn = (user = A, verified = true): Session => ({ status: "signed-in", verified, user });

// The server answers: that's that, whatever the device remembered.
assert.deepEqual(nextSession(null, { kind: "signed-in", user: B }, hintA), signedIn(B));
assert.deepEqual(nextSession(null, { kind: "signed-out" }, hintA), { status: "signed-out", said: "server", legacyCache: false });
assert.deepEqual(nextSession(signedIn(), { kind: "signed-out" }, hintA), { status: "signed-out", said: "server", legacyCache: false });
assert.deepEqual(nextSession(signedIn(), { kind: "signed-out" }, hintA, true), { status: "signed-out", said: "user", legacyCache: false });

// THE BUG: the app opened with no connection. It used to mean "signed out". Now the coach is who this device last saw.
assert.deepEqual(nextSession(null, { kind: "unknown" }, hintA), signedIn(A, false));
// ...and is never treated as signed out by the server's word.
assert.notEqual(nextSession(null, { kind: "unknown" }, hintA).status, "signed-out");
// Nobody was ever signed in here: signed out, but because nobody could say, not because the server did.
assert.deepEqual(nextSession(null, { kind: "unknown" }, null), { status: "signed-out", said: "nobody", legacyCache: false });
// Saved data from before the app noted whose it is.
assert.deepEqual(nextSession(null, { kind: "unknown" }, { kind: "legacy" }), { status: "signed-out", said: "nobody", legacyCache: true });

// The connection drops mid-session: still the same coach, no longer confirmed.
assert.deepEqual(nextSession(signedIn(), { kind: "unknown" }, hintA), signedIn(A, false));
assert.deepEqual(nextSession(signedIn(A, false), { kind: "unknown" }, hintA), signedIn(A, false));
// Back: confirmed again.
assert.deepEqual(nextSession(signedIn(A, false), { kind: "signed-in", user: A }, hintA), signedIn());
// The server said signed out; a later failed check doesn't bring anyone back, even with a hint left behind.
const gone: Session = { status: "signed-out", said: "server", legacyCache: false };
assert.deepEqual(nextSession(gone, { kind: "unknown" }, hintA), gone);
// Pressing Sign out with no connection: the server never heard, so the coach is still signed in.
assert.deepEqual(nextSession(signedIn(), { kind: "unknown" }, hintA, true), signedIn(A, false));
// Couldn't say, then a hint appears (another tab signed in): go by it.
assert.deepEqual(nextSession({ status: "signed-out", said: "nobody", legacyCache: false }, { kind: "unknown" }, hintA), signedIn(A, false));

// --- What the device remembers.
function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    keys: () => [...m.keys()].sort(),
  };
}
{
  const store = fakeStore();
  assert.equal(readSignedInHint(store), null);
  assert.equal(deviceOwner(store), null);
  rememberSignedIn(A, store);
  assert.deepEqual(readSignedInHint(store), { kind: "user", user: A });
  assert.equal(deviceOwner(store), "user_a");
  // Signing out forgets who is signed in, but not whose data is here.
  forgetSignedIn(store);
  assert.equal(readSignedInHint(store), null);
  assert.equal(deviceOwner(store), "user_a");
  rememberSignedIn(B, store);
  assert.equal(deviceOwner(store), "user_b");
}
// The old hint was only a timestamp: someone was signed in, we don't know who.
assert.deepEqual(readSignedInHint(fakeStore({ "lineupLab.hadSession.v1": "1765500000000" })), { kind: "legacy" });
assert.deepEqual(readSignedInHint(fakeStore({ "lineupLab.hadSession.v1": "{not json" })), { kind: "legacy" });
assert.deepEqual(readSignedInHint(fakeStore({ "lineupLab.hadSession.v1": '{"userId":""}' })), { kind: "legacy" });
// Storage that throws (private mode) means "nothing remembered", never a crash.
{
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); }, key: () => null, length: 0 };
  assert.equal(readSignedInHint(broken), null);
  assert.equal(deviceOwner(broken), null);
  rememberSignedIn(A, broken);
  forgetSignedIn(broken);
  assert.equal(clearDeviceTeamData(broken), 0);
}

// A different coach takes over: the last coach's games and waiting saves kept outside the query cache go; preferences stay.
{
  const store = fakeStore({
    "fd-pending-save-v1:12": "[]",
    "fd-pending-game-patch-v1:12": "{}",
    "fd-game-cache-v1:12": "{}",
    "fd-lineup-cache-v1:12": "[]",
    "fd-current-inning-v1:12": "3",
    "lineuplab:basketball-live:36": "{}",
    "lineuplab:basketball-live-pending:36": "1",
    "lineuplab:basketball-stats-pending:36": "{}",
    "lineuplab:scoring-queue:36": "[]",
    "lineuplab:bench-side:36": "left",
    "ll:conflict-history": "[]",
    "fd-brightness-mode": "bright",
    "lineuplab:court-dark": "1",
    "lineuplab:device-id": "dev1",
    "lineupLab.deviceUser.v1": "user_a",
  });
  assert.equal(hasWaitingDeviceSaves(store), true);
  assert.equal(clearDeviceTeamData(store), 11);
  assert.deepEqual(store.keys(), ["fd-brightness-mode", "lineupLab.deviceUser.v1", "lineuplab:court-dark", "lineuplab:device-id"]);
  assert.equal(hasWaitingDeviceSaves(store), false);
}
assert.equal(hasWaitingDeviceSaves(fakeStore({ "fd-game-cache-v1:12": "{}", "lineuplab:basketball-live:36": "{}" })), false, "saved copies aren't waiting saves");

// --- May waiting saves go out? Only for a confirmed coach who owns them.
assert.equal(replayAllowed(signedIn(), "user_a"), true);
assert.equal(replayAllowed(signedIn(), null), true, "nothing noted yet (first run of this version)");
assert.equal(replayAllowed(signedIn(B), "user_a"), false, "A's waiting saves never go out under B");
assert.equal(replayAllowed(signedIn(A, false), "user_a"), false, "not until the server confirms");
assert.equal(replayAllowed(gone, "user_a"), false);
assert.equal(replayAllowed(null, "user_a"), false);

// With no gate set (tests, before start-up) saves go out as before; a gate that throws means no.
assert.equal(await mayReplay(), true);
setReplayGate(async () => false);
assert.equal(await mayReplay(), false);
setReplayGate(async () => { throw new Error("boom"); });
assert.equal(await mayReplay(), false);
setReplayGate(null);

// Nothing goes out until the app has dealt with a change of user.
{
  const early = sessionSettledFor("user_a", 200);
  let done = false;
  void early.then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false);
  markSessionSettled("user_b");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false, "settled on someone else doesn't count");
  markSessionSettled("user_a");
  assert.equal(await early, true);
  assert.equal(await sessionSettledFor("user_a", 50), true);
  assert.equal(await sessionSettledFor("user_b", 50), false, "gives up rather than hang");
}

console.log("session-state: ok");
