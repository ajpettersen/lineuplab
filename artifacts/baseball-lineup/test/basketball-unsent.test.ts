// "Does this device's game hold play the other one doesn't?" (lib/basketball-unsent.ts)
import assert from "node:assert/strict";
import { addPoints, nudgeClock, startClock, startState, stopClock, type LiveState } from "../src/lib/basketball-live.ts";
import { gameLabel, holdsMore } from "../src/lib/basketball-unsent.ts";

const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, role: i % 2 ? ("front" as const) : ("guard" as const) }));
const settings = { halfMinutes: 20, shiftMinutes: 5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front" as const };
const fresh = startState({ players, settings, order: players.map((p) => p.id) });
const T = 1_000_000;
/** Started at T, the clock run down `sec` seconds, stopped. */
const ran = (s: LiveState, sec: number) => stopClock(nudgeClock(s, T, -sec), T);
const started = stopClock(startClock(fresh, T), T);

// A game not started holds nothing.
assert.equal(holdsMore(fresh, started, T), false);
assert.equal(holdsMore(fresh, fresh, T), false);
// A game with any play against one not started.
assert.equal(holdsMore(started, fresh, T), true);
// The same game: no.
assert.equal(holdsMore(started, started, T), false);
// A follower's older copy of the same game (less clock run, fewer baskets): no.
const five = ran(started, 300);
const fiveScored = addPoints(five, "us", 2, T);
assert.equal(holdsMore(started, fiveScored, T), false);
assert.equal(holdsMore(five, fiveScored, T), false);
// More clock run: yes. A few seconds more (two clocks never agree exactly): no.
assert.equal(holdsMore(ran(started, 600), five, T), true);
assert.equal(holdsMore(ran(started, 305), five, T), false);
// A basket the other game doesn't have, with the clock the same: yes.
assert.equal(holdsMore(fiveScored, five, T), true);
// The same baskets, one more of the same kind at the same moment: counted, not just looked up.
assert.equal(holdsMore(addPoints(fiveScored, "us", 2, T), fiveScored, T), true);
// A later phase: a finished game against one just started elsewhere (the case that lost a real game).
let final = started;
for (let i = 0; i < 2; i++) {
  final = nudgeClock(final, T, -1200);
  final = stopClock(startClock(final, T), T);
}
const finished = { ...final, phase: "final" as const, runningSince: null };
assert.equal(holdsMore(finished, started, T), true);
assert.equal(holdsMore(started, finished, T), false);
// The other game's clock is running: its time is counted up to now before comparing.
const running = startClock(fresh, T);
assert.equal(holdsMore(ran(started, 200), running, T + 400_000), false, "theirs has run 400 s by now");
assert.equal(holdsMore(ran(started, 200), running, T + 10_000), true, "theirs has run only 10 s");

assert.equal(gameLabel(addPoints(addPoints(finished, "us", 20, T), "them", 22, T), T), "FINAL 20–22");
assert.equal(gameLabel(fiveScored, T), "1ST HALF 2–0");
assert.equal(gameLabel(fresh, T), "NOT STARTED 0–0");
console.log("basketball-unsent: ok");
