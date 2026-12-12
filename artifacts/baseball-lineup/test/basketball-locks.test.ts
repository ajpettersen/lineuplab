// Locked shifts: Rebalance leaves them exactly as set, counts their minutes,
// and reshuffles only the rest (before the game and during it).
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, groupsFor, type BasketballPlayer, type CourtSpot } from "../src/lib/basketball-rotation.ts";
import { DEFAULT_REBALANCE_RULES, rebalance, type RebalancePlayer } from "../src/lib/basketball-rebalance.ts";
import { cleanLocks, lockableShifts, periodLocked, plannedShifts, rebalancePlan, setPeriodLock, setShiftLock, shiftsOfPeriod } from "../src/lib/basketball-locks.ts";
import { applyRebalance, planRebalance, settle, startClock, startState, stopClock, takeOut, upcomingPlan } from "../src/lib/basketball-live.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const groups = groupsFor({ groupLayout: "guards-front", guardSpots: 2, frontSpots: 3 });
const wide = { ...DEFAULT_REBALANCE_RULES, maxOnSec: 9999, maxBenchSec: 9999 };

// Which shifts can be locked, one at a time or a period at a time.
{
  // Two 20-minute halves, 2.5-minute shifts, the last shift left to the coach: 15 planned shifts.
  const s = { ...DEFAULT_BASKETBALL_SETTINGS };
  assert.deepEqual(lockableShifts(s), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.deepEqual(shiftsOfPeriod(s, 1), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(shiftsOfPeriod(s, 2), [8, 9, 10, 11, 12, 13, 14], "the flex shift can't be locked");
  assert.deepEqual(shiftsOfPeriod(s, 3), []);
  assert.deepEqual(cleanLocks(s, [2, 0, 2, 15, 99, -1, 1.5, 1]), [0, 1, 2]);
  assert.deepEqual(cleanLocks(s, null), []);
  // "Lock in the first 3": three taps, or a whole half in one.
  let locks = setShiftLock(s, [], 0, true);
  locks = setShiftLock(s, locks, 1, true);
  locks = setShiftLock(s, locks, 2, true);
  assert.deepEqual(locks, [0, 1, 2]);
  assert.equal(periodLocked(s, locks, 1), false);
  locks = setPeriodLock(s, locks, 1, true);
  assert.deepEqual(locks, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(periodLocked(s, locks, 1), true);
  assert.equal(periodLocked(s, locks, 2), false);
  assert.equal(periodLocked(s, locks, 3), false);
  assert.deepEqual(setShiftLock(s, locks, 4, false), [0, 1, 2, 3, 5, 6, 7]);
  assert.deepEqual(setPeriodLock(s, [0, 1, 9], 1, false), [9]);
  // Quarters.
  const q = { ...s, periods: 4, halfMinutes: 8, shiftMinutes: 4, flexShifts: 0 };
  assert.deepEqual(shiftsOfPeriod(q, 3), [4, 5]);
}

const A = ["a", "b", "c", "d", "e"];
const F = ["f", "g", "h", "i", "j"];
const all = [...A, ...F];
const rp = (id: string, over: Partial<RebalancePlayer> = {}): RebalancePlayer => ({
  id, group: "ab".includes(id) || "fg".includes(id) ? "guard" : "front", playedSec: 0, targetSec: 960, on: false, stintSec: 0, ...over,
});
// Four 8-minute quarters, 4-minute shifts: 8 shifts, the first one under way.
const game = (locked: (string[] | null)[] | undefined, rules = wide) =>
  rebalance({ players: all.map((id) => rp(id, { on: A.includes(id) })), spotOrder: A, currentLeftSec: 240, shifts: Array(7).fill(240), groups, rules, locked }, (id) => id.toUpperCase());
const minutes = (r: ReturnType<typeof rebalance>) => Object.fromEntries(all.map((id) => [id, r.projectedSec.get(id)! / 60]));

// No locks: exactly the result without the option.
{
  assert.deepEqual(game(undefined), game([null, null, null, null, null, null, null]));
  assert.deepEqual(game(undefined), game([]));
  const even = minutes(game(undefined));
  for (const id of all) assert.equal(even[id], 16);
}

// The example from the proposal: three locked quarters give A–E 20 minutes and F–J 4.
{
  // Shifts 1–6 are Q1–Q3 (shift 1 is being played): A–E in five of them, F–J in one.
  const locked = [A, F, A, A, A, null, null]; // shifts 2–6 locked, 7–8 (Q4) free
  const r = game(locked);
  assert.deepEqual(r.shifts.slice(0, 5), [A, F, A, A, A], "locked shifts stay exactly as set, spots included");
  for (const five of r.shifts.slice(5)) assert.deepEqual([...five].sort(), F, "all of Q4 goes to the players who are behind");
  const m = minutes(r);
  for (const id of A) assert.equal(m[id], 20);
  for (const id of F) assert.equal(m[id], 12);
  const said = r.warnings.find((w) => w.startsWith("With the locked shifts"));
  assert.equal(said, "With the locked shifts, A, B, C, D and E end on 20 min and F, G, H, I and J on 12 min. Unlock a shift to even this out.");
  // The team's limits still count in the free shifts, and the locked stretch is said plainly when it breaks one.
  const strict = game(locked, DEFAULT_REBALANCE_RULES);
  assert.deepEqual(strict.shifts.slice(0, 5), [A, F, A, A, A]);
}

// A milder lock still comes out even, and nothing is said.
{
  const r = game([F, A, F, A, F, null, null]);
  const m = minutes(r);
  assert.ok(Math.max(...Object.values(m)) - Math.min(...Object.values(m)) <= 4, JSON.stringify(m));
  assert.ok(!r.warnings.some((w) => w.startsWith("With the locked shifts")));
}

// Locks later in the game are counted ahead of time: the free shifts before them go to the others.
{
  // Shifts 2–3 free, 4–7 locked to A–E, 8 free. A–E already have shift 1 and four more coming: 20 minutes.
  const r = game([null, null, A, A, A, A, null]);
  assert.deepEqual(r.shifts.slice(2, 6), [A, A, A, A]);
  for (const k of [0, 1, 6]) assert.deepEqual([...r.shifts[k]].sort(), F, `free shift ${k + 2} goes to F–J`);
  const m = minutes(r);
  for (const id of A) assert.equal(m[id], 20);
  for (const id of F) assert.equal(m[id], 12);
}

// The limits look across a lock: nobody is put on right before a locked stretch that would run them past the limit.
{
  // maxOn 8 min. Shift 2 is free; shifts 3–4 are locked with A–E on (8 minutes). A–E are on now.
  const rules = { ...DEFAULT_REBALANCE_RULES, maxOnSec: 480, maxBenchSec: 9999 };
  const r = rebalance({ players: all.map((id) => rp(id, { on: A.includes(id), stintSec: 0 })), spotOrder: A, currentLeftSec: 0, shifts: [240, 240, 240], groups, rules, locked: [null, A, A] });
  assert.deepEqual([...r.shifts[0]].sort(), F, "A–E rest before their locked eight minutes");
  assert.ok(!r.warnings.some((w) => /stays on past/.test(w)));
}

// A locked player who can't play: only that place is filled, and it's said.
{
  const players = all.filter((id) => id !== "c").map((id) => rp(id, { on: A.includes(id) }));
  const r = rebalance({ players, spotOrder: ["a", "b", "d", "e"], currentLeftSec: 240, shifts: [240, 240], groups, rules: wide, locked: [A, null] }, (id) => id.toUpperCase());
  const five = r.shifts[0];
  assert.equal(five.length, 5);
  assert.deepEqual([five[0], five[1], five[3], five[4]], ["a", "b", "d", "e"], "the other four keep their spots");
  assert.ok(F.includes(five[2]), "someone from the bench takes the open spot");
  assert.ok(["h", "i", "j"].includes(five[2]), "a front player for a front player");
  assert.deepEqual(r.warnings.filter((w) => /locked, but/.test(w)), [`Shift 1 is locked, but C can't play: ${five[2].toUpperCase()} takes that place.`]);
}

// With home spots the fill-in for a locked shift is the one nearest that spot.
{
  const home: Record<string, CourtSpot> = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 1, g: 2, h: 3, i: 4, j: 5 };
  const players = all.filter((id) => id !== "e").map((id) => rp(id, { on: A.includes(id), home: home[id] }));
  const r = rebalance({ players, spotOrder: ["a", "b", "c", "d"], currentLeftSec: 240, shifts: [240], groups, rules: wide, locked: [A] });
  assert.deepEqual(r.shifts[0], ["a", "b", "c", "d", "j"]);
}

// Before the game (Set Lineup): the starting five and the locked shifts are kept; the rest is evened out.
const roster: BasketballPlayer[] = [
  ...["g1", "g2", "g3", "g4"].map((id) => ({ id, name: id.toUpperCase(), role: "guard" })),
  ...["f1", "f2", "f3", "f4", "f5", "f6"].map((id) => ({ id, name: id.toUpperCase(), role: "front" })),
];
{
  // A team with no tags at all: 20-minute halves, 2.5-minute shifts, two at a time.
  const input = { players: roster, order: roster.map((p) => p.id), settings: { ...DEFAULT_BASKETBALL_SETTINGS } };
  const plan = plannedShifts(input);
  assert.equal(plan.length, 15);
  assert.deepEqual(plan[0], ["g1", "g2", "f1", "f2", "f3"]);
  for (const five of plan) assert.equal(new Set(five).size, 5);

  // Lock the first three shifts, then Rebalance.
  const r = rebalancePlan({ input, lockedShifts: [0, 1, 2], rules: DEFAULT_REBALANCE_RULES });
  assert.deepEqual(r.lockedShifts, [0, 1, 2]);
  assert.equal(r.shifts.length, 15);
  assert.deepEqual(r.shifts.slice(0, 3), plan.slice(0, 3), "the locked shifts are untouched");
  for (const five of r.shifts) assert.equal(new Set(five).size, 5);
  const sec = [...r.projectedSec.values()];
  assert.equal(sec.reduce((a, b) => a + b, 0), 15 * 150 * 5, "every planned minute is someone's");
  assert.ok(Math.max(...sec) - Math.min(...sec) <= 150, "within one shift of each other");
  // Two guards and three front players throughout, as the team's layout says.
  for (const five of r.shifts) assert.equal(five.filter((id) => id.startsWith("g")).length, 2);

  // Nothing locked: the starters still stay.
  const free = rebalancePlan({ input, lockedShifts: [], rules: DEFAULT_REBALANCE_RULES });
  assert.deepEqual(free.shifts[0], plan[0]);
  // Everything locked: the plan comes back as it was.
  const everything = rebalancePlan({ input, lockedShifts: lockableShifts(input.settings), rules: DEFAULT_REBALANCE_RULES });
  assert.deepEqual(everything.shifts, plan);
  // Locks on shifts that don't exist are dropped.
  assert.deepEqual(rebalancePlan({ input, lockedShifts: [1, 15, 40], rules: DEFAULT_REBALANCE_RULES }).lockedShifts, [1]);

  // The coach's own plan with the starters locked in for the whole first half: the second half makes up for it.
  const own = [...Array(8).fill(plan[0]), ...plan.slice(8)];
  const held = rebalancePlan({ input: { ...input, customShifts: own }, lockedShifts: [0, 1, 2, 3, 4, 5, 6, 7], rules: wide });
  assert.deepEqual(held.shifts.slice(0, 8), own.slice(0, 8));
  for (const five of held.shifts.slice(8)) assert.ok(!five.some((id) => plan[0].includes(id)), "the second half goes to the other five");
  // 20 minutes against 17.5: no further apart than an unlocked plan gets (15 shifts, 10 players), so nothing is said.
  for (const id of plan[0]) assert.equal(held.projectedSec.get(id), 20 * 60);
  assert.ok(!held.warnings.some((w) => w.startsWith("With the locked shifts")), held.warnings.join(" | "));
  // Locked on for 11 of the 15: now it can't be evened, and it says so.
  const long = rebalancePlan({ input: { ...input, customShifts: [...Array(11).fill(plan[0]), ...plan.slice(11)] }, lockedShifts: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rules: wide });
  assert.ok(long.warnings.some((w) => w.startsWith("With the locked shifts, G1, G2, F1, F2 and F3 end on 27.5 min and G3, G4, F4, F5 and F6 on 10 min.")), long.warnings.join(" | "));
  // Shift numbers in the messages are the plan's own (shift 1 = the starting five).
  const short = rebalancePlan({ input: { ...input, absentIds: ["f6"], customShifts: plan }, lockedShifts: [1], rules: wide });
  const note = short.warnings.find((w) => /locked, but/.test(w));
  if (plan[1].includes("f6")) assert.match(note!, /^Shift 2 is locked, but F6 can't play/);
}

// During the game: a locked shift still to come is kept by Rebalance; what's played is played.
{
  const settings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 16, shiftMinutes: 4, subSize: 5, flexShifts: 0 };
  const one = ["g1", "g2", "f1", "f2", "f3"];
  const two = ["g3", "g4", "f4", "f5", "f6"];
  const odd = ["g1", "g3", "f1", "f4", "f6"];
  // 8 shifts; the coach locked shifts 3 and 6 (numbers 2 and 5) to an unusual five.
  const customShifts = [one, two, odd, two, one, odd, one, two];
  const begin = (lockedShifts?: number[]) =>
    stopClock(settle(startClock(startState({ players: roster, order: roster.map((p) => p.id), settings, customShifts, ...(lockedShifts ? { lockedShifts } : {}) }), 0), 60_000), 60_000);
  const targets = minuteTargets(roster.map((p) => p.id), 32 * 60);
  const s = begin([2, 5]);
  assert.deepEqual(s.lockedShifts, [2, 5]);
  const plan = planRebalance(s, targets, wide);
  assert.equal(plan.firstShift, 1);
  assert.deepEqual(plan.shifts[1], odd, "shift 3 is locked");
  assert.deepEqual(plan.shifts[4], odd, "shift 6 is locked");
  // Applied, and rebalanced again later: still there.
  const after = applyRebalance(s, 60_000, plan);
  assert.deepEqual(after.lockedShifts, [2, 5]);
  assert.deepEqual(upcomingPlan(after).shifts[1], odd);
  assert.deepEqual(planRebalance(after, targets, wide).shifts[4], odd);
  // A locked player leaves the game: their place is filled, the rest of that five stays.
  const out = takeOut(after, 60_000, "f6");
  const again = planRebalance(out, targets, wide, (id) => id.toUpperCase());
  assert.deepEqual(again.shifts[1].slice(0, 4), odd.slice(0, 4));
  assert.ok(!again.shifts[1].includes("f6"));
  assert.equal(again.shifts[1].length, 5);
  // Without locks nothing is passed on, and the plan is free to change those shifts.
  const free = begin();
  assert.equal(free.lockedShifts, undefined);
  assert.notDeepEqual(planRebalance(free, targets, wide).shifts[1], odd);
}

console.log("basketball-locks: ok");
