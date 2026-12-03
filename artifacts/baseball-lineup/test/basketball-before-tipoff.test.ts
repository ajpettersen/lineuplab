import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import {
  addFoul, addOppFoul, addPoints, addTimeout, bench, onCourtIds, setClock, startClock, startState, swapPlayers, trackStints, withLatestLineup, type LiveState,
} from "../src/lib/basketball-live.ts";

const players: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id, role: "guard" as const, position: null })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id, role: "front" as const })),
];
const settings = { ...DEFAULT_BASKETBALL_SETTINGS, subSize: 2, shiftMinutes: 2.5, flexShifts: 0 };
const ids = players.map((p) => p.id);
const before = () => startState({ players, settings, order: ids });
const after = () => startState({ players, settings, order: [...ids].reverse(), absentIds: ["g4"] });
const reload = (s: LiveState) => JSON.parse(JSON.stringify(trackStints(s))) as LiveState;
assert.notDeepEqual(onCourtIds(before()), onCourtIds(after()));

// Touched before tip-off, then Set Lineup changed: the new lineup, with the score and the rest kept.
let s = addPoints(before(), "us", 2, 0);
s = addOppFoul(addTimeout(addFoul(s, "g1", 1, 0), "us"), 1);
s = reload({ ...setClock(s, 0, 600), benchSide: "right" });
const fresh = withLatestLineup(s, after())!;
assert.deepEqual([onCourtIds(fresh), bench(fresh), fresh.players, fresh.settings], [onCourtIds(after()), bench(after()), after().players, after().settings]);
assert.deepEqual([fresh.score, fresh.fouls, fresh.teamFouls, fresh.oppFouls, fresh.timeouts, fresh.benchSide, fresh.clockSec],
  [s.score, s.fouls, s.teamFouls, s.oppFouls, s.timeouts, "right", 600]);
assert.deepEqual(fresh.scoreLog?.[0].on, onCourtIds(after()));
assert.equal(fresh.undo.length, 0, "Undo can't bring the old lineup back");

// It starts with that five, and after a tap and a reload it's settled.
assert.deepEqual(startClock(fresh, 0).starterIds, onCourtIds(after()));
const again = reload(addPoints(fresh, "us", 1, 0));
assert.equal(withLatestLineup(again, after()), again);

// A swap on the court display stays while Set Lineup hasn't changed, and gives way when it has.
const swapped = reload(swapPlayers(before(), 0, onCourtIds(before())[0], bench(before())[0]));
assert.equal(withLatestLineup(swapped, before()), swapped);
assert.deepEqual(onCourtIds(withLatestLineup(swapped, after())!), onCourtIds(after()));

// Games saved by the version before this one don't say which lineup they came from.
const { from: _, ...old } = s;
assert.deepEqual(onCourtIds(withLatestLineup(old, after())!), onCourtIds(after()));
assert.deepEqual(withLatestLineup(old, after())!.score, s.score);

// A new period length applies unless the clock was set by hand.
const short = startState({ players, settings: { ...settings, halfMinutes: 16 }, order: ids });
assert.equal(withLatestLineup(reload(addPoints(before(), "us", 2, 0)), short)!.clockSec, 16 * 60);

// Once the game has started, Set Lineup never changes it, old version or new.
for (const g of [startClock(s, 0), startClock(old, 0)]) {
  for (const phase of ["live", "halftime", "final"] as const) {
    const started = { ...g, phase };
    assert.equal(withLatestLineup(started, after()), started);
  }
}

// Nothing saved, or the lineup hasn't loaded (no signal): leave it be.
assert.equal(withLatestLineup(null, after()), null);
assert.equal(withLatestLineup(s, null), s);

console.log("basketball-before-tipoff: all checks passed");
