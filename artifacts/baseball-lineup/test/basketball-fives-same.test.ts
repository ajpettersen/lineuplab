// Five at a time must not change by accident with 10 or more here, nor in a game
// that was already under way with fewer (6 to 9 here now go spot by spot, see
// basketball-fives-matrix). Every plan and a long scripted game for 5–14 players
// (absences, shift lengths, flex, quarters, layouts), boiled down to one
// fingerprint, the same as main at 953cdf9 gives. Only update it when that is
// meant to change: the test prints the new one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fivesFromOrder, fivesOrder, homeSpots, savedFives, settleFives } from "../src/lib/basketball-fives.ts";
import * as live from "../src/lib/basketball-live.ts";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance.ts";
import { buildRotation, spotsByShift, type BasketballPlayer, type BasketballSettings, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";

const EXPECTED = "b5f251d3d2ef436429a018693c5ebafa30ab3b0269b332516df9ad87ca17b33e";

let seed = 11;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const upTo = (n: number) => Math.floor(random() * n);
const hash = createHash("sha256");
// Keys in order, so only the values count; spotPlan and bySpot are new and must be off here.
const add = (x: unknown) => hash.update(JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, w]) => !(k === "spotPlan" && w === null) && !(k === "bySpot" && w === false)).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));

let plans = 0;
let steps = 0;
for (let roster = 5; roster <= 14; roster++)
  for (const out of [0, 1, 2, 4])
    for (const shiftMinutes of [2, 2.5, 3, 5])
      for (const flex of [{ flexShifts: 0 }, { flexShifts: 1 }, { flexShifts: 1, flexMinutes: 1.5 }])
        for (const period of [{ halfMinutes: 20, periods: 2 }, { halfMinutes: 8, periods: 4 }]) {
          if (roster - out < 5) continue;
          const players: BasketballPlayer[] = Array.from({ length: roster }, (_, i) => ({ id: `p${i}`, name: `N${(i * 5) % 17}`, role: upTo(2) ? "guard" : "front", big: upTo(3) === 0, position: ([null, null, "1", "2"] as const)[upTo(4)] }));
          const groupLayout = (["guards-front", "guards-forwards-center", "perimeter-bigs", "five-out"] as const)[upTo(4)];
          const settings: BasketballSettings = { guardSpots: 2, frontSpots: 3, shiftMinutes, ...flex, ...period, subSize: 5, groupLayout };
          const order = players.map((p) => p.id).map((id) => ({ id, r: random() })).sort((a, b) => a.r - b.r).map((x) => x.id);
          const absentIds = order.filter((_, i) => i % 3 === 1).slice(0, out);
          const here = order.filter((id) => !absentIds.includes(id));
          // The fives set with everyone here, then some are out; and worked out from the order.
          const full = fivesFromOrder(players, settings, order, []);
          for (const fives of [settleFives(full, here), fivesFromOrder(players, settings, order, absentIds)]) {
            // A saved game (as main saves it, up to one open spot) reads back the same.
            const second = fives.second.map((id) => id ?? fives.first[0]!);
            if (fives.second.filter((id) => !id).length < 2) add(savedFives([fives.first as string[], second], 5, fivesOrder(fives), here));
            const input: RotationInput = { players, settings, order: fivesOrder(fives), homes: homeSpots(fives), absentIds, flexIds: upTo(2) ? here.slice(0, 5) : null, pairing: { neverTogether: [[here[0], here[1]]], atLeastOne: [] } };
            const plan = buildRotation(input);
            if (here.length >= 10) add([fives, plan, [...spotsByShift(plan, players)].map(([k, v]) => [k, [...v]])]);
            plans++;

            // With fewer than 10, a game saved before: the fives as one queue, nothing laid out ahead.
            const start = live.startState(input);
            const saved = here.length >= 10 ? start : { ...start, queues: [fivesOrder(fives).filter((id) => here.includes(id))], bySpot: undefined, turns: undefined };
            let s = live.trackStints(live.startClock(saved, 0));
            let previous: Map<string, CourtSpot> | null = null;
            for (let i = 0; i < 24; i++) {
              const a = here[upTo(here.length)];
              const b = here[upTo(here.length)];
              const move = i % 2 === 0 ? 0 : upTo(13);
              if (s.phase === "halftime") s = live.startClock(s, 0);
              if (move === 0) s = live.makeSub(live.nudgeClock({ ...s, runningSince: null }, 0, -shiftMinutes * 60), 0);
              else if (move === 1) s = live.swapPlayers(s, 0, a, b);
              else if (move === 2) s = live.takeOut(s, 0, a);
              else if (move === 3) s = live.putBack(s, 0, players.find((p) => p.id === (absentIds[0] ?? a))!);
              else if (move === 4) s = live.undoLast(s, 0);
              else if (move === 5) s = live.moveOnCourt(s, 0, live.courtSpots(s, previous), a, (1 + upTo(5)) as CourtSpot);
              else if (move === 6) s = live.manualSub(s, 0, [...here].reverse().slice(0, 5));
              else if (move === 7) s = live.setNextFive(s, here.slice(2, 7));
              else if (move === 8) for (let f = 0; f < 5; f++) s = live.addFoul(s, a, 1, 0);
              else if (move === 9) s = live.skipSub(s, 0);
              else if (move === 10) s = live.addFoul(s, a, -1, 0);
              else if (move === 11) s = live.setSubSize(s, 5);
              else if (i > 18) s = live.applyRebalance(s, 0, live.planRebalance(s, new Map(here.map((id) => [id, { targetSec: 900 }])), DEFAULT_REBALANCE_RULES));
              s = live.trackStints(s);
              const spots = live.courtSpots(s, previous);
              previous = new Map(spots.flatMap((x) => (x.spot ? [[x.id, x.spot]] : [])));
              add([live.onCourtIds(s), spots, live.courtSpots(JSON.parse(JSON.stringify(s))), live.nextSubPairs(s), live.nextSub(s), live.subDue(s), s.queues, s.starts, s.subsMade, s.outIds, s.playedSec]);
              if (i % 6 === 0) add(live.projectMinutes(s));
              steps++;
            }
            add(s);
          }
        }
const actual = hash.digest("hex");
assert.equal(actual, EXPECTED, `Five at a time changed (${plans} plans, ${steps} steps). New fingerprint: ${actual}`);
console.log(`basketball-fives-same: ${plans} plans and ${steps} live steps match`);
