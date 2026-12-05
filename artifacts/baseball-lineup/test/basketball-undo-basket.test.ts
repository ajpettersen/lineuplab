// Undo for baskets: one tap takes back the newest one still standing, and only that.
import assert from "node:assert/strict";
import { describeChange } from "../src/lib/basketball-live-sync.ts";
import { addFoul, addPoints, baskets, lastBasket, makeSub, nudgeClock, playerPoints, setScorer, settle, startClock, startState, stopClock, undoLast, undoLastBasket, type LiveState } from "../src/lib/basketball-live.ts";
import { lineupStats, type GameLog } from "../src/lib/basketball-lineups.ts";
import type { BasketballPlayer } from "../src/lib/basketball-rotation.ts";

const players: BasketballPlayer[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? "front" : "guard" }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 5, groupLayout: "guards-front" as const };
const start = stopClock(startClock(startState({ players, settings, order: players.map((p) => p.id) }), 0), 0);
const score = (s: LiveState, team: "us" | "them", pts: number, by?: string) => {
  const x = addPoints(s, team, pts, 0);
  return by ? setScorer(x, lastBasket(x)!.id, by) : x;
};
const plusMinus = (s: LiveState) =>
  lineupStats([{ gameId: 1, date: "2026-01-01", opponent: "X", gameSec: 1200, events: [...(s.lineupLog ?? []).map((l) => ({ kind: "lineup" as const, ...l })), ...(s.scoreLog ?? [])] } as GameLog]);
const rest = ({ score: _, scoreLog: __, ...x }: LiveState) => x;

// Repeated undo, both teams, credited or not.
const steps = [start];
for (const [team, pts, by] of [["us", 2, "1"], ["them", 3], ["us", 1], ["us", 3, "2"]] as const) steps.push(score(steps.at(-1)!, team, pts, by));
let s = steps.at(-1)!;
for (let i = steps.length - 2; i >= 0; i--) {
  s = undoLastBasket(s);
  assert.deepEqual([s.score, playerPoints(s), baskets(s)], [steps[i].score ?? { us: 0, them: 0 }, playerPoints(steps[i]), baskets(steps[i])]);
  assert.deepEqual(rest(s), rest(start));
}
assert.equal(lastBasket(s), null);
assert.equal(undoLastBasket(s), s, "nothing left to take back");

// Undo, then score again: the new basket is its own one.
const again = score(undoLastBasket(steps[4]), "us", 2, "3");
assert.deepEqual([again.score, playerPoints(again)], [{ us: 5, them: 3 }, { "1": 2, "3": 2 }]);
assert.deepEqual(undoLastBasket(again).score, steps[3].score);
// After changing who scored, and after a minus tap made the 3 a 2.
const changed = setScorer(steps[4], lastBasket(steps[4])!.id, "5");
assert.deepEqual(playerPoints(undoLastBasket(changed)), { "1": 2 });
const two = addPoints(steps[4], "us", -1, 0);
assert.equal(lastBasket(two)!.pts, 2);
assert.deepEqual([undoLastBasket(two).score, baskets(undoLastBasket(two))], [steps[3].score, baskets(steps[3])]);

// Two devices: only the basket on the button goes.
const seen = lastBasket(steps[1])!;
const newer = undoLastBasket(steps[2], seen);
assert.deepEqual([newer.score, baskets(newer).map((b) => b.team)], [{ us: 0, them: 3 }, ["them"]]);
assert.equal(undoLastBasket(newer, seen), newer, "already taken back there");
const other = score(undoLastBasket(steps[1]), "us", 2, "4");
assert.equal(undoLastBasket(other, seen), other, "a new basket never takes an undone one's place");
const replaced = score(start, "them", 3);
assert.equal(undoLastBasket(replaced, seen), replaced, "a different basket in that place");

// The subs' Undo leaves the score alone; this leaves subs, fouls and the clock alone.
let g = score(start, "us", 2, "1");
g = addFoul(makeSub(nudgeClock(g, 0, -300), 0), "7", 1, 0);
assert.deepEqual(rest(undoLastBasket(g)), rest(g));
assert.deepEqual([undoLast(g, 0).score, undoLast(g, 0).scoreLog], [g.score, g.scoreLog]);
const subUndone = undoLast(undoLastBasket(g), 0);
assert.deepEqual(subUndone.score, { us: 0, them: 0 }, "undoing the sub doesn't bring the basket back");
// Plus/minus comes off the five it counted for, though others are on now.
const bare = addFoul(makeSub(nudgeClock(start, 0, -300), 0), "7", 1, 0);
assert.deepEqual(plusMinus(undoLastBasket(g)), plusMinus(bare));
assert.deepEqual(plusMinus(undoLastBasket(addPoints(score(bare, "us", 3), "us", -1, 0))), plusMinus(bare));

// With the clock running it keeps running; after a reload, at the half, and at the final.
const running = startClock(g, 1000);
assert.deepEqual(rest(undoLastBasket(running)), rest(running));
const end = settle(startClock(g, 0), 3_600_000);
assert.equal(end.phase, "halftime");
const final = settle(startClock(end, 0), 3_600_000);
assert.equal(final.phase, "final");
for (const at of [end, final]) {
  const x = undoLastBasket(JSON.parse(JSON.stringify(at)));
  assert.deepEqual([x.phase, x.score, playerPoints(x)], [at.phase, { us: 0, them: 0 }, {}]);
}

// Random games: any basket can go, and the others, their ids and the total stay right.
let seed = 7;
const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
for (let game = 0; game < 2000; game++) {
  let x = start;
  for (let i = 0; i < 25; i++) {
    const team = rnd(2) ? "us" : "them";
    const r = rnd(10);
    if (r < 6) x = score(x, team, 1 + rnd(3), team === "us" && rnd(2) ? String(1 + rnd(10)) : undefined);
    else if (r < 9) x = addPoints(x, team, -1 - rnd(2), 0);
    else {
      const all = baskets(x);
      const b = all[rnd(all.length || 1)];
      const before = x;
      x = undoLastBasket(x, b ?? null);
      assert.deepEqual(baskets(x), all.filter((y) => y !== b));
      if (!b) assert.equal(x, before);
    }
    for (const t of ["us", "them"] as const) {
      assert.equal(baskets(x).filter((b) => b.team === t).reduce((a, b) => a + b.pts, 0), x.score?.[t] ?? 0);
      assert.equal((x.scoreLog ?? []).filter((e) => e.team === t).reduce((a, e) => a + e.pts, 0), x.score?.[t] ?? 0);
    }
  }
}

// What the other coaches' devices say.
const say = (a: LiveState, b?: ReturnType<typeof lastBasket>) => describeChange(a, undoLastBasket(a, b ?? undefined), (id) => `P${id}`, "Farmington");
assert.deepEqual([say(steps[4]), say(steps[3]), say(steps[2]), say(two)], ["took back +3 P2", "took back +1 us", "took back Farmington +3", "took back +2 P2"]);
console.log("basketball-undo-basket: all checks passed");
