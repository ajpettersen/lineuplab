// The court page draws what the library says, on every device, at every moment.
//
// Auditor 4's fail on PR 110: trade spots 3 and 5, Sub now, Sub now (the first five back). The open device drew
// the trade; a device opening the page then drew the starting spots, because the page only redrew when "who is
// on court" or "the coach's moved spots" changed, and for that game neither had.
//
// No browser runs in this repo's tests, so two things stand in for one:
//  1. The page takes its spots from drawnSpots (lib/basketball-court-drawing.ts) and from nowhere else. Checked
//     here by reading the page's source.
//  2. drawnSpots is played the way the page calls it: an "open device" that draws at every step of a game, and
//     a "fresh device" that draws the lineup from before tip-off and then receives the saved game. Both must
//     draw exactly courtSpots of the game as it stands.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addToCourt, bench, courtSpots, flexDone, makeSub, manualSub, moveOnCourt, onCourtIds, openSpots, putBack, settle, startClock, startState, subDue, takeOut, undoLast,
  type LiveState,
} from "../src/lib/basketball-live.ts";
import { plannedShifts, withOwnPlan } from "../src/lib/basketball-plan-edit.ts";
import { type BasketballPlayer, type CourtSpot, type RotationInput } from "../src/lib/basketball-rotation.ts";
import { drawnSpots, spotsById, type DrawnSpot } from "../src/lib/basketball-court-drawing.ts";

// ── 1. The page has one way to the spots. ──
{
  const page = readFileSync(new URL("../src/pages/basketball-court-display.tsx", import.meta.url), "utf8");
  assert.ok(/drawnSpots\(view, previousSpots\.current, lastDrawn\.current\)/.test(page), "the court page draws drawnSpots of the game as it stands");
  assert.ok(!/\bcourtSpots\b/.test(page), "the court page must not call courtSpots itself: take the spots from drawnSpots");
  assert.ok(!/const spots = useMemo/.test(page), "the court page must not hold its spots in a memo with its own redraw rule");
}

/** A device's court page, as far as the spots go: exactly the lines the page runs each time it draws. */
function device() {
  let previous: Map<string, CourtSpot> | null = null;
  let last: DrawnSpot[] | null = null;
  return (view: LiveState): DrawnSpot[] => {
    const spots = drawnSpots(view, previous, last);
    if (spots !== last) { last = spots; previous = spotsById(spots); }
    return spots;
  };
}
const show = (x: { spot: CourtSpot | null; id: string }[]) => x.map((p) => `${p.spot ?? "-"} ${p.id}`).join(", ");
const reload = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));
const NAMES = ["Avery", "Blake", "Emery", "Finley", "Gray", "Harper", "Indy", "Jules", "Kit", "Lane"];
const team = (n: number, homes = false): BasketballPlayer[] => NAMES.slice(0, n).map((name, i) => ({ id: name, name, role: "all", ...(homes && i % 3 === 0 ? { position: ((i % 5) + 1) as CourtSpot } : {}) }));
const input = (players: BasketballPlayer[], subSize: number): RotationInput => ({
  players, settings: { halfMinutes: 20, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize, groupLayout: "five-out" }, order: players.map((p) => p.id),
});

// ── 2. Auditor 4's repro, by name. ──
{
  const game = input(team(10), 5);
  const pre = startState(game);
  const open = device();
  assert.equal(show(open(pre)), "1 Avery, 2 Blake, 3 Emery, 4 Finley, 5 Gray");
  let s = startClock(pre, 0);
  s = moveOnCourt(settle(s, 5_000), 5_000, open(settle(s, 5_000)), "Emery", 5);
  assert.equal(show(open(s)), "1 Avery, 2 Blake, 3 Gray, 4 Finley, 5 Emery");
  s = makeSub(settle(s, 10_000), 10_000);
  open(s);
  s = makeSub(settle(s, 15_000), 15_000);
  assert.equal(show(open(s)), "1 Avery, 2 Blake, 3 Gray, 4 Finley, 5 Emery", "the open device keeps the trade");
  // A fresh device: the lineup from before tip-off first, then the saved game arrives.
  const fresh = device();
  assert.equal(show(fresh(startState(game))), "1 Avery, 2 Blake, 3 Emery, 4 Finley, 5 Gray");
  assert.equal(show(fresh(settle(reload(s), 16_000))), "1 Avery, 2 Blake, 3 Gray, 4 Finley, 5 Emery", "a fresh device draws the trade too");
  // Nothing changed: the page gets the very same list back, so it does not redraw.
  const once = fresh(settle(reload(s), 17_000));
  assert.equal(fresh(settle(reload(s), 18_000)), once);
}

// ── 3. Many games, a fresh device at every moment. ──
{
  let seed = 23;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let looks = 0, trades = 0, undos = 0, short = 0, sameFiveElsewhere = 0, late = 0;
  for (let g = 0; g < 300; g++) {
    const roster = team(7 + (g % 4), g % 4 === 3);
    const game = input(roster, 1 + (g % 5));
    const pre = startState(game);
    const label = `game ${g} (${game.settings.subSize} at a time, ${roster.length} players${g % 4 === 3 ? ", home spots" : ""})`;
    const open = device();
    const firstDrawing = show(open(pre));
    let s = startClock(pre, 0);
    let t = 0;
    for (let n = 0; n < 40 && s.phase !== "final"; n++) {
      t += 5_000 + Math.floor(rnd() * 140_000);
      s = settle(s, t);
      if (s.phase === "live") {
        const act = Math.floor(rnd() * 8);
        const on = onCourtIds(s), sitting = bench(s);
        if (act === 0 && on.length === 5) { const drawn = open(s); const a = drawn[Math.floor(rnd() * 5)]; const to = (1 + Math.floor(rnd() * 5)) as CourtSpot; if (a.spot !== to) { s = moveOnCourt(s, t, drawn, a.id, to); trades++; } }
        else if (act === 1 && on.length > 3) s = takeOut(s, t, on[Math.floor(rnd() * on.length)]);
        else if (act === 2 && s.outIds.length) s = putBack(s, t, roster.find((p) => p.id === s.outIds[0])!);
        else if (act === 3 && openSpots(s) > 0 && sitting.length) s = addToCourt(s, t, sitting[0]);
        else if (act === 4 && sitting.length && on.length === 5) s = manualSub(s, t, [...on.slice(1), sitting[0]]);
        else if (act === 5 && s.undo.length) { s = undoLast(s, t); undos++; }
        else if (act === 6 || subDue(s)) s = makeSub(s, t); // on time, or early ("Sub now")
      } else if (s.phase === "halftime") s = startClock(s, t);
      // What the game says, with nothing remembered.
      const want = show(courtSpots(s));
      looks++;
      if (onCourtIds(s).length < 5) short++;
      if (flexDone(s)) late++;
      // The device that was open all along.
      assert.equal(show(open(s)), want, `${label}, look ${n}: the open device`);
      // A device opening the page now: the lineup from before tip-off first, then the saved game.
      const fresh = device();
      assert.equal(show(fresh(startState(game))), firstDrawing, `${label}: before tip-off`);
      assert.equal(show(fresh(settle(reload(s), t))), want, `${label}, look ${n}: a fresh device`);
      // And one that draws the saved game straight away.
      assert.equal(show(device()(reload(s))), want, `${label}, look ${n}: a device with nothing drawn before`);
      if (want !== firstDrawing && [...onCourtIds(s)].sort().join() === [...onCourtIds(pre)].sort().join() && JSON.stringify(s.queues) === JSON.stringify(pre.queues)) sameFiveElsewhere++;
    }
  }
  assert.ok(looks > 5000 && trades > 300 && undos > 300 && short > 300 && late > 20, `enough of each: ${looks} looks, ${trades} trades, ${undos} undos, ${short} short-handed, ${late} in the closing five`);
  assert.ok(sameFiveElsewhere > 0, "the sweep reaches Auditor 4's case: the starting five, in starting order, at other spots");
  console.log(`basketball-court-drawing: ${looks} looks on an open and a fresh device, ${trades} trades, ${undos} undos, ${short} short-handed, ${late} in the closing five, ${sameFiveElsewhere} times the starting five stood elsewhere`);
}

// ── 4. A coach's own plan: the same five at other spots when a shift's time comes, with nothing pressed. ──
{
  const five = team(5);
  const game: RotationInput = { ...input(five, 5), settings: { ...input(five, 5).settings, shiftMinutes: 0.5, halfMinutes: 4, flexShifts: 0 } };
  const [a, b, c, d, e] = five.map((p) => p.id);
  const plan = plannedShifts(game).map((f, k) => (k === 0 ? [a, b, c, d, e] : k < 3 ? [c, b, a, d, e] : f));
  const pre = startState(withOwnPlan(game, plan));
  const live = startClock(pre, 0);
  const open = device();
  open(pre);
  assert.deepEqual(open(settle(live, 20_000)).map((x) => x.id), [a, b, c, d, e]);
  assert.deepEqual(open(settle(live, 38_000)).map((x) => x.id), [c, b, a, d, e], "the open device follows the plan's spots");
  const fresh = device();
  fresh(startState(withOwnPlan(game, plan)));
  assert.deepEqual(fresh(settle(reload(live), 38_000)).map((x) => x.id), [c, b, a, d, e], "and so does a fresh one");
}

console.log("basketball-court-drawing: ok");
