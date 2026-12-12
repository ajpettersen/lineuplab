// Locking after the lineup is generated, changing one shift by hand, and what
// happens to locks when the lineup changes under them (lib/basketball-locks.ts).
import assert from "node:assert/strict";
import {
  DEFAULT_BASKETBALL_SETTINGS, buildRotation, spotsByShift, withLayoutRoles,
  type BasketballPlayer, type BasketballSettings, type RotationInput,
} from "../src/lib/basketball-rotation.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import {
  applyLockChanges, editShift, lineupPatch, lockChanges, lockPeriod, lockShift, planMinutes, planOf, planRows, plannedShifts,
  notesAdded, rebalanceLineup, shiftNotes, startWithFive, takeOwnPlan, withPlan,
} from "../src/lib/basketball-locks.ts";

import {
  applyRebalance, courtSpots, editAhead, livePlanRows, lockAhead, lockPeriodAhead, makeSub, manualSub, rebalanceSummary, takeOut, planRebalance, settle, shiftsAhead, startClock, startState, subDue, upcomingPlan,
} from "../src/lib/basketball-live.ts";
import { minuteTargets } from "../src/lib/basketball-targets.ts";

const guards: BasketballPlayer[] = ["1", "2", "3", "4"].map((id) => ({ id, name: `G${id}`, role: "guard", position: null }));
const fronts: BasketballPlayer[] = ["5", "6", "7", "8", "9", "10"].map((id) => ({ id, name: `F${id}`, role: "front" }));
const players = [...guards, ...fronts];
// AJ's game: 20-minute halves, 2.5-minute shifts, two at a time, the last shift left to the coach.
const settings: BasketballSettings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, subSize: 2, flexShifts: 1 };
const base: RotationInput = { players, settings, order: players.map((p) => p.id) };
const rules = DEFAULT_REBALANCE_RULES;
const spotsOf = (input: RotationInput) =>
  [...spotsByShift(buildRotation(input), withLayoutRoles(input.players, input.settings))].map(([k, m]) => [k, [...m]]);

// 1. The first lock pins the plan exactly as it was on screen: same five at the same spots in every shift.
{
  const shown = plannedShifts(base);
  assert.equal(shown.length, 15);
  const patch = lockShift({ input: base, shift: 3, locked: true });
  assert.deepEqual(patch.customShifts, shown);
  assert.deepEqual(patch.lockedShifts, [3]);
  assert.deepEqual(patch.handMoves, []);
  assert.equal(patch.planSource, "app", "the app's plan, pinned: not the coach's own sheet");
  const pinned = withPlan(base, patch);
  assert.deepEqual(plannedShifts(pinned), shown, "reading the pinned plan back gives the same plan");
  assert.deepEqual(spotsOf(pinned), spotsOf(base), "every player at the same spot in every shift");
  // A second lock, an unlock, a whole half: the plan itself stays the same, byte for byte.
  const more = lockShift({ input: pinned, shift: 5, locked: true });
  assert.equal(JSON.stringify(more.customShifts), JSON.stringify(patch.customShifts));
  assert.deepEqual(more.lockedShifts, [3, 5]);
  const half = lockPeriod({ input: withPlan(base, more), period: 1, locked: true });
  assert.deepEqual(half.lockedShifts, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(JSON.stringify(half.customShifts), JSON.stringify(patch.customShifts));
  const none = lockPeriod({ input: withPlan(base, half), period: 1, locked: false });
  // Everything unlocked again and the plan is just what the app generates: it isn't a saved plan any more, nothing is stored.
  assert.deepEqual(none, { customShifts: null, lockedShifts: [], handMoves: [], planSource: null });
  assert.deepEqual(lineupPatch(none), { customShifts: null, lockedShifts: [], handMoves: [], planSource: null });
  // But a plan Rebalance has changed stays as it is on screen when its last lock goes: unlocking never moves a player.
  const rebalanced = withPlan(base, rebalanceLineup({ input: withPlan(base, patch), rules }));
  const open = lockShift({ input: rebalanced, shift: 3, locked: false });
  assert.deepEqual(open.customShifts, plannedShifts(rebalanced));
  assert.deepEqual([open.lockedShifts, open.handMoves, open.planSource], [[], [], "app"]);
  // "Follow my own plan" on a pinned plan: it's the coach's sheet from then on, marks kept, and unlocking all of it keeps it.
  const mine = takeOwnPlan(pinned);
  assert.deepEqual(mine, { ...patch, planSource: "own" });
  const mineOpen = lockShift({ input: withPlan(base, mine), shift: 3, locked: false });
  assert.deepEqual([mineOpen.customShifts, mineOpen.planSource], [shown, "own"]);
  // The coach's own sheet stays the coach's own.
  const own = lockShift({ input: { ...base, customShifts: shown }, shift: 1, locked: true });
  assert.equal(own.planSource, "own");
  // The saved form: ids as numbers.
  assert.deepEqual(lineupPatch(patch).customShifts![0], shown[0].map(Number));
  assert.deepEqual(lineupPatch({ customShifts: null, lockedShifts: [1], handMoves: [{ shift: 1, playerId: "3" }], planSource: "app" }), { customShifts: null, lockedShifts: [], handMoves: [], planSource: null });
}

// 2. A hand move changes that shift only, locks it, and remembers who was placed.
{
  const shown = plannedShifts(base);
  const five = shown[4];
  const sitting = players.map((p) => p.id).filter((id) => !five.includes(id));
  // Two players in the five trade spots.
  const trade = editShift({ input: base, shift: 4, a: five[0], b: five[3] })!;
  assert.deepEqual(trade.customShifts![4], [five[3], five[1], five[2], five[0], five[4]]);
  assert.deepEqual(trade.customShifts!.filter((_, k) => k !== 4), shown.filter((_, k) => k !== 4), "no other shift changes");
  assert.deepEqual(trade.lockedShifts, [4], "a shift changed by hand locks");
  assert.deepEqual(trade.handMoves, [{ shift: 4, playerId: five[0] }, { shift: 4, playerId: five[3] }]);
  assert.equal(trade.planSource, "app");
  // A player sitting that shift takes a spot: the newcomer is remembered, the one who went off isn't.
  const bring = editShift({ input: base, shift: 4, a: five[2], b: sitting[0] })!;
  assert.deepEqual(bring.customShifts![4], [five[0], five[1], sitting[0], five[3], five[4]]);
  assert.deepEqual(bring.handMoves, [{ shift: 4, playerId: sitting[0] }]);
  assert.deepEqual(editShift({ input: base, shift: 4, a: sitting[0], b: five[2] })!.customShifts, bring.customShifts, "either way round");
  // Nothing to change.
  assert.equal(editShift({ input: base, shift: 4, a: five[0], b: five[0] }), null);
  assert.equal(editShift({ input: base, shift: 4, a: sitting[0], b: sitting[1] }), null, "two players sitting");
  assert.equal(editShift({ input: base, shift: 99, a: five[0], b: five[1] }), null);
  assert.equal(editShift({ input: base, shift: 0, a: shown[0][0], b: shown[0][1] }), null, "the starting five is set in the lineup, not here");
  assert.equal(editShift({ input: { ...base, absentIds: [sitting[0]] }, shift: 4, a: five[2], b: sitting[0] }), null, "someone who isn't here");
  // A second move in the same shift adds to it; the plan table shows the row as the coach's.
  const again = editShift({ input: withPlan(base, bring), shift: 4, a: five[0], b: five[1] })!;
  assert.deepEqual(again.handMoves.map((m) => m.playerId).sort(), [five[0], five[1], sitting[0]].sort());
  const row = planRows(withPlan(base, again))[4];
  assert.equal(row.locked, true);
  assert.equal(row.yours, true);
  assert.deepEqual([...row.handMoved].sort(), [five[0], five[1], sitting[0]].sort());
  // Unlocking changes only the lock: the five stays and still reads as the coach's, until Rebalance changes that shift.
  const freed = lockShift({ input: withPlan(base, again), shift: 4, locked: false });
  assert.deepEqual(freed.lockedShifts, []);
  assert.deepEqual(freed.handMoves, again.handMoves);
  assert.deepEqual(freed.customShifts, again.customShifts);
  assert.equal(planRows(withPlan(base, freed))[4].yours, true);
  const redone = rebalanceLineup({ input: withPlan(base, freed), rules });
  const stayed = JSON.stringify(redone.customShifts[4]) === JSON.stringify(again.customShifts![4]);
  assert.deepEqual(redone.handMoves, stayed ? again.handMoves : [], "the mark goes when Rebalance changes the shift");
  assert.equal(redone.summary.unlockedShifts, 14);
}

// 3. Rebalance works around the hand-changed shift and says what it did in one line.
{
  const shown = plannedShifts(base);
  const five = shown[4];
  const sitting = players.map((p) => p.id).filter((id) => !five.includes(id));
  const edited = editShift({ input: base, shift: 4, a: five[2], b: sitting[0] })!;
  const input = withPlan(base, edited);
  // Right after the move the minutes are off, and visible without a Rebalance.
  const before = planMinutes(base);
  const after = planMinutes(input);
  const sec = (list: typeof after, id: string) => list.find((m) => m.playerId === id)!.sec;
  assert.equal(sec(after, sitting[0]), sec(before, sitting[0]) + 150);
  assert.equal(sec(after, five[2]), sec(before, five[2]) - 150);
  assert.equal(after.reduce((n, m) => n + m.sec, 0), 15 * 150 * 5);
  assert.ok(after.every((m) => m.targetSec === 1125));
  const done = rebalanceLineup({ input, rules });
  assert.deepEqual(done.customShifts[0], shown[0], "the starting five stay");
  assert.deepEqual(done.customShifts[4], edited.customShifts![4], "the coach's shift is kept exactly");
  assert.deepEqual(done.lockedShifts, [4]);
  assert.deepEqual(done.handMoves, edited.handMoves);
  assert.equal(done.planSource, "app");
  const times = [...done.projectedSec.values()];
  assert.deepEqual(done.summary, { unlockedShifts: 13, changedShifts: done.customShifts.filter((x, k) => [...x].sort().join() !== [...edited.customShifts![k]].sort().join()).length, movedShifts: done.summary.movedShifts, minSec: Math.min(...times), maxSec: Math.max(...times) });
  assert.ok(done.summary.maxSec - done.summary.minSec <= 300, "minutes within two shifts of each other");
  assert.deepEqual(planMinutes(withPlan(base, done)).map((m) => m.sec), players.map((p) => done.projectedSec.get(p.id)), "planMinutes agrees with Rebalance");
}

// 4. The plan table: every shift with its clock, its five in spot order and who sits, longest-sitting first.
{
  const rows = planRows(base);
  assert.equal(rows.length, 16);
  assert.deepEqual([rows[0].period, rows[0].startClockSec, rows[0].minutes, rows[0].flex], [1, 1200, 2.5, false]);
  assert.deepEqual([rows[1].period, rows[1].startClockSec], [1, 1050]);
  assert.deepEqual([rows[8].period, rows[8].startClockSec], [2, 1200]);
  assert.deepEqual([rows[15].flex, rows[15].five.length, rows[15].locked], [true, 0, false]);
  const shown = plannedShifts(base);
  rows.slice(0, 15).forEach((r, k) => {
    assert.deepEqual(r.five.map((x) => x.playerId), shown[k]);
    assert.deepEqual(r.five.map((x) => x.spot), [1, 2, 3, 4, 5]);
    assert.deepEqual([...r.five.map((x) => x.playerId), ...r.sitting].sort(), players.map((p) => p.id).sort());
    assert.equal(r.locked || r.yours, false);
  });
  // Whoever has sat longest is first: nobody listed ahead has sat for less.
  const sat = new Map(players.map((p) => [p.id, 0]));
  rows.slice(0, 15).forEach((r) => {
    const waits = r.sitting.map((id) => sat.get(id)!);
    assert.deepEqual(waits, [...waits].sort((a, b) => b - a));
    for (const p of players) sat.set(p.id, r.sitting.includes(p.id) ? sat.get(p.id)! + 1 : 0);
  });
  // Someone away isn't on the table at all.
  assert.ok(planRows({ ...base, absentIds: ["9"] }).every((r) => !r.sitting.includes("9") && !r.five.some((x) => x.playerId === "9")));
}

// 5. Notes on a hand move: allowed, never blocked, said on that row.
{
  const shown = plannedShifts(base);
  // The rotating queues don't know the sit limit (6 front players, two at a time, sit 7.5 minutes): that is said, and only that.
  assert.ok(shiftNotes(base, rules).every((n) => n.kind === "sit-limit"));
  const loose = { ...rules, maxBenchSec: 9999 };
  assert.deepEqual(shiftNotes(base, loose), []);
  // A rebalanced plan is inside every limit, so it has no notes at all.
  const balanced = withPlan(base, rebalanceLineup({ input: base, rules }));
  assert.deepEqual(shiftNotes(balanced, rules), []);
  // A hand move lights up only what it brought in.
  assert.deepEqual(notesAdded(base, base, rules), []);
  // Never together.
  const pair = { ...loose, neverTogether: [[shown[4][0], shown[4][1]]] };
  const notes = shiftNotes(base, pair);
  assert.ok(notes.length > 0 && notes.every((n) => n.kind === "never-together"));
  assert.deepEqual(notes.find((n) => n.shift === 4)!.playerIds.sort(), [shown[4][0], shown[4][1]].sort());
  assert.match(notes.find((n) => n.shift === 4)!.text, /together \(never-together rule\)\.$/);
  // At least one.
  const one = { ...loose, atLeastOne: [{ label: "ball-handler", ids: ["1"] }] };
  const missing = shiftNotes(base, one).filter((n) => n.kind === "at-least-one");
  assert.deepEqual(missing.map((n) => n.shift), planRows(base).filter((r) => !r.flex && !r.five.some((x) => x.playerId === "1")).map((r) => r.shift));
  assert.equal(missing[0].text, "No ball-handler on court.");
  // A player kept on by hand past the on-court limit: said once, at the shift where it is passed.
  let input = base;
  const star = shown[0][0];
  for (let k = 1; k <= 5; k++) {
    const five = plannedShifts(input)[k];
    if (!five.includes(star)) input = withPlan(input, editShift({ input, shift: k, a: five[0], b: star })!);
  }
  const long = shiftNotes(input, rules).filter((n) => n.kind === "on-court-limit" && n.playerIds[0] === star);
  assert.deepEqual(long.map((n) => n.shift), [3], "8 minutes is passed in the fourth shift (10 minutes on)");
  assert.equal(long[0].text, `G${star} is on for more than 8 min in a row.`);
  assert.ok(notesAdded(base, input, rules).some((n) => n.kind === "on-court-limit" && n.playerIds[0] === star));
  assert.ok(notesAdded(base, input, rules).length < shiftNotes(input, rules).length, "what was there before isn't new");
  // Home spots: flagged where the app's plan is out of range, never for a player the coach placed.
  const homes = players.map((p) => (p.id === "1" ? { ...p, position: "1" as const } : p));
  const withHome: RotationInput = { ...base, players: homes };
  const k = plannedShifts(withHome).findIndex((five, i) => i > 0 && five.includes("1"));
  const five = plannedShifts(withHome)[k];
  const moved = editShift({ input: withHome, shift: k, a: "1", b: five[4] })!;
  assert.equal(moved.customShifts![k][4], "1", "the 1 at the 5, by the coach");
  assert.deepEqual(shiftNotes(withPlan(withHome, moved), rules).filter((n) => n.kind === "home-spot"), []);
  const unmarked = withPlan(withHome, { ...moved, handMoves: [] });
  assert.deepEqual(shiftNotes(unmarked, rules).filter((n) => n.kind === "home-spot").map((n) => [n.shift, n.playerIds, n.text]), [[k, ["1"], "G1 (a 1) plays the 5."]]);
  // Under the minimum: about the whole plan.
  let thin = base;
  for (let i = 1; i < 15; i++) {
    const row = plannedShifts(thin)[i];
    if (row.includes("10")) thin = withPlan(thin, editShift({ input: thin, shift: i, a: "10", b: players.map((p) => p.id).find((id) => !row.includes(id))! })!);
  }
  const low = shiftNotes(thin, rules).filter((n) => n.kind === "minimum-minutes");
  assert.deepEqual(low.map((n) => [n.shift, n.playerIds]), [[null, ["10"]]]);
}

// 6. Any five to start, whatever their groups: the first shift is the coach's and the rest is built around it.
{
  const five = ["1", "2", "3", "5", "6"]; // three guards: the third at a front spot
  const start = startWithFive({ input: base, five, rules })!;
  assert.deepEqual(start.customShifts[0], five);
  assert.equal(start.planSource, "app");
  assert.equal(start.customShifts.length, 15);
  assert.ok(start.customShifts.every((x) => new Set(x).size === 5));
  assert.deepEqual(start.handMoves, [{ shift: 0, playerId: "3" }, { shift: 0, playerId: "5" }, { shift: 0, playerId: "6" }]);
  assert.ok(start.summary.maxSec - start.summary.minSec <= 300);
  assert.equal(planRows(withPlan(base, start))[0].yours, true);
  assert.equal(startWithFive({ input: base, five: ["1", "2", "3", "5"], rules }), null);
  assert.equal(startWithFive({ input: base, five: ["1", "1", "3", "5", "6"], rules }), null);
  assert.equal(startWithFive({ input: { ...base, absentIds: ["6"] }, five, rules }), null);
}

// 7. When the lineup changes under the locks: what would happen, before anything is saved.
{
  const shown = plannedShifts(base);
  let input = withPlan(base, lockPeriod({ input: base, period: 1, locked: true }));
  const sitting = players.map((p) => p.id).filter((id) => !shown[10].includes(id));
  input = withPlan(input, editShift({ input, shift: 10, a: shown[10][0], b: sitting[0] })!);
  const saved = planOf(input);
  assert.deepEqual(saved.lockedShifts, [0, 1, 2, 3, 4, 5, 6, 7, 10]);

  // Subs at a time: every lock is kept, nothing filled, and asking changes nothing.
  const subs = { ...input, settings: { ...settings, subSize: 3 } };
  const frozen = JSON.stringify(input);
  assert.deepEqual(lockChanges({ before: input, after: subs, rules }), { kept: saved.lockedShifts, filled: [], dropped: [], needsCoach: [], handMovesLost: 0, startingFiveKept: true, timingChanged: false });
  assert.equal(JSON.stringify(input), frozen);
  const kept = applyLockChanges({ before: input, after: subs, rules });
  for (const k of saved.lockedShifts) assert.deepEqual(kept.customShifts![k], saved.customShifts[k]);
  assert.deepEqual(kept.handMoves, saved.handMoves);
  assert.equal(kept.planSource, "app");

  // A player in locked shifts is away: those shifts keep their other four; the place is filled and named.
  const away = saved.customShifts[5].find((id) => !saved.customShifts[0].includes(id))!;
  const gone = { ...input, absentIds: [away] };
  const change = lockChanges({ before: input, after: gone, rules });
  const lockedWith = saved.lockedShifts.filter((k) => saved.customShifts[k].includes(away));
  assert.deepEqual(change.kept, saved.lockedShifts, "no lock is dropped");
  assert.deepEqual(change.filled.map((f) => f.shift), lockedWith);
  assert.ok(change.filled.every((f) => f.outId === away && f.inId !== away));
  assert.equal(change.startingFiveKept, true);
  const filled = applyLockChanges({ before: input, after: gone, rules });
  for (const f of change.filled) {
    const was = saved.customShifts[f.shift];
    assert.deepEqual(filled.customShifts![f.shift], was.map((id) => (id === away ? f.inId : id)), "the other four keep their spots");
    assert.ok(filled.warnings.some((w) => w.startsWith(`Shift ${f.shift + 1} is locked, but `) && w.includes(`can't play`)));
  }
  assert.ok(filled.customShifts!.every((x) => !x.includes(away)));
  assert.deepEqual(filled.lockedShifts, saved.lockedShifts);

  // A starter is away: said, and the first shift is filled too.
  const starter = saved.customShifts[0][2];
  const noStart = lockChanges({ before: input, after: { ...input, absentIds: [starter] }, rules });
  assert.equal(noStart.startingFiveKept, false);
  assert.equal(noStart.filled[0].shift, 0);
  assert.equal(noStart.filled[0].outId, starter);
  const fixed = applyLockChanges({ before: input, after: { ...input, absentIds: [starter] }, rules });
  assert.ok(fixed.customShifts!.every((x) => x.length === 5 && !x.includes(starter)));

  // More flex shifts: the plan is shorter, and a lock past its end can't be kept.
  const flex = { ...input, settings: { ...settings, flexShifts: 6 } };
  assert.deepEqual(lockChanges({ before: input, after: flex, rules }), { kept: [0, 1, 2, 3, 4, 5, 6, 7], filled: [], dropped: [{ shift: 10, reason: "no-such-shift" }], needsCoach: [], handMovesLost: 1, startingFiveKept: true, timingChanged: false });
  const shorter = applyLockChanges({ before: input, after: flex, rules });
  assert.equal(shorter.customShifts!.length, 10);
  assert.deepEqual(shorter.lockedShifts, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(shorter.handMoves, []);

  // Shift length: nothing can be kept. The preview says what would be lost; only applying clears it.
  const length = { ...input, settings: { ...settings, shiftMinutes: 4 } };
  assert.deepEqual(lockChanges({ before: input, after: length, rules }), {
    kept: [],
    filled: [],
    dropped: saved.lockedShifts.map((shift) => ({ shift, reason: "shift-length" })),
    needsCoach: [],
    handMovesLost: 1,
    startingFiveKept: true,
    timingChanged: true,
  });
  assert.deepEqual({ ...applyLockChanges({ before: input, after: length, rules }), changes: null }, { customShifts: null, lockedShifts: [], handMoves: [], planSource: null, changes: null, warnings: ["The shift times changed, so 9 locked shifts were unlocked and 1 shift you changed by hand is no longer marked."] });
  // Game length and periods count the same way.
  assert.equal(lockChanges({ before: input, after: { ...input, settings: { ...settings, halfMinutes: 16 } }, rules }).timingChanged, true);
  assert.equal(lockChanges({ before: input, after: { ...input, settings: { ...settings, periods: 4, halfMinutes: 10 } }, rules }).timingChanged, true);
  // The coach's own sheet is never rewritten by a change: marks kept, plan as written.
  const own = { ...input, planSource: "own" as const };
  const ownAway = applyLockChanges({ before: own, after: { ...own, absentIds: [away] }, rules });
  assert.deepEqual(ownAway.customShifts, saved.customShifts);
  assert.equal(ownAway.planSource, "own");
  // With every lock and hand move gone, the app's plan goes back to the generated rotation.
  const bare = withPlan(base, lockShift({ input: withPlan(base, lockShift({ input: base, shift: 2, locked: true })), shift: 2, locked: false }));
  assert.equal(planOf(bare).planSource, "app");
  assert.deepEqual({ ...applyLockChanges({ before: bare, after: { ...bare, settings: { ...settings, subSize: 3 } }, rules }), changes: null }, { customShifts: null, lockedShifts: [], handMoves: [], planSource: null, changes: null, warnings: [] });
}

// 8. A locked player who can't play: the fill-in respects never-together, or says it couldn't.
{
  const shown = plannedShifts(base);
  const input = withPlan(base, lockShift({ input: base, shift: 6, locked: true }));
  const five = shown[6];
  const away = five[4];
  const bench = players.map((p) => p.id).filter((id) => !five.includes(id));
  const plain = applyLockChanges({ before: input, after: { ...input, absentIds: [away] }, rules });
  const first = plain.customShifts![6][4];
  assert.ok(bench.includes(first));
  // Forbid that fill-in with someone who stays: another player takes the place.
  const strict = { ...rules, neverTogether: [[first, five[0]]] };
  const other = applyLockChanges({ before: input, after: { ...input, absentIds: [away] }, rules: strict });
  assert.notEqual(other.customShifts![6][4], first);
  assert.ok(!other.warnings.some((w) => w.includes("a team rule is broken")));
  // Everyone on the bench is forbidden: filled anyway, and the message says which rule.
  const all = { ...rules, neverTogether: bench.map((id) => [id, five[0]]) };
  const forced = applyLockChanges({ before: input, after: { ...input, absentIds: [away] }, rules: all });
  assert.equal(forced.customShifts![6].length, 5);
  assert.ok(forced.warnings.some((w) => /^Shift 7 is locked, but F?G?\d+ can't play: .* takes that place\. Nobody else could, so a team rule is broken there: .* together\.$/.test(w)), forced.warnings.join(" | "));
}

// 9. In a live game: lock or change a shift still ahead; the game then plays exactly that.
{
  const targets = minuteTargets(players.map((p) => p.id), 40 * 60);
  let s = settle(startClock(startState(base), 0), 60_000);
  assert.deepEqual(shiftsAhead(s), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  const ahead = upcomingPlan(s);
  assert.equal(ahead.firstShift, 1);
  // The first lock pins the rest of the game as planned: same fives at the same spots.
  const locked = lockAhead(s, 60_000, 5, true);
  assert.deepEqual(locked.lockedShifts, [5]);
  assert.deepEqual(upcomingPlan(locked), ahead);
  assert.deepEqual(courtSpots(locked), courtSpots(s));
  assert.equal(lockAhead(locked, 60_000, 5, true), locked, "already locked");
  assert.equal(lockAhead(s, 60_000, 0, true), s, "a shift already being played");
  assert.equal(lockAhead(s, 60_000, 15, true), s, "the flex");
  assert.equal(editAhead(s, 60_000, 0, ahead.shifts[0][0], ahead.shifts[0][1]), s, "the shift on the floor is fixed");
  // The rest of this period in one go: only shifts still ahead.
  const restOfHalf = lockPeriodAhead(s, 60_000, 1, true);
  assert.deepEqual(restOfHalf.lockedShifts, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(upcomingPlan(restOfHalf), ahead);
  assert.equal(lockPeriodAhead(restOfHalf, 60_000, 1, false).lockedShifts, undefined);
  // The plan table for a game in progress.
  const table = livePlanRows(restOfHalf);
  assert.deepEqual(table.map((r) => r.when), ["now", ...Array(15).fill("coming")]);
  assert.deepEqual(table[0].five.map((x) => ({ spot: x.spot, id: x.playerId })), courtSpots(s));
  assert.equal(table[0].locked, false, "the shift on the floor shows no lock");
  assert.deepEqual(table.filter((r) => r.locked).map((r) => r.shift), [1, 2, 3, 4, 5, 6, 7]);
  table.slice(0, 15).forEach((r, k) => {
    if (k > 0) assert.deepEqual(r.five.map((x) => x.playerId), ahead.shifts[k - 1]);
    assert.deepEqual([...r.five.map((x) => x.playerId), ...r.sitting].sort(), players.map((p) => p.id).sort());
  });
  assert.deepEqual([table[15].flex, table[15].five, table[15].sitting], [true, [], []]);
  // An unplanned sub doesn't touch the lock list, and the locked shifts ahead stay as written.
  const on = courtSpots(restOfHalf).map((x) => x.id);
  const off = players.map((p) => p.id).filter((id) => !on.includes(id));
  const swapped = manualSub(restOfHalf, 70_000, [...on.slice(0, 4), off[0]]);
  assert.deepEqual(swapped.lockedShifts, restOfHalf.lockedShifts);
  assert.deepEqual(upcomingPlan(swapped).shifts.slice(0, 7), ahead.shifts.slice(0, 7));
  // A locked player taken out of the game: Rebalance fills just that place and says who.
  const lost = ahead.shifts[2].find((id) => !courtSpots(swapped).some((x) => x.id === id))!;
  const without = takeOut(swapped, 80_000, lost);
  const refit = planRebalance(without, targets, rules, (id) => `P${id}`);
  assert.deepEqual(refit.shifts[2].filter((id, k) => ahead.shifts[2][k] !== lost).length, 4);
  assert.deepEqual(refit.shifts[2].map((id, k) => (ahead.shifts[2][k] === lost ? "x" : id)), ahead.shifts[2].map((id) => (id === lost ? "x" : id)), "the other four keep their spots");
  // Before Rebalance the table already says who stands in, on every coming shift that had the player.
  const standIn = livePlanRows(without).filter((r) => r.filled.length);
  assert.ok(standIn.some((r) => r.shift === 3) && standIn.every((r) => r.filled.every((f) => f.outId === lost)));
  assert.deepEqual(livePlanRows(restOfHalf).flatMap((r) => r.filled), []);
  assert.ok(refit.warnings.some((w) => w.includes(`is locked, but P${lost} can't play:`)));
  // A hand move in a shift ahead: that shift only, locked, remembered.
  const five = ahead.shifts[3]; // shift 4
  const sitting = players.map((p) => p.id).filter((id) => !five.includes(id));
  const edited = editAhead(locked, 60_000, 4, five[1], sitting[0]);
  const now = upcomingPlan(edited);
  assert.deepEqual(now.shifts[3], [five[0], sitting[0], five[2], five[3], five[4]]);
  assert.deepEqual(now.shifts.filter((_, k) => k !== 3), ahead.shifts.filter((_, k) => k !== 3));
  assert.deepEqual(edited.lockedShifts, [4, 5]);
  assert.deepEqual(edited.handMoves, [{ shift: 4, playerId: sitting[0] }]);
  assert.equal(editAhead(edited, 60_000, 4, sitting[1], sitting[2]), edited, "nobody in that five");
  assert.equal(editAhead(edited, 60_000, 0, five[0], five[1]), edited, "not ahead");
  // Rebalance keeps both; the game then plays them.
  const plan = planRebalance(edited, targets, rules);
  const line = rebalanceSummary(edited, plan);
  assert.equal(line.changedShifts, plan.shifts.filter((five, k) => [...five].sort().join() !== [...now.shifts[k]].sort().join()).length);
  assert.ok(line.changedShifts <= 12, "never the two locked shifts");
  assert.deepEqual([line.minSec, line.maxSec], [Math.min(...plan.projectedSec.values()), Math.max(...plan.projectedSec.values())]);
  assert.deepEqual(plan.shifts[3], now.shifts[3]);
  assert.deepEqual(plan.shifts[4], now.shifts[4]);
  s = applyRebalance(edited, 60_000, plan);
  assert.deepEqual(s.lockedShifts, [4, 5]);
  assert.deepEqual(s.handMoves, edited.handMoves);
  for (let k = 1; k <= 4; k++) {
    s = settle(s, k * 150_000);
    assert.ok(subDue(s));
    s = makeSub(s, k * 150_000);
  }
  assert.deepEqual(courtSpots(s).map((x) => x.id), now.shifts[3], "shift 4 is played as the coach set it");
  // Unlocking keeps the hand move marked; a shift now behind can't be locked.
  const freed = lockAhead(edited, 60_000, 4, false);
  assert.deepEqual(freed.lockedShifts, [5]);
  assert.deepEqual(freed.handMoves, edited.handMoves, "still marked as the coach's until Rebalance changes it");
  const again = planRebalance(freed, targets, rules);
  const same = JSON.stringify(again.shifts[3]) === JSON.stringify(now.shifts[3]);
  assert.deepEqual(applyRebalance(freed, 60_000, again).handMoves, same ? edited.handMoves : undefined);
  assert.equal(rebalanceSummary(freed, again).unlockedShifts, 13);
  assert.equal(lockAhead(s, 4 * 150_000, 3, true), s);
  assert.equal(lockAhead(s, 4 * 150_000, 4, true), s, "the shift now on the floor");
  assert.deepEqual(livePlanRows(s).slice(0, 6).map((r) => r.when), ["played", "played", "played", "played", "now", "coming"]);
  assert.equal(livePlanRows(s)[5].locked, true);
  // Locks and hand moves made before the game come into it.
  const pre = withPlan(base, editShift({ input: base, shift: 6, a: plannedShifts(base)[6][0], b: plannedShifts(base)[6][1] })!);
  const started = startState(pre);
  assert.deepEqual(started.lockedShifts, [6]);
  assert.equal(started.handMoves?.length, 2);
  // And the state survives being saved and read back as plain data.
  assert.deepEqual(JSON.parse(JSON.stringify(edited)).handMoves, edited.handMoves);
}

console.log("basketball-lock-edits: ok");
