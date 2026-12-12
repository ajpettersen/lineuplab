// Changing the generated lineup by hand, one shift at a time, and saving the
// whole plan as the coach's own (lib/basketball-plan-edit.ts). No locks, no
// marks, nothing live.
import assert from "node:assert/strict";
import {
  DEFAULT_BASKETBALL_SETTINGS, GROUP_LAYOUTS, buildRotation, shiftSlots, spotsByShift, withLayoutRoles,
  type BasketballPlayer, type BasketballSettings, type RotationInput,
} from "../src/lib/basketball-rotation.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { savedFives, savedStarterSpots } from "../src/lib/basketball-fives.ts";
import {
  handEditProblem, notesAdded, planMinutes, planRows, plannedShiftNumbers, plannedShifts, shiftNotes, toSave, tradeInShift, withOwnPlan,
} from "../src/lib/basketball-plan-edit.ts";
import { courtSpots, currentShift, makeSub, moveOnCourt, settle, startClock, startState, subDue, undoLast } from "../src/lib/basketball-live.ts";

const guards: BasketballPlayer[] = ["1", "2", "3", "4"].map((id) => ({ id, name: `G${id}`, role: "guard", position: null }));
const fronts: BasketballPlayer[] = ["5", "6", "7", "8", "9", "10"].map((id) => ({ id, name: `F${id}`, role: "front" }));
const players = [...guards, ...fronts];
// AJ's game: 20-minute halves, 2.5-minute shifts, two at a time, the last shift left to the coach.
const settings: BasketballSettings = { ...DEFAULT_BASKETBALL_SETTINGS, halfMinutes: 20, shiftMinutes: 2.5, subSize: 2, flexShifts: 1 };
const base: RotationInput = { players, settings, order: players.map((p) => p.id) };
const rules = DEFAULT_REBALANCE_RULES;
const spotsOf = (input: RotationInput) =>
  [...spotsByShift(buildRotation(input), withLayoutRoles(input.players, input.settings))].map(([k, m]) => [k, [...m]]);

// 1. The plan as rows: every shift, the five in spot order, who sits, the clock.
{
  const rows = planRows(base);
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.map((r) => r.shift), [...Array(16).keys()]);
  assert.deepEqual(rows.map((r) => r.period), [...Array(8).fill(1), ...Array(8).fill(2)]);
  assert.deepEqual(rows.slice(0, 3).map((r) => r.startClockSec), [1200, 1050, 900]);
  assert.equal(rows[8].startClockSec, 1200);
  assert.ok(rows.every((r) => r.minutes === 2.5));
  assert.deepEqual(rows.map((r) => r.flex), [...Array(15).fill(false), true]);
  assert.deepEqual(rows[15].five, []);
  const plan = plannedShifts(base);
  assert.equal(plan.length, 15);
  assert.deepEqual(plannedShiftNumbers(settings), [...Array(15).keys()]);
  for (const r of rows.filter((x) => !x.flex)) {
    assert.deepEqual(r.five.map((x) => x.playerId), plan[r.shift]);
    assert.deepEqual(r.five.map((x) => x.spot), [1, 2, 3, 4, 5]);
    assert.deepEqual([...r.five.map((x) => x.playerId), ...r.sitting].sort(), players.map((p) => p.id).sort(), "everyone here is on the floor or sitting, once");
  }
  // The same five at the same spots as the Bench Sheet draws them.
  assert.deepEqual(spotsOf(base).map(([, at]) => (at as [number, string][]).sort((a, b) => a[0] - b[0]).map((x) => x[1])), plan);
  // Minutes add up to five players for every planned minute.
  assert.equal(planMinutes(base).reduce((n, m) => n + m.sec, 0), 5 * 15 * 150);
}

// 2. A trade changes that shift only, and returns the whole plan.
{
  const plan = plannedShifts(base);
  const five = plan[4];
  const sitting = planRows(base)[4].sitting;
  // Floor with floor: they trade spots.
  const spots = tradeInShift({ input: base, shift: 4, a: five[0], b: five[3] })!;
  assert.deepEqual(spots.customShifts[4], [five[3], five[1], five[2], five[0], five[4]]);
  assert.deepEqual(spots.customShifts.filter((_, k) => k !== 4), plan.filter((_, k) => k !== 4), "no other shift changes");
  assert.equal(spots.customShifts.length, plan.length);
  // Floor with sitting: the newcomer takes that spot. Either order of the two.
  const inOut = tradeInShift({ input: base, shift: 4, a: five[2], b: sitting[0] })!;
  assert.deepEqual(inOut.customShifts[4], [five[0], five[1], sitting[0], five[3], five[4]]);
  assert.deepEqual(tradeInShift({ input: base, shift: 4, a: sitting[0], b: five[2] }), inOut);
  assert.deepEqual(inOut.customShifts.filter((_, k) => k !== 4), plan.filter((_, k) => k !== 4));
  // Nothing to do, or can't be done.
  assert.equal(tradeInShift({ input: base, shift: 4, a: five[0], b: five[0] }), null, "the same player twice");
  assert.equal(tradeInShift({ input: base, shift: 4, a: sitting[0], b: sitting[1] }), null, "two sitting players");
  assert.equal(tradeInShift({ input: base, shift: 15, a: five[0], b: sitting[0] }), null, "the flex has no five");
  assert.equal(tradeInShift({ input: base, shift: 99, a: five[0], b: sitting[0] }), null);
  assert.equal(tradeInShift({ input: base, shift: -1, a: five[0], b: sitting[0] }), null);
  assert.equal(tradeInShift({ input: base, shift: 4, a: five[0], b: "nobody" }), null, "not on the team");
  assert.equal(tradeInShift({ input: { ...base, absentIds: [sitting[0]] }, shift: 4, a: plannedShifts({ ...base, absentIds: [sitting[0]] })[4][0], b: sitting[0] }), null, "someone who isn't here");
  // The first shift is the starting five: a trade there changes who starts.
  const start = tradeInShift({ input: base, shift: 0, a: plan[0][1], b: planRows(base)[0].sitting[0] })!;
  assert.equal(start.customShifts[0][1], planRows(base)[0].sitting[0]);
  assert.deepEqual(start.customShifts.slice(1), plan.slice(1));
  // The input is never changed.
  assert.equal(base.customShifts, undefined);
  assert.deepEqual(plannedShifts(base), plan);

  // 3. Saved as the coach's own plan and read back: exactly what was on screen.
  const own = withOwnPlan(base, inOut.customShifts);
  assert.deepEqual(plannedShifts(own), inOut.customShifts);
  assert.deepEqual(planRows(own)[4].five.map((x) => x.playerId), inOut.customShifts[4]);
  assert.deepEqual(toSave(inOut.customShifts), inOut.customShifts.map((f) => f.map(Number)));
  // Trade again on the result: the earlier trade stays, only the new shift changes.
  const again = tradeInShift({ input: own, shift: 7, a: inOut.customShifts[7][4], b: planRows(own)[7].sitting[0] })!;
  assert.deepEqual(again.customShifts[4], inOut.customShifts[4]);
  assert.deepEqual(again.customShifts.filter((_, k) => k !== 7), inOut.customShifts.filter((_, k) => k !== 7));
  // Trading back gives the plan the app made, shift for shift.
  assert.deepEqual(tradeInShift({ input: own, shift: 4, a: sitting[0], b: five[2] })!.customShifts, plan);
  assert.deepEqual(withOwnPlan(base, null).customShifts, null);

  // A game already on the coach's own plan with a player away: the plan is taken as written, the away player stays written elsewhere.
  const away = inOut.customShifts[9].find((id) => !inOut.customShifts[4].includes(id))!;
  const short: RotationInput = { ...own, absentIds: [away] };
  const row = planRows(short)[4];
  const next = tradeInShift({ input: short, shift: 4, a: row.five[0].playerId, b: row.sitting[0] })!;
  assert.deepEqual(next.customShifts.filter((_, k) => k !== 4), inOut.customShifts.filter((_, k) => k !== 4), "the other shifts stay as the coach wrote them");
  assert.ok(next.customShifts[9].includes(away));
}

// 4. Notes: a rule a hand move breaks is allowed and said. Never an id.
{
  const plan = plannedShifts(base);
  const five = plan[4];
  const sitting = planRows(base)[4].sitting;
  const pair = { ...rules, neverTogether: [[five[0], sitting[0]]] };
  assert.deepEqual(shiftNotes(base, pair).filter((n) => n.kind === "never-together" && n.shift === 4), []);
  const traded = withOwnPlan(base, tradeInShift({ input: base, shift: 4, a: five[1], b: sitting[0] })!.customShifts);
  const added = notesAdded(base, traded, pair);
  const note = added.find((n) => n.kind === "never-together" && n.shift === 4);
  assert.ok(note, "the trade is allowed, and the broken rule is noted on that shift");
  const name = (id: string) => players.find((p) => p.id === id)!.name;
  assert.ok(note.text.includes(name(five[0])) && note.text.includes(name(sitting[0])), note.text);
  assert.deepEqual([...note.playerIds].sort(), [five[0], sitting[0]].sort());
  // A plan with nothing changed adds nothing.
  assert.deepEqual(notesAdded(base, withOwnPlan(base, plan), pair), []);
  // Names passed in are used.
  assert.ok(shiftNotes(traded, pair, (id) => `Kid ${id}`).some((n) => n.text.includes(`Kid ${five[0]}`)));
}

// 5. Plans too short to save as a plan aren't offered: they'd be read back as starter spots or the two fives.
{
  assert.equal(handEditProblem(base), null);
  assert.equal(handEditProblem({ ...base, absentIds: players.map((p) => p.id) }), "Nobody is marked here for this game.");
  // Four 8-minute quarters, whole-quarter shifts, two flex, five at a time: two planned shifts.
  const two: RotationInput = { ...base, settings: { ...settings, periods: 4, halfMinutes: 8, shiftMinutes: 8, flexShifts: 2, subSize: 5 } as BasketballSettings };
  assert.equal(plannedShifts(two).length, 2);
  assert.ok(handEditProblem(two)?.includes("two fives"));
  assert.equal(tradeInShift({ input: two, shift: 1, a: plannedShifts(two)[1][0], b: planRows(two)[1].sitting[0] }), null);
  // One planned shift, two at a time.
  const one: RotationInput = { ...base, settings: { ...settings, halfMinutes: 8, shiftMinutes: 8, flexShifts: 1, subSize: 2 } as BasketballSettings };
  assert.equal(plannedShifts(one).length, 1);
  assert.ok(handEditProblem(one)?.includes("starters"));
  assert.equal(tradeInShift({ input: one, shift: 0, a: plannedShifts(one)[0][0], b: planRows(one)[0].sitting[0] }), null);
  // Settings the rotation can't be built from (a shift longer than the period).
  const broken: RotationInput = { ...base, settings: { ...settings, periods: 4, halfMinutes: 6, shiftMinutes: 8 } as BasketballSettings };
  assert.equal(handEditProblem(broken), "The lineup can't be built with these settings.");
  // Everything flex.
  const none: RotationInput = { ...base, settings: { ...settings, halfMinutes: 5, shiftMinutes: 5, flexShifts: 2 } as BasketballSettings };
  assert.equal(handEditProblem(none), "This game has no planned shifts.");
}

// 5b. Two players trading SPOTS in a shift whose five is the same as the shift before: the floor takes the plan's spots.
//     (Before, that sub "changed nobody", so the floor kept the earlier spots and the trade was never seen.)
{
  const floorAt = (input: RotationInput, shift: number, press: boolean): string[] => {
    let live = startClock(startState(input), 0);
    for (let t = 0, guard = 0; guard < 4000; guard++, t += 1000) {
      live = settle(live, t);
      if (live.phase === "final") break;
      if (live.phase === "halftime" || live.runningSince === null) live = startClock(live, t);
      for (let i = 0; press && i < 6 && subDue(live); i++) {
        const next = makeSub(live, t);
        if (next === live) break;
        live = next;
      }
      if (currentShift(live) >= shift && live.phase === "live" && (!press || !subDue(live))) break;
    }
    assert.equal(currentShift(live), shift);
    return courtSpots(live).map((c) => c.id);
  };
  // Auditor 3's shape (seed 30040): 10-minute halves, 4-minute shifts, two at a time, six here.
  const six = players.slice(0, 6);
  const game: RotationInput = { players: six, settings: { ...settings, halfMinutes: 10, shiftMinutes: 4, subSize: 2, flexShifts: 0 }, order: six.map((p) => p.id) };
  // Five here: every shift is the same five (the Auditor's other case, "shift 4 floor …, trade two of them in shift 5").
  const fiveHere: RotationInput = { ...game, players: players.slice(0, 5), order: players.slice(0, 5).map((p) => p.id) };
  let tried = 0;
  for (const input of [game, fiveHere, { ...base, absentIds: ["7", "8", "9", "10"] }, { ...base, absentIds: ["6", "7", "8", "9", "10"] }]) {
    const plan = plannedShifts(input);
    for (let k = 1; k < plan.length; k++) {
      // Trade spots 1 and 4 in shift k.
      const traded = tradeInShift({ input, shift: k, a: plan[k][0], b: plan[k][3] })!;
      const want = [plan[k][3], plan[k][1], plan[k][2], plan[k][0], plan[k][4]];
      assert.deepEqual(traded.customShifts[k], want);
      const own = withOwnPlan(input, traded.customShifts);
      const sameFiveBefore = [...plan[k - 1]].sort().join() === [...plan[k]].sort().join();
      if (!sameFiveBefore && input !== fiveHere) continue;
      tried++;
      assert.deepEqual(floorAt(own, k, true), want, `shift ${k + 1}: the two trade spots on the floor`);
      // Also the moment the shift's time comes, before anyone presses anything.
      assert.deepEqual(floorAt(own, k, false).slice().sort(), [...want].sort());
      if (sameFiveBefore) assert.deepEqual(floorAt(own, k, false), want, `shift ${k + 1}: shown as soon as its time comes`);
      // The next shift goes on from the plan as written, too.
      if (k + 1 < plan.length) assert.deepEqual(floorAt(own, k + 1, true), traded.customShifts[k + 1]);
    }
  }
  assert.ok(tried >= 12, `${tried} same-five spot trades played`);
}

// 5c. A coach's own move on the floor lands on the floor as drawn. (Auditor 3's S1: with a quiet sub waiting, the
//     drawing showed the plan's new spots but the move was applied to the old ones, so a third player moved.)
{
  const five = players.slice(0, 5);
  const game: RotationInput = { players: five, settings: { ...settings, shiftMinutes: 0.5, halfMinutes: 4, flexShifts: 0 }, order: five.map((p) => p.id) };
  const [a, b, c, d, e] = five.map((p) => p.id);
  // Shift 1 as it comes; shifts 2 and 3 the same five with spots 1 and 3 traded.
  const plan = plannedShifts(game).map((f, k) => (k === 0 ? [a, b, c, d, e] : k < 3 ? [c, b, a, d, e] : f));
  let live = startClock(startState(withOwnPlan(game, plan)), 0);
  assert.deepEqual(courtSpots(settle(live, 20_000)).map((x) => x.id), [a, b, c, d, e]);
  // Past 0:30, nobody has pressed anything: the drawing is the plan's second shift.
  live = settle(live, 38_000);
  const drawn = courtSpots(live);
  assert.deepEqual(drawn.map((x) => x.id), [c, b, a, d, e]);
  // The coach trades the players drawn at spots 1 and 2.
  const moved = moveOnCourt(live, 38_000, drawn, c, 2);
  assert.deepEqual(courtSpots(moved).map((x) => x.id), [b, c, a, d, e], "exactly those two trade; nobody else moves");
  // It holds for the rest of that shift, and Undo puts the drawing back.
  assert.deepEqual(courtSpots(settle(moved, 55_000)).map((x) => x.id), [b, c, a, d, e]);
  assert.deepEqual(courtSpots(undoLast(moved, 40_000)).map((x) => x.id), [c, b, a, d, e]);
  // A move with no quiet sub waiting is as it always was.
  const early = settle(startClock(startState(withOwnPlan(game, plan)), 0), 10_000);
  assert.deepEqual(courtSpots(moveOnCourt(early, 10_000, courtSpots(early), a, 2)).map((x) => x.id), [b, a, c, d, e]);
}

// 6. Many made-up games: the round trip is exact, a trade changes one shift, a saved plan is never read back as
//    something else, and played on the court display each shift's five is the plan's.
{
  let seed = 7;
  const rnd = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  let games = 0, trades = 0, refused = 0, played = 0;
  for (let g = 0; g < 160; g++) {
    const layout = pick(["guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const);
    const groups = GROUP_LAYOUTS[layout].groups;
    const n = 5 + Math.floor(rnd() * 8);
    const kids = Array.from({ length: n }, (_, i) => ({ id: String(100 + i), name: `P${i}`, role: groups[i % groups.length].key, position: rnd() < 0.4 ? String(1 + Math.floor(rnd() * 5)) : null }) as BasketballPlayer);
    const s = { ...DEFAULT_BASKETBALL_SETTINGS, groupLayout: layout, periods: pick([2, 4]), halfMinutes: pick([6, 8, 10, 16, 20]), shiftMinutes: pick([2, 2.5, 4, 5, 8]), subSize: pick([1, 2, 3, 4, 5]), flexShifts: pick([0, 1, 2]) } as BasketballSettings;
    const input: RotationInput = { players: kids, settings: s, order: kids.map((p) => p.id).sort(() => rnd() - 0.5), absentIds: rnd() < 0.3 ? [kids[0].id] : [] };
    const here = kids.filter((p) => !input.absentIds!.includes(p.id)).map((p) => p.id);
    const plan = plannedShifts(input);
    const asFives = savedFives(plan, s.subSize!, input.order!, here);
    const asSpots = savedStarterSpots(plan, s.subSize!);
    if (handEditProblem(input)) {
      refused++;
      const r = planRows(input).find((x) => x.five.length > 0 && x.sitting.length > 0);
      if (r) assert.equal(tradeInShift({ input, shift: r.shift, a: r.five[0].playerId, b: r.sitting[0] }), null);
      continue;
    }
    games++;
    assert.equal(asFives, null, "a plan that is offered is never read back as the two fives");
    assert.equal(asSpots, null, "nor as starter spots");
    assert.deepEqual(plannedShifts(withOwnPlan(input, plan)), plan, "saved and read back: the same five at the same spots in every shift");
    const rows = planRows(input).filter((x) => !x.flex);
    assert.equal(rows.length, plan.length);
    assert.equal(rows.length, shiftSlots(s).filter((x) => !x.flex).length);
    let now = input;
    let current = plan;
    for (let k = 0; k < 4; k++) {
      const r = pick(planRows(now).filter((x) => !x.flex));
      const a = pick(r.five).playerId;
      const b = pick([...r.five.map((x) => x.playerId), ...r.sitting].filter((id) => id !== a));
      const out = tradeInShift({ input: now, shift: r.shift, a, b })!;
      trades++;
      const at = plannedShiftNumbers(s).indexOf(r.shift);
      assert.deepEqual(out.customShifts.filter((_, i) => i !== at), current.filter((_, i) => i !== at), "only that shift");
      assert.equal(new Set(out.customShifts[at]).size, out.customShifts[at].length, "nobody twice");
      assert.equal(out.customShifts[at].length, current[at].length);
      assert.ok(out.customShifts[at].every((id) => here.includes(id)));
      now = withOwnPlan(input, out.customShifts);
      current = out.customShifts;
      assert.deepEqual(plannedShifts(now), current);
      assert.ok(!shiftNotes(now, rules).some((note) => /\b1\d\d\b/.test(note.text)), "no id in a note");
    }
    // Played with the app's own subs: every planned shift puts the plan's five on the floor.
    if (g % 4 === 0) {
      const numbers = plannedShiftNumbers(s);
      let live = startClock(startState(now), 0);
      for (let t = 0, guard = 0; guard < 4000; guard++, t += 5000) {
        live = settle(live, t);
        if (live.phase === "final") break;
        if (live.phase === "halftime" || live.runningSince === null) live = startClock(live, t);
        for (let i = 0; i < 6 && subDue(live); i++) {
          const next = makeSub(live, t);
          if (next === live) break;
          live = next;
        }
        const k = numbers.indexOf(currentShift(live));
        if (k >= 0 && !subDue(live) && live.phase === "live") {
          played++;
          assert.deepEqual(courtSpots(live).map((c) => c.id), current[k], `shift ${numbers[k]}: the plan's five are on the floor, each at the plan's spot`);
        }
      }
    }
  }
  assert.ok(games >= 120 && trades >= 480 && played > 1000, `${games} games, ${trades} trades, ${played} floor checks, ${refused} not offered`);
}

console.log("basketball-plan-edit: ok");
