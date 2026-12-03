import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  addFoul, applyRebalance, bench, makeSub, onCourtIds, planRebalance, putBack, setFlexIds, setNextFive, startClock, startState, swapPlayers, takeOut, undoLast,
  type LiveState,
} from "../src/lib/basketball-live.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const all: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const late = all[0];
const settings = { ...DEFAULT_BASKETBALL_SETTINGS, subSize: 2, shiftMinutes: 2.5, flexShifts: 0 };
const plan = Array.from({ length: 16 }, (_, i) => (i % 2 ? ["g4", "g2", "f4", "f5", "f6"] : ["g2", "g3", "f1", "f2", "f3"]));
const available = (s: LiveState) => s.players.filter((p) => !s.outIds.includes(p.id)).map((p) => p.id);

/** Everyone in the game's roster is in a queue or out: never both, never neither. */
function nobodyLost(s: LiveState, label: string) {
  const q = s.queues.flat();
  assert.equal(new Set(q).size, q.length, `${label}: someone is in twice`);
  for (const p of s.players) assert.notEqual(q.includes(p.id), s.outIds.includes(p.id), `${label}: ${p.id}`);
  assert.ok(q.every((id) => s.players.some((p) => p.id === id)), `${label}: unknown player`);
}

for (const [label, over] of [["rotation", {}], ["coach's own plan", { customShifts: plan }]] as const) {
  // A late arrival added by mistake: Undo forgets them, and they can be added again.
  const start = startClock(startState({ players: all, settings, absentIds: ["g1"], ...over }), 0);
  const added = putBack(start, 60_000, late);
  assert.ok(available(added).includes("g1"));
  const undone = undoLast(added, 61_000);
  nobodyLost(undone, label);
  assert.ok(!undone.players.some((p) => p.id === "g1"));
  assert.ok(!("g1" in undone.playedSec));
  assert.deepEqual(undone.queues, start.queues);
  const rebalance = planRebalance(undone, minuteTargets(available(undone), 2400), DEFAULT_REBALANCE_RULES);
  assert.ok(!rebalance.shifts.some((five) => five.includes("g1")), `${label}: an absent player was planned in`);
  let next = applyRebalance(undone, 62_000, rebalance);
  for (let i = 1; i <= 6; i++) {
    next = makeSub(next, 62_000 + i * 150_000);
    assert.ok(!onCourtIds(next).includes("g1"));
  }
  nobodyLost(putBack(undone, 70_000, late), `${label}: added again`);

  // Picks that named them don't bring them back.
  const picked = undoLast(setFlexIds(added, ["g1", "g2", "f1", "f2", "f3"]) as LiveState, 61_000);
  assert.ok(!picked.flexIds?.includes("g1"));
  const five = [...onCourtIds(added).filter((id) => id !== "g2"), "g1"];
  assert.ok(!onCourtIds(makeSub(undoLast(setNextFive(added, five), 61_000), 150_000)).includes("g1"));

  // Once they've played or fouled, undoing everything leaves them out with it kept.
  let played = swapPlayers(added, 60_000, "g2", "g1");
  assert.ok(onCourtIds(played).includes("g1"));
  played = undoLast(undoLast(played, 120_000), 121_000);
  nobodyLost(played, label);
  assert.deepEqual([played.outIds, Math.round(played.playedSec.g1)], [["g1"], 60]);
  const fouled = undoLast(addFoul(added, 60_000, "g1", 1), 61_000);
  if (fouled.fouls?.g1) assert.ok(fouled.outIds.includes("g1"));
  nobodyLost(fouled, label);

  // Taken out, put back, Undo: out again. Undo once more: back in.
  const full = startClock(startState({ players: all, settings, ...over }), 0);
  const out = takeOut(full, 10_000, "g2");
  const back = undoLast(putBack(out, 20_000, all[1]), 21_000);
  nobodyLost(back, label);
  assert.deepEqual(back.outIds, ["g2"]);
  const restored = undoLast(back, 22_000);
  nobodyLost(restored, label);
  assert.deepEqual([restored.outIds, restored.queues], [[], full.queues]);
  // The same for someone who was out before playing at all.
  const sitting = bench(full)[0];
  const sat = undoLast(putBack(takeOut(full, 10_000, sitting), 20_000, all.find((p) => p.id === sitting)!), 21_000);
  nobodyLost(sat, label);
  assert.deepEqual(sat.outIds, [sitting]);

  // A game already under way when the app updates has older Undo steps.
  const old = { ...added, undo: added.undo.map(({ outIds: _, ...l }) => l) };
  nobodyLost(undoLast(old, 61_000), `${label}: older undo step`);
}

// Random games: whatever is done and undone, nobody is lost and five are on.
let seed = 7;
const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
for (let g = 0; g < 400; g++) {
  let s = startClock(startState({ players: all, settings, absentIds: ["g1"], ...(g % 2 ? { customShifts: plan } : {}) }), 0);
  for (let i = 0, t = 0; i < 25; i++) {
    t += 1000 * (1 + rnd(40));
    const move = rnd(6);
    if (move === 0) s = makeSub(s, t);
    else if (move === 1) s = swapPlayers(s, t, onCourtIds(s)[rnd(onCourtIds(s).length)], bench(s)[rnd(bench(s).length)] ?? "g2");
    else if (move === 2 && bench(s).length > 2) s = takeOut(s, t, bench(s)[0]);
    else if (move === 3) {
      const who = s.outIds[0] ?? (s.players.some((p) => p.id === "g1") ? null : "g1");
      if (who) s = putBack(s, t, all.find((p) => p.id === who)!);
    } else s = undoLast(s, t);
    nobodyLost(s, `game ${g}, step ${i}`);
  }
}

console.log("basketball-undo: all checks passed");
