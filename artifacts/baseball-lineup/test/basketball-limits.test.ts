import assert from "node:assert/strict";
import { buildRotation, DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { limitBreaks, limitReport, planStretches, type PlanLimits } from "../src/lib/basketball-limits.ts";

// Made-up first names only.
const GUARDS = ["Ava", "Bea", "Cam", "Dee", "Eli"];
const FRONT = ["Fay", "Gus", "Hal", "Ivy", "Jo", "Kit", "Lou"];
const team = (guards: number, front: number, role?: string): BasketballPlayer[] => [
  ...GUARDS.slice(0, guards).map((name) => ({ id: name, name, role: role ?? "guard" })),
  ...FRONT.slice(0, front).map((name) => ({ id: name, name, role: role ?? "front" })),
];
/** The app's default limits: 8:00 on, 6:00 sitting, 4:00 under an even share. */
const DEFAULTS: PlanLimits = { maxOnSec: 8 * 60, maxBenchSec: 6 * 60, minShareGapSec: 4 * 60 };
const D = DEFAULT_BASKETBALL_SETTINGS; // 20-minute halves, 2:30 shifts, 2 subs at a time, Guards / Front, 1 flex shift
const texts = (input: RotationInput, limits = DEFAULTS) => limitReport(input, limits).breaks.map((b) => b.text);

/** Every fix the advice names must really clear every limit when the plan is rebuilt with it. */
function assertFixesWork(input: RotationInput, limits = DEFAULTS) {
  const { advice } = limitReport(input, limits);
  assert.ok(advice, "there is advice");
  const shift = advice.match(/([\d.]+)-minute shifts/);
  const subs = advice.match(/(\d) subs at a time/);
  assert.ok(shift || subs, `advice names a fix: ${advice}`);
  for (const change of [shift ? { shiftMinutes: Number(shift[1]) } : null, subs ? { subSize: Number(subs[1]) } : null]) {
    if (!change) continue;
    const fixed = { ...input, settings: { ...input.settings, ...change } };
    assert.deepEqual(limitBreaks(buildRotation(fixed), limits), [], `${JSON.stringify(change)} clears every limit`);
  }
}

// ── The case that slipped through: 4 guards, 6 front, default game ───────
{
  const input: RotationInput = { players: team(4, 6), settings: D };
  const result = buildRotation(input);
  assert.deepEqual(result.warnings, [], "the builder itself says nothing (three shifts is not more than three)");
  const report = limitReport(input, DEFAULTS, result);
  assert.equal(report.breaks.length, 1);
  assert.equal(report.breaks[0].kind, "sit");
  assert.deepEqual([...report.breaks[0].ids].sort(), FRONT.slice(0, 6).sort(), "all six front players, no guards");
  assert.equal(report.breaks[0].worst, 7.5);
  assert.equal(report.breaks[0].text, "Front players sit 7:30 in a row. Your limit is 6:00.");
  assert.equal(report.advice, "2-minute shifts or 3 subs at a time would fix this.");
  assertFixesWork(input);
  // 4 at a time also ends the long sits, but leaves three players 6:15 under an even share, so it's never offered.
  const four = buildRotation({ ...input, settings: { ...D, subSize: 4 } });
  assert.ok(limitBreaks(four, DEFAULTS).some((b) => b.kind === "minutes"));
  // Guards sit 5:00, inside the limit.
  const stretches = planStretches(result);
  for (const g of GUARDS.slice(0, 4)) assert.equal(stretches.get(g)!.sit, 5);
  // Checking never changes the plan.
  assert.deepEqual(buildRotation(input), result);
}

// ── Nothing to say: no breaks, no advice ─────────────────────────────────
for (const [guards, front] of [[3, 5], [4, 5]] as const) {
  assert.deepEqual(limitReport({ players: team(guards, front), settings: D }, DEFAULTS), { breaks: [], advice: null }, `${guards + front} players on the default game`);
}
// A sit of exactly the limit is fine (10 players, 2-minute shifts: 6:00).
assert.deepEqual(texts({ players: team(4, 6), settings: { ...D, halfMinutes: 16, shiftMinutes: 2 } }), []);
// Five or fewer here: nobody can sub, so there's nothing to warn about.
assert.deepEqual(limitReport({ players: team(2, 3), settings: D }, DEFAULTS), { breaks: [], advice: null });
assert.deepEqual(limitReport({ players: team(4, 6), settings: D, absentIds: [...GUARDS, ...FRONT] }, DEFAULTS), { breaks: [], advice: null });

// ── Quarters ─────────────────────────────────────────────────────────────
{
  // 8-minute quarters, 2-minute shifts, 10 players, 2 at a time: 6:00, fine.
  const fine: RotationInput = { players: team(4, 6), settings: { ...D, periods: 4, halfMinutes: 8, shiftMinutes: 2 } };
  assert.deepEqual(texts(fine), []);
  // 4-minute shifts: a sit runs through the quarter break and counts as one sit.
  const long: RotationInput = { players: team(4, 6), settings: { ...D, periods: 4, halfMinutes: 8, shiftMinutes: 4 } };
  assert.deepEqual(texts(long), [
    "All players sit up to 12:00 in a row. Your limit is 6:00.",
    "5 players stay on 12:00 in a row. Your limit is 8:00.",
  ]);
  assertFixesWork(long);
  // 8 players, 1 at a time: 6:00 inside any one quarter, 8:00 across the break.
  const across: RotationInput = { players: team(3, 5), settings: { ...D, periods: 4, halfMinutes: 8, shiftMinutes: 2, subSize: 1 } };
  const sit = limitReport(across, DEFAULTS).breaks.find((b) => b.kind === "sit");
  assert.equal(sit?.worst, 8, "a sit across a quarter break is one sit");
}

// ── 1 sub at a time ──────────────────────────────────────────────────────
{
  const input: RotationInput = { players: team(4, 6), settings: { ...D, subSize: 1 } };
  assert.deepEqual(texts(input), [
    "All players sit up to 15:00 in a row. Your limit is 6:00.",
    "All players stay on up to 15:00 in a row. Your limit is 8:00.",
  ]);
  // 2 at a time still leaves the 7:30 sit, so the advice skips it.
  assert.equal(limitReport(input, DEFAULTS).advice, "3 subs at a time would fix this.");
  assertFixesWork(input);
  // 8 players: one player and one whole group, each said plainly.
  assert.deepEqual(texts({ players: team(3, 5), settings: { ...D, subSize: 1 } }), [
    "Front players sit 10:00 in a row. Your limit is 6:00.",
    "All players stay on up to 15:00 in a row. Your limit is 8:00.",
    "Fay is planned for 17:30. An even share is 23:26 and your limit is 4:00 under it.",
  ]);
}

// ── A 12-player team ─────────────────────────────────────────────────────
{
  const input: RotationInput = { players: team(5, 7), settings: D };
  assert.deepEqual(texts(input), ["All players sit up to 10:00 in a row. Your limit is 6:00."]);
  assert.equal(limitReport(input, DEFAULTS).advice, "4 subs at a time would fix this.");
  assertFixesWork(input);
  const three: RotationInput = { players: team(5, 7), settings: { ...D, subSize: 3 } };
  assert.deepEqual(texts(three), ["Front players sit 7:30 in a row. Your limit is 6:00."]);
  assertFixesWork(three);
}

// ── Players out ──────────────────────────────────────────────────────────
{
  // One guard out: the warning follows who's here today.
  const input: RotationInput = { players: team(4, 6), settings: D, absentIds: ["Ava"] };
  const report = limitReport(input, DEFAULTS);
  assert.deepEqual(report.breaks.map((b) => b.text), [
    "Front players sit 7:30 in a row. Your limit is 6:00.",
    "Kit is planned for 15:00. An even share is 20:50 and your limit is 4:00 under it.",
  ]);
  assert.ok(!report.breaks.some((b) => b.ids.includes("Ava")), "a player who's out is never named");
  assertFixesWork(input);
  // Two front players out (4 guards share 2 spots, 4 front share 3): no setting evens that out, and it says so.
  const uneven = limitReport({ players: team(4, 6), settings: D, absentIds: ["Kit", "Jo"] }, DEFAULTS);
  assert.deepEqual(uneven.breaks.map((b) => b.kind), ["minutes"]);
  assert.equal(uneven.advice, "No shift length or number of subs fixes this with this group. You can change the limit in Settings → Rotation rules.");
}

// ── Changed limits ───────────────────────────────────────────────────────
{
  const input: RotationInput = { players: team(4, 6), settings: D };
  // A longer sit limit: the same plan is fine.
  assert.deepEqual(limitReport(input, { ...DEFAULTS, maxBenchSec: 8 * 60 }), { breaks: [], advice: null });
  assert.deepEqual(limitReport(input, { ...DEFAULTS, maxBenchSec: 7.5 * 60 }), { breaks: [], advice: null }, "exactly at the limit");
  // Tighter limits on a team the defaults are fine for.
  const nine: RotationInput = { players: team(4, 5), settings: D };
  const tight: PlanLimits = { maxOnSec: 5 * 60, maxBenchSec: 4 * 60, minShareGapSec: 4 * 60 };
  assert.deepEqual(texts(nine, tight), [
    "All players sit 5:00 in a row. Your limit is 4:00.",
    "Front players stay on 7:30 in a row. Your limit is 5:00.",
  ]);
  assertFixesWork(nine, tight);
  // A tighter minutes limit names a count once there are more than three.
  const flexible: RotationInput = { players: team(3, 5, "all"), settings: { ...D, groupLayout: "five-out" } };
  assert.deepEqual(texts(flexible, { ...DEFAULTS, minShareGapSec: 60 }), [
    "4 players are planned for as little as 17:30. An even share is 23:26 and your limit is 1:00 under it.",
  ]);
  assert.deepEqual(texts(flexible), ["Jo and Bea are planned for 17:30. An even share is 23:26 and your limit is 4:00 under it."]);
}

// ── The flex isn't counted ─────────────────────────────────
{
  const players = team(4, 6);
  const withFlex = planStretches(buildRotation({ players, settings: { ...D, flexShifts: 1 } }));
  const total = [...withFlex.values()].reduce((sum, s) => sum + s.minutes, 0);
  assert.equal(total, (40 - 2.5) * 5, "planned minutes stop where the flex starts");
  // (Overtime is added on the court display during a game; the planned rotation never includes it.)
  // Flex minutes at the end instead of a flex shift.
  const minutes = planStretches(buildRotation({ players, settings: { ...D, flexMinutes: 1.5 } }));
  assert.ok(Math.abs([...minutes.values()].reduce((sum, s) => sum + s.minutes, 0) - (40 - 1.5) * 5) < 1e-6);
}

// ── The coach's own plan or own fives: warned, with no shift or sub advice ─
{
  const players = team(4, 6);
  const ids = players.map((p) => p.id);
  const own: RotationInput = { players, settings: D, customShifts: Array.from({ length: 15 }, () => ids.slice(0, 5)) };
  const report = limitReport(own, DEFAULTS);
  assert.deepEqual(report.breaks.map((b) => b.kind), ["sit", "on", "minutes"]);
  assert.equal(report.advice, "This is your own plan, so it's yours to change. You can change the limit in Settings → Rotation rules.");
  assert.ok(!/shifts|subs at a time/.test(report.advice!));
  // Two fives trading every shift keep to every limit.
  const homes = Object.fromEntries(ids.map((id, i) => [id, ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5]));
  assert.deepEqual(limitReport({ players, settings: { ...D, subSize: 5 }, order: ids, homes }, DEFAULTS), { breaks: [], advice: null });
  // Own fives with a slow shift: warned, still no shift or sub advice.
  const slow = limitReport({ players, settings: { ...D, subSize: 5, shiftMinutes: 10 }, order: ids, homes }, DEFAULTS);
  assert.ok(slow.breaks.length > 0);
  assert.ok(!/shifts|subs at a time/.test(slow.advice!));
}

// ── Settings the builder rejects: nothing to check ───────────────────────
assert.deepEqual(limitReport({ players: team(4, 6), settings: { ...D, shiftMinutes: 0 } }, DEFAULTS), { breaks: [], advice: null });

console.log("basketball-limits: all tests passed");
