import assert from "node:assert/strict";
import { keepStoredStats } from "../src/lib/basketballStats";

const gameDate = new Date("2026-12-05T15:00:00Z");
const after = (min: number) => new Date(gameDate.getTime() + min * 60_000);
const starters = [1, 2, 3, 4, 5];
const run = (sec: number, starterIds = starters) => ({ starterIds, playedSec: Object.fromEntries(starterIds.map((id) => [id, sec])) });
const check = (o: Partial<Parameters<typeof keepStoredStats>[0]>) =>
  keepStoredStats({ completed: false, gameDate, stored: null, incoming: run(600), ageSec: 0, now: after(60), ...o });

// ── during the game ───────────────────────────────────────────────────
assert.equal(check({}), null, "first save");
assert.equal(check({ stored: { ...run(590), updatedAt: after(59) } }), null, "normal progress");
assert.equal(check({ stored: { ...run(660), updatedAt: after(59) } }), null, "time put back lowers it a little");
assert.equal(check({ stored: { ...run(2400), updatedAt: after(59) } }), "larger", "a run starting over");
assert.equal(check({ incoming: run(1500), ageSec: 1800, stored: { ...run(2400), updatedAt: after(59) } }), "newer", "old totals re-sent after another device saved more");
assert.equal(check({ incoming: run(2400), ageSec: 1800, stored: { ...run(1500), updatedAt: after(10) } }), null, "re-sent totals that are ahead");
assert.equal(check({ ageSec: null, stored: { ...run(590), updatedAt: after(59) } }), null, "older clients still save");

// ── after the final score ─────────────────────────────────────────────
const final = { completed: true, incoming: run(2400) };
assert.equal(check({ ...final, ageSec: 3600, now: after(120) }), null, "whole game offline, score logged first");
assert.equal(check({ ...final, ageSec: 5 * 24 * 3600, now: after(5 * 24 * 60 + 60) }), null, "connection back days later");
assert.equal(check({ ...final, ageSec: 1200, now: after(80), stored: { ...run(1200), updatedAt: after(30) } }), null, "the second half was offline");
assert.equal(check({ ...final, now: after(7 * 24 * 60) }), "final", "an old game's display reopened and run again");
assert.equal(check({ ...final, incoming: run(300), now: after(90), stored: { ...run(2400), updatedAt: after(60) } }), "final", "started again after the final");
assert.equal(check({ ...final, incoming: run(2500, [1, 2, 3, 4, 6]), now: after(90), stored: { ...run(2400), updatedAt: after(60) } }), "final", "a different five started");
assert.equal(check({ ...final, incoming: run(0) }), "final", "nothing played");
assert.equal(check({ ...final, ageSec: null }), "final", "older clients, as before");

console.log("basketball-stats: ok");
