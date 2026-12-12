import assert from "node:assert/strict";
import { buildRotation, DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import { evenShare, startingEntries } from "../src/lib/basketball-who-played.ts";

const GAME = 40 * 60;
const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const total = (entries: Record<number, { on: boolean; sec: number }>) => Object.values(entries).reduce((sum, e) => sum + (e.on ? e.sec : 0), 0);

// ── An even share, in whole minutes, never more than the game ────────────
assert.equal(evenShare(GAME, 10), 20 * 60);
assert.equal(evenShare(GAME, 8), 25 * 60);
assert.equal(evenShare(GAME, 9), 22 * 60, "22:13 rounds down to the minute");
assert.equal(evenShare(GAME, 5), GAME);
assert.equal(evenShare(GAME, 3), GAME, "fewer than five: everyone plays the whole game");
assert.equal(evenShare(GAME, 0), 0);

// ── No lineup saved: everyone ticked, split evenly, nobody starred ───────
{
  const entries = startingEntries({ playerIds: ids, gameSec: GAME, saved: null, lineup: null, rotation: null });
  assert.ok(ids.every((id) => entries[id].on && entries[id].sec === 20 * 60 && !entries[id].started));
  assert.equal(total(entries), 5 * GAME);
  const nine = startingEntries({ playerIds: ids.slice(0, 9), gameSec: GAME, saved: null, lineup: null, rotation: null });
  assert.ok(total(nine) <= 5 * GAME, "never more than five players' worth");
}

// ── A saved lineup: the plan's minutes, its starters, players out unticked ─
{
  const players: BasketballPlayer[] = ids.map((id) => ({ id: String(id), name: `P${id}`, role: id <= 4 ? "guard" : "front" }));
  const rotation = buildRotation({ players, settings: DEFAULT_BASKETBALL_SETTINGS, absentIds: ["4"] });
  const entries = startingEntries({ playerIds: ids, gameSec: GAME, saved: null, lineup: { absentIds: [4] }, rotation });
  assert.deepEqual(entries[4], { on: false, sec: 0, started: false }, "marked out: unticked");
  for (const m of rotation.minutes) assert.equal(entries[Number(m.id)].sec, m.minutes * 60);
  assert.deepEqual(ids.filter((id) => entries[id].started), [1, 2, 5, 6, 7], "the plan's starting five");
  assert.equal(total(entries), (40 - 2.5) * 5 * 60, "the closing flex is left to hand out");
}

// ── Editing: what was entered before, and nothing else ───────────────────
{
  const saved = [
    { playerId: 1, started: true, seconds: 30 * 60 },
    { playerId: 2, started: false, seconds: 10 * 60 },
    { playerId: 99, started: false, seconds: 5 * 60 }, // no longer on the roster
  ];
  const players: BasketballPlayer[] = ids.map((id) => ({ id: String(id), name: `P${id}`, role: "guard" }));
  const rotation = buildRotation({ players, settings: DEFAULT_BASKETBALL_SETTINGS });
  const entries = startingEntries({ playerIds: ids, gameSec: GAME, saved, lineup: { absentIds: [] }, rotation });
  assert.deepEqual(entries[1], { on: true, sec: 30 * 60, started: true });
  assert.deepEqual(entries[2], { on: true, sec: 10 * 60, started: false });
  assert.deepEqual(entries[3], { on: false, sec: 0, started: false }, "the plan isn't mixed in");
  assert.equal(entries[99], undefined);
}

console.log("basketball-who-played: all tests passed");
