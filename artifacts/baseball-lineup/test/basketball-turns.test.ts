// Which spots sub next with the coach's fives (basketball-turns.ts), and the live game keeping to it
// through whatever a coach does in a game: made-up games played at random (the same ones every run).
import assert from "node:assert/strict";
import { fivesOrder, homeSpots, type Fives } from "../src/lib/basketball-fives.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type RotationInput } from "../src/lib/basketball-rotation.ts";
import {
  bench, courtSpots, currentShift, makeSub, manualSub, moveOnCourt, nextSubPairs, nudgeClock, onCourtIds, projectMinutes, putBack, setFlexMinutes,
  setNextFive, setSubSize, settle, skipSub, startClock, startState, swapPlayers, takeOut, trackStints, undoLast, withLineupFrom, type LiveState,
} from "../src/lib/basketball-live.ts";
import { planTurns } from "../src/lib/basketball-turns.ts";

const fivesOf = (n: number): Fives => {
  const open = [3, 2, 4, 1, 0].slice(0, Math.max(0, 10 - n));
  return { first: ["A1", "A2", "A3", "A4", "A5"], second: ["B1", "B2", "B3", "B4", "B5"].map((id, k) => (open.includes(k) ? null : id)), extras: Array.from({ length: Math.max(0, n - 10) }, (_, i) => `E${i + 1}`) };
};
const playersOf = (f: Fives): BasketballPlayer[] =>
  fivesOrder(f).map((id) => ({ id, name: id, role: (id[0] === "E" ? Number(id[1]) % 2 : Number(id[1]) <= 2) ? "guard" : "front" }));
const inputOf = (n: number, over: Partial<BasketballSettings> = {}): RotationInput => {
  const f = fivesOf(n);
  return { players: playersOf(f), order: fivesOrder(f), homes: homeSpots(f), settings: { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 2, groupLayout: "guards-front", ...over } };
};
const spots = (s: LiveState) => Object.fromEntries(courtSpots(s).map((x) => [x.id, x.spot]));
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));

// Some games are too short for one sub at a time to come out even: 9 subs can't bring on ten benched players.
{
  const { minutes } = buildRotation(inputOf(15, { shiftMinutes: 4, flexShifts: 0, subSize: 1 }));
  assert.equal(minutes.filter((m) => m.minutes === 0).length, 1);
}
// The same lineup gives the same plan, and asking again doesn't change it.
{
  const input = { on: ["a", "b", "c", "d", "e"], bench: ["f", "g"], homes: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 1 }, starters: ["a", "b", "c", "d", "e"], spotGroups: ["g", "g", "f", "f", "f"], groupOf: { g: "f" }, lengths: Array(16).fill(2.5), size: 1 };
  assert.deepEqual(planTurns(input), planTurns(JSON.parse(JSON.stringify(input))));
}
// Changing subs at a time mid-game still ends with everyone close.
for (const n of [9, 10, 12]) {
  let s = trackStints(startClock(startState(inputOf(n, { flexShifts: 0, subSize: 3 })), 0));
  for (let i = 0; i < 4; i++) s = trackStints(makeSub(nudgeClock(settle({ ...s, runningSince: null }, 0), 0, -150), 0));
  s = setSubSize(s, 2);
  const min = Object.values(projectMinutes(s).sec).map((x) => x / 60);
  assert.ok(Math.max(...min) - Math.min(...min) <= 5.01, `${n} here: ${min.join(" ")}`);
}
// A game in progress that started another way isn't given one.
{
  const { bySpot: _, turns: __, ...old } = startState(inputOf(10));
  const s = makeSub(startClock(reload(old as LiveState), 0), 0);
  assert.equal(s.turns, undefined);
}

let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T,>(xs: T[]): T => xs[Math.floor(random() * xs.length)];
let steps = 0;
for (let game = 0; game < 60; game++) {
  const n = 6 + Math.floor(random() * 9);
  const input = inputOf(n, { subSize: 1 + Math.floor(random() * 4), flexShifts: Math.floor(random() * 2) });
  let s = trackStints(startClock(startState(input), 0));
  let done = `${n} here, ${input.settings.subSize} at a time`;
  for (let i = 0; i < 24 && s.phase !== "final"; i++) {
    if (s.phase === "halftime") s = startClock(s, 0);
    s = trackStints(nudgeClock(settle({ ...s, runningSince: null }, 0), 0, -Math.floor(random() * 150)));
    if (s.phase !== "live") continue;
    const on = onCourtIds(s);
    const off = bench(s);
    const act = pick(["sub", "sub", "sub", "sub", "out", "back", "swap", "trade", "manual", "next", "move", "size", "skip", "undo", "flex", "copy"]);
    const before = s;
    const was = spots(s);
    done += ` ${act}`;
    if (act === "sub") {
      const pairs = nextSubPairs(s);
      s = makeSub(s, 0);
      const now = spots(s);
      // What the screen said is what happens, spot by spot, and whoever stays on stays put.
      // (Not with the coach's own pick waiting: hand subs or someone going out after the pick can still differ.)
      if (!before.nextFive) for (const p of pairs) assert.equal(now[p.in], was[p.out], `${done}: ${p.in} for ${p.out}`);
      if (!before.nextFive) assert.deepEqual(onCourtIds(s).filter((id) => !on.includes(id)).sort(), pairs.map((p) => p.in).sort(), done);
      if (!before.nextFive) for (const id of on) if (now[id]) assert.equal(now[id], was[id], `${done}: ${id} moved`);
    }
    if (act === "out" && on.length + off.length > 5) { const id = pick([...on, ...off]); s = takeOut(s, 0, id); assert.ok(!onCourtIds(s).includes(id), done); }
    if (act === "back" && s.outIds.length) s = putBack(s, 0, s.players.find((p) => p.id === s.outIds[0])!);
    if (act === "swap" && off.length) s = swapPlayers(s, 0, pick(on), pick(off));
    if (act === "trade") s = swapPlayers(s, 0, on[0], on[1]);
    if (act === "manual" && off.length) s = manualSub(s, 0, [...on.slice(1), pick(off)]);
    if (act === "next" && off.length) s = setNextFive(s, [...on.slice(1), pick(off)]);
    if (act === "move") s = moveOnCourt(s, 0, courtSpots(s), on[0], pick([1, 2, 3, 4, 5]));
    if (act === "size") s = setSubSize(s, 1 + Math.floor(random() * 5));
    if (act === "skip") s = skipSub(s, 0);
    if (act === "flex") s = setFlexMinutes(s, pick([null, 2, 4]), 1);
    if (act === "copy") s = withLineupFrom(s, reload(s), 0);
    if (act === "undo") s = undoLast(s, 0);
    else if (s.undo.length > before.undo.length || (s.undo.length === 30 && s !== before && !["size", "flex", "next"].includes(act))) {
      // Undo is exactly the lineup and the plan before.
      const back = undoLast(s, 0);
      assert.deepEqual(spots(back), was, `${done}, undone`);
      if (before.turns && act !== "copy" && currentShift(before) <= before.subsMade) assert.deepEqual(back.turns, before.turns, `${done}, plan undone`);
    }
    s = trackStints(reload(s));
    const five = courtSpots(s).map((x) => x.spot);
    const here = s.players.length - s.outIds.length;
    assert.equal(onCourtIds(s).length, Math.min(5, here), done);
    assert.equal(new Set(five).size, five.length, `${done}: one player a spot`);
    assert.ok(!five.includes(null), done);
    assert.ok(!onCourtIds(s).some((id) => s.outIds.includes(id)), done);
    steps++;
  }
}
console.log(`basketball-turns: ok (${steps} steps)`);
