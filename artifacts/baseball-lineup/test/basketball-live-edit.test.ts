// Changing subs from the game page: same changes as the court display, made on
// the newest shared game, never on top of a lineup that moved.
import assert from "node:assert/strict";
import {
  addPoints, applyRebalance, currentShift, makeSub, manualSub, onCourtIds, rotationKey, settle, setNextFive, startClock, startState,
  undoLast, upcomingPlan, projectMinutes, type LiveState,
} from "../src/lib/basketball-live.ts";
import { canEditSubs, editLiveGame, fixKey } from "../src/lib/basketball-live-edit.ts";
import { newerLive } from "../src/lib/basketball-reset.ts";
import type { SharedLive } from "../src/lib/basketball-reset.ts";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; } },
});

const players = Array.from({ length: 9 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const fresh = startState({ players, settings, order: players.map((p) => p.id) });
const T0 = 1_000_000;
const started = startClock(fresh, T0);

/** The server's live route: last write wins and says what it replaced. */
const server = { live: null as SharedLive | null, fail: false, between: null as null | (() => void), puts: [] as { deviceId: string; change: string }[] };
const save = (state: LiveState, deviceId: string, change = "a change", name: string | null = null) => {
  server.live = { version: (server.live?.version ?? 0) + 1, state, clockDevice: server.live?.clockDevice ?? deviceId, updatedBy: deviceId, updatedByName: name, lastChange: change, updatedAt: "" };
};
globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
  if (server.fail) throw new Error("offline");
  if (init.method === "PUT") {
    if (server.between) { const f = server.between; server.between = null; f(); }
    const b = JSON.parse(String(init.body));
    const replaced = server.live && b.baseVersion !== server.live.version ? server.live : null;
    save(b.state, b.deviceId, b.change, b.name);
    server.puts.push({ deviceId: b.deviceId, change: b.change });
    return Response.json({ live: server.live, replaced });
  }
  return Response.json({ live: server.live });
}) as typeof fetch;

/** A court display elsewhere (lib/use-live-sync.ts): takes newer versions that aren't its own. */
function display(id: string) {
  const d = {
    state: server.live!.state, version: server.live!.version,
    look() { if (server.live && server.live.version > d.version) { d.version = server.live.version; if (server.live.updatedBy !== id) d.state = server.live.state; } },
    act(fn: (s: LiveState) => LiveState) { d.state = fn(d.state); save(d.state, id); d.version = server.live!.version; },
  };
  return d;
}
const begin = (s: LiveState = started) => { Object.assign(server, { live: null, fail: false, between: null, puts: [] }); save(s, "d_ipad", "started the game", "Sam"); };
const at = (sec: number) => T0 + sec * 1000;
const projectMinutesOf = (s: LiveState) => projectMinutes(s).sec;
const ids = players.map((p) => p.id);
const edit = (seen: LiveState, t: number, change: (s: LiveState, t: number) => LiveState, describe = "changed the planned subs") =>
  editLiveGame({ gameId: 7, seenKey: rotationKey(settle(seen, t)), change, describe, name: "AJ", now: () => t });

// Before tip-off, or with no game: nothing to change here. After the final, who played can still be fixed.
assert.equal(canEditSubs(null), false);
begin(fresh);
assert.equal(canEditSubs(server.live), false);
assert.deepEqual(await edit(fresh, at(10), (s) => s), { result: "none" }, "a game not started yet can't be changed here");
begin({ ...started, phase: "final" });
assert.equal(canEditSubs(server.live), true);
begin();
assert.equal(canEditSubs(server.live), true);

// The plan still to come: one five per sub time left, starting after this shift, and it's what the game would do.
{
  const s = settle(started, at(60));
  const plan = upcomingPlan(s);
  assert.equal(plan.firstShift, currentShift(s) + 1);
  assert.equal(plan.shifts.length, 7, "8 five-minute shifts, the first under way");
  let x = s;
  for (const five of plan.shifts) {
    x = makeSub(x, at(60));
    assert.deepEqual([...onCourtIds(x)].sort(), [...five].sort());
  }
  // Saving the plan unchanged keeps every sub the same.
  let y = applyRebalance(s, at(60), plan);
  for (const five of plan.shifts) {
    y = makeSub(y, at(60));
    assert.deepEqual([...onCourtIds(y)].sort(), [...five].sort());
  }
}

// An edit made on the page reaches the open court display, which then follows it. Its baskets meanwhile are kept.
begin();
{
  const ipad = display("d_ipad");
  ipad.act((s) => addPoints(s, "us", 2, at(30)));
  const seen = server.live!.state;
  ipad.act((s) => addPoints(s, "us", 3, at(40))); // scoring after the coach looked doesn't block the change
  const plan = upcomingPlan(settle(seen, at(50)));
  plan.shifts[0] = ["9", "8", "7", "6", "5"];
  const r = await edit(seen, at(50), (s, t) => applyRebalance(s, t, plan));
  assert.equal(r.result, "done");
  assert.equal(server.live!.state.score?.us, 5, "the basket scored meanwhile is still there");
  assert.equal(server.live!.updatedBy.startsWith("page_"), true, "saved as the page, not as this device's court display");
  ipad.look();
  assert.equal(ipad.state, server.live!.state, "the court display takes it");
  const next = makeSub(ipad.state, at(301));
  assert.deepEqual([...onCourtIds(next)].sort(), ["5", "6", "7", "8", "9"], "and makes the edited sub");
  // Undo, the same as the court display's: back to the old plan.
  const before = server.live!.state;
  assert.equal((await edit(before, at(60), undoLast, "undid the last lineup change")).result, "done");
  assert.equal(server.live!.state.script ?? null, seen.script ?? null);
  ipad.look();
  assert.equal(ipad.state.script ?? null, seen.script ?? null);
}

// The lineup moved since the coach looked (a sub on the court display): nothing is saved, the page looks again.
begin();
{
  const ipad = display("d_ipad");
  const seen = server.live!.state;
  ipad.act((s) => manualSub(s, at(70), ["6", "7", "3", "4", "5"]));
  const version = server.live!.version;
  const r = await edit(seen, at(80), (s, t) => applyRebalance(s, t, upcomingPlan(settle(seen, t))));
  assert.equal(r.result, "moved");
  assert.equal(server.live!.version, version, "nothing saved");
  assert.deepEqual(r.result === "moved" && r.latest.state, JSON.parse(JSON.stringify(ipad.state)), "and shows the game as it is now");
  // Also when the clock went into the next shift, or the next sub was set elsewhere.
  begin();
  const looked = rotationKey(settle(started, at(290)));
  assert.equal((await editLiveGame({ gameId: 7, seenKey: looked, change: (s) => s, describe: "x", name: null, now: () => at(301) })).result, "moved", "a new shift started since");
  assert.equal((await editLiveGame({ gameId: 7, seenKey: looked, change: (s) => s, describe: "x", name: null, now: () => at(295) })).result, "done", "same shift: fine");
  begin();
  display("d_ipad").act((s) => setNextFive(s, ["6", "7", "8", "9", "1"]));
  assert.equal((await edit(started, at(20), (s) => s)).result, "moved");
}

// Another device saves in the instant between the look and the save: theirs is put back, everyone ends on it.
begin();
{
  const ipad = display("d_ipad");
  let theirs: LiveState | null = null;
  server.between = () => { ipad.act((s) => manualSub(s, at(90), ["6", "7", "3", "4", "5"])); theirs = ipad.state; };
  const seen = server.live!.state;
  const r = await edit(seen, at(95), (s, t) => applyRebalance(s, t, upcomingPlan(settle(s, t))));
  assert.equal(r.result, "raced");
  const j = (x: unknown) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(j(server.live!.state), j(theirs), "their sub is the newest version again");
  assert.equal(server.live!.updatedBy.startsWith("page_"), true, "as the page, so the display that made it takes it back too");
  ipad.look();
  assert.deepEqual(j(ipad.state), j(theirs));
}

// Offline: nothing changes.
begin();
server.fail = true;
assert.deepEqual(await edit(started, at(10), (s) => s), { result: "nothing" });

console.log("basketball-live-edit: ok");

// Tap-to-swap on the plan: inside a five they trade spots; with the bench, the bench player plays that shift.
{
  const { swapInPlan } = await import("../src/lib/basketball-live-edit.ts");
  const plan = [["1", "2", "3", "4", "5"], ["6", "7", "3", "4", "5"]];
  assert.deepEqual(swapInPlan(plan, 0, "1", "3"), [["3", "2", "1", "4", "5"], plan[1]]);
  assert.deepEqual(swapInPlan(plan, 0, "9", "2"), [["1", "9", "3", "4", "5"], plan[1]], "bench player in at that spot");
  assert.deepEqual(swapInPlan(plan, 1, "6", "1"), [plan[0], ["1", "7", "3", "4", "5"]], "only that sub time changes");
  assert.equal(swapInPlan(plan, 0, "8", "9"), plan, "two bench players: nothing");
  assert.equal(swapInPlan(plan, 0, "1", "1"), plan);
  assert.equal(swapInPlan(plan, 5, "1", "2"), plan);
  console.log("basketball-live-edit swap: ok");
}

// Suggest Rebalance after a change only when it made the rest of the game uneven and Rebalance would fix it.
{
  const { suggestRebalance, swapInPlan } = await import("../src/lib/basketball-live-edit.ts");
  const { DEFAULT_REBALANCE_RULES: rules } = await import("../src/lib/basketball-rebalance.ts");
  const { minuteTargets } = await import("../src/lib/basketball-targets.ts");
  const targets = minuteTargets(ids, 40 * 60);
  const t = at(60);
  const s = settle(started, t);
  const plan = upcomingPlan(s);
  const same = applyRebalance(s, t, plan);
  assert.equal(suggestRebalance(s, same, t, targets, rules), false, "no change in minutes: nothing to suggest, even if the rotation was already uneven");
  const worst = (x: LiveState) => Math.max(...ids.map((id) => Math.abs((projectMinutesOf(x)[id] ?? 0) - targets.get(id)!.targetSec)));
  // One swap at one sub time: only suggested if it makes the worst player more than a minute further off.
  const bench = ids.find((id) => !plan.shifts[0].includes(id))!;
  const small = applyRebalance(s, t, { shifts: swapInPlan(plan.shifts, 0, plan.shifts[0][0], bench), firstShift: plan.firstShift });
  if (worst(small) <= worst(s) + 60) assert.equal(suggestRebalance(s, small, t, targets, rules), false, "a small swap doesn't nag");
  // The same five for the rest of the game: very uneven, and Rebalance fixes it.
  const lopsided = applyRebalance(s, t, { shifts: plan.shifts.map(() => [...plan.shifts[0]]), firstShift: plan.firstShift });
  assert.ok(worst(lopsided) > worst(s) + 60);
  assert.equal(suggestRebalance(s, lopsided, t, targets, rules), true);
  // Never after the final or before tip-off.
  assert.equal(suggestRebalance(s, { ...lopsided, phase: "final" }, t, targets, rules), false);
  assert.equal(suggestRebalance(fresh, fresh, t, targets, rules), false);
  console.log("basketball-live-edit suggest: ok");
}

// A page change replaced by a display that hadn't heard of it: noticed, and put back on top of the newest game.
{
  const { hasPageEdit, putBackReplaced } = await import("../src/lib/basketball-live-edit.ts");
  begin();
  const r = await edit(started, at(60), (x, t) => manualSub(x, t, ["6", "7", "3", "4", "5"]), "made a sub");
  assert.equal(r.result, "done");
  if (r.result !== "done") throw new Error();
  const ours = r.live.state;
  const id = r.edit!;
  assert.equal(hasPageEdit(ours, id), true);
  // A display that heard of it keeps it through its own changes, its subs and its Undo.
  const heard = display("d_phone");
  heard.act((x) => addPoints(x, "us", 2, at(61)));
  assert.equal(hasPageEdit(server.live!.state, id), true, "a basket on top of it keeps it");
  heard.act((x) => undoLast(x, at(62)));
  assert.equal(hasPageEdit(server.live!.state, id), true, "an Undo on purpose doesn't count as losing it");
  // The iPad never heard of it (it wasn't looking): its +3 saves a copy without it, even though the sub before is in that copy's Undo.
  begin();
  const ipad = display("d_ipad");
  const r2 = await edit(started, at(60), (x, t) => manualSub(x, t, ["6", "7", "3", "4", "5"]), "made a sub");
  if (r2.result !== "done") throw new Error();
  const undone = await edit(r2.live.state, at(61), undoLast, "undid the last lineup change");
  if (undone.result !== "done") throw new Error();
  ipad.state = r2.live.state; // it saw the sub, not the Undo
  ipad.act((x) => addPoints(x, "us", 3, at(62)));
  assert.equal(hasPageEdit(server.live!.state, undone.edit!), false, "the page's Undo is noticed as lost");
  assert.equal(hasPageEdit(server.live!.state, r2.edit!), true, "the sub before it isn't");
  // The display's Undo on "Your change replaced …": the page's lineup goes back, its +3 stays, and the page sees its change again.
  const back = putBackReplaced(ipad.state, undone.live.state, "page_x", at(63));
  assert.deepEqual(onCourtIds(back).sort(), onCourtIds(undone.live.state).sort(), "the page's lineup is back");
  assert.equal(back.score?.us, 3, "the display's basket stays");
  assert.equal(hasPageEdit(back, undone.edit!), true);
  assert.deepEqual(undoLast(back, at(64)).queues, ipad.state.queues, "and Undo steps back over it");
  assert.equal(putBackReplaced(ipad.state, undone.live.state, "d_phone", at(63)), undone.live.state, "another display's change comes back whole, as before");
  // A page Manual sub mid-shift keeps the plan (an early sub changes only the rest of the shift), and still does once put back.
  {
    const mid = settle(started, at(90));
    const plannedNext = onCourtIds(makeSub(mid, at(90))).sort();
    const early = ids.find((id) => plannedNext.includes(id) && !onCourtIds(mid).includes(id))!;
    const leaving = onCourtIds(mid).find((id) => !plannedNext.includes(id))!;
    const sub = manualSub(mid, at(90), onCourtIds(mid).map((id) => (id === leaving ? early : id)));
    assert.ok(sub.planned, "the plan is kept");
    const scored = addPoints(mid, "us", 2, at(91)); // a display that never heard of the sub
    const back = putBackReplaced(scored, sub, "page_x", at(92));
    assert.deepEqual(back.planned, sub.planned, "putting it back keeps the plan too");
    assert.deepEqual(onCourtIds(makeSub(back, at(93))).sort(), plannedNext, "so the next sub is still the plan's five");
    assert.equal(back.score?.us, 2);
  }
  console.log("basketball-live-edit put back: ok");
}

// After the game: fix who was on court in a past stretch; minutes, plus/minus and starters follow, and it can be put back.
{
  const { pastStretches, fixStretch, trackStints } = await import("../src/lib/basketball-live.ts");
  let g = trackStints(started);
  g = trackStints(addPoints(settle(g, at(100)), "us", 2, at(100)));
  g = trackStints(makeSub(g, at(300)));
  g = trackStints(addPoints(settle(g, at(400)), "them", 3, at(400)));
  g = { ...settle(g, at(600)), runningSince: null, phase: "final" as const };
  const stretches = pastStretches(g);
  assert.deepEqual(stretches.map((x) => [x.from, x.to]), [[0, 300], [300, 2400]], "at the final the last stretch runs to the end of the game");
  const total = (x: LiveState) => Object.values(x.playedSec).reduce((a, b) => a + b, 0);
  const first = stretches[0];
  const swapIn = ids.find((id) => !first.on.includes(id))!;
  const five = [...first.on.slice(1), swapIn];
  const fixed = fixStretch(g, first.from, first.to, five);
  assert.equal(Math.round(total(fixed)), Math.round(total(g)), "same total minutes, just moved");
  assert.equal(Math.round(fixed.playedSec[swapIn] - (g.playedSec[swapIn] ?? 0)), 300, "the player who really played gets the stretch");
  assert.equal(Math.round(g.playedSec[first.on[0]] - fixed.playedSec[first.on[0]]), 300, "the one who didn't loses it");
  assert.deepEqual(fixed.scoreLog![0].on, [...five].sort(), "the basket in that stretch counts for the real five");
  assert.deepEqual(fixed.scoreLog![1].on, g.scoreLog![1].on, "a basket in another stretch doesn't change");
  assert.deepEqual(fixed.starterIds, [...five].sort(), "and they started");
  assert.deepEqual(pastStretches(fixed).map((x) => x.on), [[...five].sort(), stretches[1].on]);
  const back = fixStretch(fixed, first.from, first.to, first.on);
  for (const id of ids) assert.equal(Math.round(back.playedSec[id] ?? 0), Math.round(g.playedSec[id] ?? 0));
  assert.deepEqual(pastStretches(back), stretches, "fixing it back puts everything back");

  // Saved from the game page: on the ended game, the court display follows, and the score stays.
  begin(g);
  const d = display("d_ipad");
  const fix = (seen: LiveState) => editLiveGame({ gameId: 7, seenKey: fixKey(seen), keyOf: fixKey, change: (s) => fixStretch(s, first.from, first.to, five), describe: "fixed who played when", name: "AJ", now: () => at(700) });
  const r = await fix(g);
  assert.equal(r.result, "done");
  d.look();
  assert.deepEqual(pastStretches(d.state).map((x) => x.on), [[...five].sort(), stretches[1].on]);
  assert.deepEqual(d.state.score, g.score);
  // Someone else fixed it first: nothing saved on top, the page looks again.
  const other = ids.find((id) => !first.on.includes(id) && id !== swapIn)!;
  d.act((s) => fixStretch(s, stretches[1].from, stretches[1].to, [...stretches[1].on.slice(1), other]));
  assert.equal((await fix(g)).result, "moved");
  console.log("basketball-live-edit fix after: ok");
}

// The game page never shows an older copy over a newer one it just saved (a look that was already out lands late).
{
  const copy = (version: number, updatedAt: string) => ({ version, updatedAt, state: started, clockDevice: "d", updatedBy: "d", updatedByName: null });
  assert.equal(newerLive(copy(5, "2026-12-05T10:00:05Z"), copy(4, "2026-12-05T10:00:04Z"))!.version, 5, "the late older look is ignored");
  assert.equal(newerLive(copy(5, "2026-12-05T10:00:05Z"), copy(6, "2026-12-05T10:00:06Z"))!.version, 6);
  assert.equal(newerLive(copy(9, "2026-12-05T10:00:05Z"), copy(1, "2026-12-05T10:05:00Z"))!.version, 1, "a game reset on the court display starts over, and is taken");
  assert.equal(newerLive(copy(5, "2026-12-05T10:00:05Z"), null), null);
  console.log("basketball-live-edit no older copy: ok");
}
