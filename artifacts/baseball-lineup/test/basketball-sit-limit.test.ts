// The team's bench limit (Settings → Rotation, "Most shifts in a row on the bench"), with the coach's fives.
// Off, nothing changes: every plan and game below is fingerprinted, the same as 9be888f gives. On, nobody sits
// longer than the limit where the lineup allows it; where it doesn't, the closest plan, and Set Lineup says so.
// Only update the fingerprint when that is meant to change: the test prints the new one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fivesOrder, homeSpots, type CoachFives } from "../src/lib/basketball-fives.ts";
import * as live from "../src/lib/basketball-live.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type RotationInput } from "../src/lib/basketball-rotation.ts";

const EXPECTED_OFF = "09ffb4ee4a19e617d7cc27c04011d99a9d0e8953de0fa87f085eb05beea0d39b";

const A = ["A1", "A2", "A3", "A4", "A5"];
const B = ["B1", "B2", "B3", "B4", "B5"];
const team = (n: number) => {
  const fives: CoachFives = { first: A, second: B.slice(0, Math.min(5, n - 5)), extras: Array.from({ length: Math.max(0, n - 10) }, (_, i) => `E${i + 1}`) };
  const players: BasketballPlayer[] = fivesOrder(fives).map((id) => {
    const k = id[0] === "E" ? (Number(id.slice(1)) % 5) + 1 : Number(id[1]);
    return { id, name: id, role: k <= 2 ? "guard" : "front", big: k >= 4, position: k <= 2 ? String(k) : null };
  });
  return { fives, players };
};
const fivesOf = (plan: ReturnType<typeof buildRotation>, players: BasketballPlayer[]) => [...spotsByShift(plan, players).values()].map((m) => [1, 2, 3, 4, 5].map((k) => m.get(k as never)));
const longestSit = (fives: (string | undefined)[][], ids: string[]) => {
  let most = 0;
  for (const id of ids) {
    let run = 0;
    for (const five of fives) {
      run = five.includes(id) ? 0 : run + 1;
      most = Math.max(most, run);
    }
  }
  return most;
};

// 1. Off: the same as before, sheet and live.
{
  const hash = createHash("sha256");
  const add = (x: unknown) => hash.update(JSON.stringify(x));
  for (let n = 6; n <= 13; n++)
    for (let size = 1; size <= 5; size++)
      for (const format of [{ halfMinutes: 20, shiftMinutes: 2.5 }, { halfMinutes: 8, periods: 4 as const, shiftMinutes: 2 }])
        for (const flexShifts of [0, 1]) {
          const { fives, players } = team(n);
          const settings: BasketballSettings = { guardSpots: 2, frontSpots: 3, flexShifts, subSize: size, groupLayout: "guards-front", ...format };
          const input: RotationInput = { players, settings, order: fivesOrder(fives), homes: homeSpots(fives) };
          const plan = buildRotation(input);
          add([plan.minutes, plan.warnings, fivesOf(plan, players)]);
          if (flexShifts || size === 3 || size === 4) continue;
          // A game: subs on time, a player out and back, the coach's own next five.
          let s = live.trackStints(live.startClock(live.startState(input), 0));
          for (let i = 0; i < 10; i++) {
            if (s.phase === "halftime") s = live.startClock(s, 0);
            if (i === 2) s = live.takeOut(s, 0, live.onCourtIds(s)[1]);
            else if (i === 5) s = live.putBack(s, 0, players.find((p) => p.id === s.outIds?.[0]) ?? players[0]);
            else if (i === 7 && n > 6) s = live.setNextFive(s, players.slice(n - 5).map((p) => p.id));
            else s = live.makeSub(live.nudgeClock({ ...s, runningSince: null }, 0, -format.shiftMinutes * 60), 0);
            s = live.trackStints(s);
            add([live.onCourtIds(s), live.nextSub(s), s.turns?.fives, live.projectMinutes(s)]);
          }
        }
  const got = hash.digest("hex");
  assert.equal(got, EXPECTED_OFF, `Off changed the plans: new fingerprint ${got}`);
}

// 2. Limits 3–8, 6 to 15 here, 1–5 at a time: nobody sits longer than the limit where round and round allows it
// (and never longer than with no limit); where it doesn't, as close as round and round gets, and Set Lineup says so.
{
  const format = { halfMinutes: 20, shiftMinutes: 2.5 };
  let checked = 0;
  for (let n = 6; n <= 15; n++)
    for (let size = 1; size <= 5; size++) {
      const { fives, players } = team(n);
      const ids = players.map((p) => p.id);
      const settings: BasketballSettings = { guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: size, groupLayout: "guards-front", ...format };
      const off = buildRotation({ players, settings, order: fivesOrder(fives), homes: homeSpots(fives) });
      const offSit = longestSit(fivesOf(off, players), ids);
      // Five at a time with 10 or more: the two fives trade places, as before; the limit only warns.
      const trades = size === 5 && n >= 10;
      const round = Math.ceil((n - 5) / Math.min(size, 4, n - 5));
      for (let limit = 3; limit <= 8; limit++) {
        const plan = buildRotation({ players, settings: { ...settings, maxSitShifts: limit }, order: fivesOrder(fives), homes: homeSpots(fives) });
        const sit = longestSit(fivesOf(plan, players), ids);
        const where = `${n} here, ${size} at a time, limit ${limit}`;
        if (trades) assert.deepEqual(fivesOf(plan, players), fivesOf(off, players), where);
        else {
          assert.ok(sit <= Math.max(limit, round), `${where}: sits ${sit}`);
          assert.ok(sit <= offSit, `${where}: sits ${sit}, longer than with no limit (${offSit})`);
        }
        const warned = plan.warnings.filter((w) => w.startsWith("Bench limit"));
        assert.equal(warned.length, sit > limit ? 1 : 0, `${where}: sits ${sit}, warnings ${warned}`);
        if (warned.length) assert.match(warned[0], new RegExp(`sits ${sit} shifts in a row, more than your limit of ${limit}`));
        checked++;
      }
    }
  assert.equal(checked, 300);
}

// 3. A live game started with a limit keeps to it, the sheet and the game agree, and a player out and back
// re-plans within it. A game started before the limit was set keeps its own plan.
{
  const { fives, players } = team(11);
  const ids = players.map((p) => p.id);
  const settings: BasketballSettings = { guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize: 2, groupLayout: "guards-front", halfMinutes: 20, shiftMinutes: 2.5, maxSitShifts: 3 };
  const input: RotationInput = { players, settings, order: fivesOrder(fives), homes: homeSpots(fives) };
  const sheet = fivesOf(buildRotation(input), players);
  assert.equal(longestSit(sheet, ids), 3);
  const start = live.startState(input);
  assert.deepEqual(start.turns?.fives.map((five) => [...five]), sheet.map((five) => [...five]), "the sheet and the game");
  let s = live.trackStints(live.startClock(start, 0));
  const seen: string[][] = [live.onCourtIds(s)];
  for (let i = 0; i < 15; i++) {
    if (s.phase === "halftime") s = live.startClock(s, 0);
    if (i === 3) s = live.takeOut(s, 0, "E1");
    else if (i === 6) s = live.putBack(s, 0, players.find((p) => p.id === "E1")!);
    else s = live.makeSub(live.nudgeClock({ ...s, runningSince: null }, 0, -150), 0);
    s = live.trackStints(s);
    if (i !== 3 && i !== 6) seen.push(live.onCourtIds(s));
  }
  // E1 sat while out; everyone else, never more than the limit plus a shift for the re-plan.
  assert.ok(longestSit(seen, ids.filter((id) => id !== "E1")) <= 4, `sat ${longestSit(seen, ids)}`);
  // Saved before the limit (no maxSitShifts in the game's settings): the plan made without one.
  const before = live.startState({ ...input, settings: { ...settings, maxSitShifts: undefined } });
  const offPlan = fivesOf(buildRotation({ ...input, settings: { ...settings, maxSitShifts: undefined } }), players);
  assert.deepEqual(before.turns?.fives.map((five) => [...five]), offPlan.map((five) => [...five]));
}
