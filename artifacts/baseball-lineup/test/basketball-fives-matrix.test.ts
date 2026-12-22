// The two fives at every subs at a time (1–5) with 6 to 12 and 15 here, at 2:00, 2:30 and 4:00 shifts, halves and
// quarters: minutes stay within a shift wherever that can be done and are never less even than with today's groups,
// every bench player's first time in is at their own spot, the plan and the live game agree spot for spot, and the
// rules hold or are warned about.
import assert from "node:assert/strict";
import { fivesOrder, homeSpots, type Fives } from "../src/lib/basketball-fives.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { courtSpots, makeSub, nudgeClock, settle, startClock, startState, takeOut, trackStints, type LiveState } from "../src/lib/basketball-live.ts";

const A = ["A1", "A2", "A3", "A4", "A5"];
const B = ["B1", "B2", "B3", "B4", "B5"];
const fivesOf = (n: number): Fives => {
  const open = [3, 2, 4, 1, 0].slice(0, Math.max(0, 10 - n));
  return { first: A, second: B.map((id, k) => (open.includes(k) ? null : id)), extras: Array.from({ length: Math.max(0, n - 10) }, (_, i) => `E${i + 1}`) };
};
// Guards play 1–2 and bigs 4–5 at home (the "1-2" and "Big" marks), extras spread over both.
const playersOf = (f: Fives): BasketballPlayer[] =>
  fivesOrder(f).map((id) => {
    const k = id[0] === "E" ? (Number(id.slice(1)) % 5) + 1 : Number(id[1]);
    return { id, name: id, role: k <= 2 ? "guard" : "front", big: k >= 4, position: (k <= 2 ? String(k) : null) as BasketballPlayer["position"] };
  });
const bySpot = (s: LiveState) => [1, 2, 3, 4, 5].map((k) => courtSpots(s).find((x) => x.spot === k)?.id);
const listed = (m: Map<CourtSpot, string>) => [1, 2, 3, 4, 5].map((k) => m.get(k as CourtSpot));
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));
const report: string[] = [];
/**
 * With few subs in the game not everyone can be within a shift: 10 shifts at 1 at a time are only 9 subs. The
 * smallest gap there is, in shifts, by subs at a time, shifts in the game and players here (every way to play it
 * out was tried; 11 and 12 with the bench player at a spot always in for the starter there, the rest even without).
 */
const LEAST: Record<string, number> = { "1/7/9": 2, "1/7/10": 3, "1/7/11": 4, "1/7/12": 5, "1/7/15": 5, "1/8/10": 2, "1/8/11": 4, "1/8/12": 4, "1/8/15": 5, "1/9/11": 3, "1/9/12": 4, "1/9/15": 5, "1/10/11": 3, "1/10/12": 3, "1/10/15": 5, "1/15/11": 2, "2/7/12": 2 };
/** The bench player's own spot costs minutes against today's groups in one setup: 10 shifts, 11 here, 1 at a time. */
const WORSE = new Set(["10/11"]);

const SETUPS: Partial<BasketballSettings>[] = [
  { halfMinutes: 20, shiftMinutes: 2.5 }, { halfMinutes: 20, shiftMinutes: 2 }, { halfMinutes: 20, shiftMinutes: 4 },
  { halfMinutes: 8, periods: 4, shiftMinutes: 2 }, { halfMinutes: 8, periods: 4, shiftMinutes: 4 },
].flatMap((x) => [x, { ...x, flexShifts: 1 }]);

for (const n of [7, 8, 9, 10, 11, 12, 15])
  for (const size of [1, 2, 3, 4, 5])
    for (const over of SETUPS) {
      const label = `${n} here, ${size} at a time, ${JSON.stringify(over)}`;
      const f = fivesOf(n);
      const players = playersOf(f);
      const settings: BasketballSettings = { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: size, groupLayout: "guards-front", ...over };
      const input: RotationInput = { players, settings, order: fivesOrder(f), homes: homeSpots(f) };
      const plan = buildRotation(input);
      const shifts = [...spotsByShift(plan, players).values()].map(listed);
      const rows = plan.halves.flatMap((h) => h.rows).filter((r) => !r.flex);
      assert.equal(shifts.length, rows.length, label);
      assert.deepEqual(shifts[0], A, `${label}: the first five start at their spots`);
      for (const five of shifts) assert.equal(new Set(five.filter(Boolean)).size, 5, `${label}: five different players on five spots`);
      // Each shift's five on the sheet are the five the plan puts on.
      shifts.forEach((five, i) => assert.deepEqual([...five].sort(), rows[i].groups.flatMap((g) => g.ids).sort(), `${label}, shift ${i}`));
      // Spot by spot at 1–4 at a time, and at five at a time with fewer than 10 here: everyone within one shift of
      // each other. With 10 or more, five at a time is as it always was (basketball-fives-same).
      const turns = size < 5 || n < 10;
      if (size === 5 && n < 10) {
        // Five at a time used to be one line taking turns, five along each shift: never less even than that.
        const line = fivesOrder(f);
        const was = Object.fromEntries(line.map((id) => [id, 0]));
        rows.forEach((_, i) => { for (let j = 0; j < 5; j++) was[line[(i * (n - 5) + j) % n]] += settings.shiftMinutes; });
        const before = Math.max(...Object.values(was)) - Math.min(...Object.values(was));
        const now = plan.minutes.map((m) => m.minutes);
        assert.ok(Math.max(...now) - Math.min(...now) <= before + 0.01, `${label}: less even than five at a time was (${before})`);
      }
      const spread = (r: ReturnType<typeof buildRotation>) => { const m = r.minutes.map((x) => x.minutes); return Math.max(...m) - Math.min(...m); };
      const mins = plan.minutes.map((m) => m.minutes);
      const today = spread(buildRotation({ players, settings, order: fivesOrder(f) }));
      report.push(`${label}: ${Math.min(...mins)}–${Math.max(...mins)} min (groups today ${today})`);
      const least = LEAST[`${size}/${shifts.length}/${n}`] ?? 1;
      assert.ok(spread(plan) <= (turns ? settings.shiftMinutes * least : Math.max(settings.shiftMinutes * 2, today)) + 0.01, `${label}: minutes ${Math.min(...mins)}–${Math.max(...mins)} (groups today: ${today})`);
      if (turns && !(size === 1 && WORSE.has(`${shifts.length}/${n}`))) assert.ok(spread(plan) <= today + 0.01, `${label}: less even than today's groups (${spread(plan)} against ${today})`);
      // With the last shift the coach's pick, and the five with the least time picked: still within a shift.
      if (settings.flexShifts && turns) {
        const all = [...mins].sort((x, y) => x - y).map((m, i) => (i < 5 ? m + settings.shiftMinutes : m));
        assert.ok(Math.max(...all) - Math.min(...all) <= settings.shiftMinutes * least + 0.01, `${label}: with the last shift ${Math.min(...all)}–${Math.max(...all)}`);
      }
      // (15 here, 1 at a time in 10 shifts or fewer: at most 9 of the 10 on the bench can ever go in.)
      if (shifts.length - 1 >= (n - 5) / Math.min(size, n - 5)) assert.ok(mins.every((m) => m > 0), `${label}: everyone plays`);
      // Spot by spot, exactly that many change each sub (with 8 here, at most 3 are off).
      // …now and then one fewer, and the bench player at a spot goes in there, never anywhere else.
      if (turns) shifts.forEach((five, i) => {
        if (i === 0) return;
        const changed = five.filter((id, k) => id !== shifts[i - 1][k]).length;
        const most = Math.min(size, n - 5);
        assert.ok(changed === most || changed === most - 1, `${label}, shift ${i}: ${changed} changed`);
        // A starter comes out for the bench player at that spot, always (whoever has no spot waits for the bench player's turn to end).
        five.forEach((id, k) => {
          const was = shifts[i - 1][k];
          if (id !== was && was === A[k] && f.second[k] && !shifts[i - 1].includes(f.second[k]!)) assert.equal(id, f.second[k], `${label}, shift ${i}: ${id} in for ${was}`);
        });
        if (n >= 10) five.forEach((id, k) => id![0] !== "E" && assert.equal(Number(id![1]), k + 1, `${label}, shift ${i}: ${id} at ${k + 1}`));
      });
      // Live, sub by sub, reloading each time: the court display shows the sheet.
      let s = trackStints(startClock(startState(input), 0));
      assert.deepEqual(bySpot(s), shifts[0], label);
      for (let i = 1; i < rows.length; i++) {
        s = reload(trackStints(makeSub(nudgeClock(settle({ ...s, runningSince: null }, 0), 0, -settings.shiftMinutes * 60), 0)));
        if (s.phase === "halftime" || s.phase === "break") s = startClock(s, 0);
        assert.deepEqual(bySpot(s), shifts[i], `${label}, live shift ${i}`);
      }
      // Home spots: the rule is kept, or the plan says so.
      const home = new Map(players.map((p) => [p.id, p.position ? Number(p.position) : p.big ? 4.5 : null]));
      const far = shifts.some((five) => five.some((id, k) => { const h = home.get(id!); return h != null && Math.abs(k + 1 - h) > 1.5; }));
      if (far) assert.ok(plan.warnings.some((w) => w.startsWith("Home spots")), `${label}: a guard or big far from home is warned about`);
      // Pairing: two who must not play together are either kept apart or warned about.
      const pairing = { neverTogether: [["A1", "B2"]], atLeastOne: [] };
      const paired = buildRotation({ ...input, pairing });
      const together = [...spotsByShift(paired, players).values()].some((m) => [...m.values()].includes("A1") && [...m.values()].includes("B2"));
      assert.equal(paired.warnings.some((w) => w.startsWith("Pairing")), together, `${label}: pairing warned exactly when broken`);
    }
// Every possible bench with 6 to 9 here, and the usual ones above that: first time in, each bench player is at
// their own spot. At five at a time with 6 to 9 here too, on the sheet and in the live game.
for (const n of [6, 7, 8, 9, 10, 12])
  for (let mask = 0; mask < 32; mask++) {
    const own = [0, 1, 2, 3, 4].filter((k) => mask & (1 << k));
    if (own.length !== Math.min(5, n - 5)) continue;
    const f: Fives = { first: A, second: B.map((id, k) => (own.includes(k) ? id : null)), extras: fivesOf(n).extras };
    const players = playersOf(f);
    for (const size of [1, 2, 3, 4, 5])
      for (const over of SETUPS) {
        const settings: BasketballSettings = { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: size, groupLayout: "guards-front", ...over };
        const seen = new Set<string | undefined>(A);
        const input: RotationInput = { players, settings, order: fivesOrder(f), homes: homeSpots(f) };
        const shifts = [...spotsByShift(buildRotation(input), players).values()].map(listed);
        if (size === 5) {
          let s = startState(input);
          shifts.forEach((five, i) => { if (i) s = makeSub(s, 0); assert.deepEqual(bySpot(s), five, `${n} here, bench at ${own.map((x) => x + 1)}, live shift ${i}`); });
        }
        shifts.forEach((five, i) => five.forEach((id, k) => {
          if (!seen.has(id) && id?.[0] === "B") assert.equal(Number(id[1]), k + 1, `${n} here, bench at ${own.map((x) => x + 1)}, ${size} at a time, ${JSON.stringify(over)}, shift ${i}: ${id} first goes in at ${k + 1}`);
          seen.add(id);
        }));
      }
  }
// 10 set up at five at a time, then someone is out before tip-off: spot by spot from the start. After tip-off the game keeps its plan.
{
  const f = fivesOf(10);
  const settings: BasketballSettings = { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 5, groupLayout: "guards-front" };
  const start = startState({ players: playersOf(f), settings, order: fivesOrder(f), homes: homeSpots(f) });
  let s = takeOut(start, 0, "B3");
  const seen = new Set<string | undefined>();
  for (let i = 0; i < 16; i++) {
    bySpot(s).forEach((id, k) => { if (!seen.has(id)) assert.equal(Number(id![1]), k + 1, `B3 out before tip-off, shift ${i}: ${id} first in at ${k + 1}`); seen.add(id); });
    s = makeSub(s, 0);
  }
  assert.equal(seen.size, 9);
  assert.equal(takeOut(trackStints(startClock(start, 0)), 0, "B3").bySpot, false);
}
console.log(`basketball-fives-matrix: ok\n${report.join("\n")}`);
