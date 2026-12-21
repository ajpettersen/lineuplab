// The two fives at every subs at a time (1–5) with 8 to 12 and 15 here: minutes stay within a shift, the
// plan and the live game agree spot for spot, and the rules hold or are warned about.
import assert from "node:assert/strict";
import { fivesOrder, homeSpots, type Fives } from "../src/lib/basketball-fives.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { courtSpots, makeSub, nudgeClock, settle, startClock, startState, trackStints, type LiveState } from "../src/lib/basketball-live.ts";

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

for (const n of [8, 9, 10, 11, 12, 15])
  for (const size of [1, 2, 3, 4, 5])
    for (const over of [{ halfMinutes: 20, shiftMinutes: 2.5 }, { halfMinutes: 20, shiftMinutes: 2.5, flexShifts: 1 }, { halfMinutes: 8, periods: 4, shiftMinutes: 2 }, { halfMinutes: 8, periods: 4, shiftMinutes: 2, flexShifts: 1 }] as Partial<BasketballSettings>[]) {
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
      // Minutes even: 1–4 at a time, everyone within one shift of each other. Five at a time is as it always was.
      const spread = (r: ReturnType<typeof buildRotation>) => { const m = r.minutes.map((x) => x.minutes); return Math.max(...m) - Math.min(...m); };
      const mins = plan.minutes.map((m) => m.minutes);
      const today = spread(buildRotation({ players, settings, order: fivesOrder(f) }));
      report.push(`${label}: ${Math.min(...mins)}–${Math.max(...mins)} min (groups today ${today})`);
      assert.ok(spread(plan) <= (size < 5 ? settings.shiftMinutes : Math.max(settings.shiftMinutes * 2, today)) + 0.01, `${label}: minutes ${Math.min(...mins)}–${Math.max(...mins)} (groups today: ${today})`);
      assert.ok(mins.every((m) => m > 0), `${label}: everyone plays`);
      // 1–4 at a time, exactly that many change each sub (with 8 here, at most 3 are off).
      // …now and then one fewer, and the bench player at a spot goes in there, never anywhere else.
      if (size < 5) shifts.forEach((five, i) => {
        if (i === 0) return;
        const changed = five.filter((id, k) => id !== shifts[i - 1][k]).length;
        const most = Math.min(size, n - 5);
        assert.ok(changed === most || changed === most - 1, `${label}, shift ${i}: ${changed} changed`);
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
console.log(`basketball-fives-matrix: ok\n${report.join("\n")}`);
