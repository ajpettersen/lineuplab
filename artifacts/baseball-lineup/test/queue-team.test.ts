import assert from "node:assert/strict";
import { createTeamCheck, heldMessage, noteActiveTeam, readQueueTeam, QUEUE_TEAM_KEY } from "../src/lib/queue-team.ts";
import { mayReplay, setReplayGate, setTeamGate } from "../src/lib/session-gate.ts";
import { clearDeviceTeamData } from "../src/lib/session-memory.ts";

function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}
const HOOPS = { ownerUserId: "team_hoops", teamName: "Hoops" };
const MINE = { ownerUserId: "team_mine", teamName: "Mine" };

// --- Noting the team this device is working on.
{
  const store = fakeStore();
  assert.equal(readQueueTeam(store), null);
  assert.equal(noteActiveTeam(HOOPS, false, store), true);
  assert.deepEqual(readQueueTeam(store), HOOPS);
  // Nothing waiting: the note follows the active team.
  assert.equal(noteActiveTeam(MINE, false, store), true);
  assert.deepEqual(readQueueTeam(store), MINE);
  noteActiveTeam(HOOPS, false, store);
  // Saves waiting: the note is FROZEN on the team they were made on, whatever the server says is active now.
  assert.equal(noteActiveTeam(MINE, true, store), false);
  assert.deepEqual(readQueueTeam(store), HOOPS, "still Hoops");
  assert.equal(noteActiveTeam(HOOPS, true, store), true);
  // A rename is picked up; a missing name keeps the known one.
  noteActiveTeam({ ownerUserId: "team_hoops", teamName: "Hoops 4A" }, false, store);
  assert.equal(readQueueTeam(store)?.teamName, "Hoops 4A");
  noteActiveTeam({ ownerUserId: "team_hoops", teamName: null }, false, store);
  assert.equal(readQueueTeam(store)?.teamName, "Hoops 4A");
  // A different coach taking over the device clears it with the rest.
  clearDeviceTeamData(store);
  assert.equal(readQueueTeam(store), null);
}
assert.equal(readQueueTeam(fakeStore({ [QUEUE_TEAM_KEY]: "{broken" })), null);
assert.equal(readQueueTeam(fakeStore({ [QUEUE_TEAM_KEY]: '{"ownerUserId":""}' })), null);

assert.equal(heldMessage(HOOPS), "Changes you made on Hoops are waiting on this device. Switch back to Hoops to save them.");
assert.match(heldMessage({ ownerUserId: "x", teamName: null }), /your other team/);

// --- Before anything waiting goes out: is the active team still the one the saves were made on?
function setup(active: string | null, waiting = true) {
  const store = fakeStore();
  noteActiveTeam(HOOPS, false, store);
  const s = { active, waiting, asked: 0, held: [] as string[], t: 0 };
  const check = createTeamCheck({
    askActiveTeam: async () => { s.asked += 1; return s.active; },
    hasWaiting: () => s.waiting,
    onHeld: (team) => s.held.push(team.teamName ?? "?"),
    store,
    now: () => s.t,
  });
  return { s, check, store };
}

// Auditor 1's case: saves made on Hoops; by the time they could go out the active team is Mine. Nothing is sent.
{
  const { s, check } = setup("team_mine");
  assert.equal(await check.allows(), false);
  assert.deepEqual(s.held, ["Hoops"], "the coach is told which team to switch back to");
  // Asked again at once (each queue tries): still no, without another request or another message.
  assert.equal(await check.allows(), false);
  assert.equal(s.asked, 1);
  assert.deepEqual(s.held, ["Hoops"]);
  // The coach switches back to Hoops: now they go.
  s.active = "team_hoops";
  check.reset();
  assert.equal(await check.allows(), true);
}
// Still on Hoops: they go, and the server isn't asked again until the connection or sign-in is next in doubt.
{
  const { s, check } = setup("team_hoops");
  assert.equal(await check.allows(), true);
  assert.equal(await check.allows(), true);
  assert.equal(s.asked, 1);
  // The connection dropped and came back; meanwhile another device moved the coach to Mine.
  check.reset();
  s.active = "team_mine";
  assert.equal(await check.allows(), false, "a pass is never carried across a spell without a connection");
  assert.equal(s.asked, 2);
}
// Couldn't ask which team is active: nothing goes (and no message: nothing is known to be wrong).
{
  const { s, check } = setup(null);
  assert.equal(await check.allows(), false);
  assert.deepEqual(s.held, []);
  // Tried again later: asks again.
  s.t += 11_000;
  s.active = "team_hoops";
  assert.equal(await check.allows(), true);
}
// Nothing waiting: nothing made earlier that could land on the wrong team, so the server isn't even asked.
{
  const { s, check } = setup("team_mine", false);
  assert.equal(await check.allows(), true);
  assert.equal(s.asked, 0);
}
// Nothing noted (storage unavailable, or a device that has never seen its team): as before this existed.
{
  const s = { asked: 0 };
  const check = createTeamCheck({ askActiveTeam: async () => { s.asked += 1; return "team_mine"; }, hasWaiting: () => true, onHeld: () => {}, store: fakeStore() });
  assert.equal(await check.allows(), true);
  assert.equal(s.asked, 0);
}

// --- Both questions must be yes for anything waiting to go out: the right coach, and the right team.
{
  let coach = true;
  let team = true;
  let teamAsked = 0;
  setReplayGate(async () => coach);
  setTeamGate(async () => { teamAsked += 1; return team; });
  assert.equal(await mayReplay(), true);
  team = false;
  assert.equal(await mayReplay(), false, "right coach, wrong team: nothing goes");
  coach = false;
  teamAsked = 0;
  assert.equal(await mayReplay(), false);
  assert.equal(teamAsked, 0, "the team isn't asked about until the coach is confirmed");
  setTeamGate(async () => { throw new Error("boom"); });
  coach = true;
  assert.equal(await mayReplay(), false, "a check that fails means no");
  setReplayGate(null);
  setTeamGate(null);
  assert.equal(await mayReplay(), true);
}

console.log("queue-team: ok");
