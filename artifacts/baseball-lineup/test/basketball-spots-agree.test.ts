// Every screen shows the same court spots.
//
// The game page (and the printed sheet) lays each five out with spotsByShift:
// whoever stays on keeps their spot. This test plays whole games and checks
// that every other reader says the same thing at every sub time:
//
//   floor     the court drawing on the device that has been open all game
//   reload    the court drawing after a reload, or on a second device
//             (the saved game only, nothing remembered by the page)
//   pairs     the next-sub line: whoever goes in takes the spot of whoever
//             they go in for
//   subs      the Subs tab (and the Rebalance preview's starting plan), read
//             at tip-off and again at every sub time
//
// and that from Start on the saved game always carries its floor, so no
// reader has to place a five with nothing drawn before.
//
// Then the same with the coach changing things mid game: moving a player on
// the floor, taking a player out (and putting them back), picking their own
// five for the next sub, and a manual sub. The game page can't know about
// those, so there the readers are checked against each other: reload, pairs
// and the Subs tab must agree with the floor as it's drawn; a moved player
// stays where they were put for as long as they're on; and a player the coach
// sent in for someone takes exactly that spot. Every game ends with a closing
// five (when it has a flex) and a sub in overtime.
//
// It counts instead of stopping at the first miss. The normal run plays a
// fixed sample of the games; SPOTS_FULL=1 plays all 600 (several minutes).
// SPOTS_VERBOSE=1 lists the first few misses of each kind, and
// SPOTS_ONLY="five-out, 10 players" plays just the games whose name starts so.
import { fivesFromOrder, fivesOrder, homeSpots, moveToSpot, tradeFives } from "../src/lib/basketball-fives.ts";
import {
  addOvertime,
  bench,
  courtSpots,
  floorNow,
  makeSub,
  manualSub,
  moveOnCourt,
  nextSubPairs,
  onCourtIds,
  putBack,
  setFlexIds,
  setNextFive,
  settle,
  spotsNow,
  startClock,
  startState,
  takeOut,
  upcomingPlan,
  upcomingSubs,
  type LiveState,
} from "../src/lib/basketball-live.ts";
import {
  GROUP_LAYOUT_IDS,
  buildRotation,
  gameLength,
  groupsFor,
  minutesBefore,
  shiftSlots,
  spotsByShift,
  type BasketballPlayer,
  type BasketballSettings,
  type CourtSpot,
  type GroupLayoutId,
  type RotationInput,
} from "../src/lib/basketball-rotation.ts";

type Spots = Record<string, number>; // player id → spot
type Check = "floor" | "reload" | "pairs" | "subs at tip-off" | "subs later" | "plan" | "moved stays" | "in takes that spot" | "closing five" | "overtime sub" | "saved floor in use";
type Kind = "as planned" | "coach moved a player" | "player taken out" | "taken out, put back" | "coach's own next five" | "manual sub";

// Names out of alphabetical order on purpose: spots are handed out by name.
const NAMES = ["Morgan", "Avery", "Jordan", "Casey", "Drew", "Riley", "Quinn", "Blake", "Harper", "Emery", "Sage", "Finley"];

function roster(layout: GroupLayoutId, n: number, tags: boolean): BasketballPlayer[] {
  const groups = groupsFor({ groupLayout: layout, guardSpots: 2, frontSpots: 3 });
  // Shared out by how many spots each group has; every group gets at least one more than it needs where it can.
  const counts = groups.map((g) => Math.max(g.spots.length + 1, Math.floor((n * g.spots.length) / 5)));
  while (counts.reduce((a, b) => a + b, 0) > n) counts[counts.indexOf(Math.max(...counts))]--;
  while (counts.reduce((a, b) => a + b, 0) < n) counts[counts.length - 1]++;
  const out: BasketballPlayer[] = [];
  groups.forEach((g, gi) => {
    for (let k = 0; k < counts[gi]; k++) {
      const i = out.length;
      const p: BasketballPlayer = { id: `p${i}`, name: NAMES[i], role: g.key };
      if ((g.key === "front" || g.key === "all") && k % 3 === 2) p.big = true;
      // Guards with a spot of their own (the 1 or the 2), as coaches tag them.
      if (tags && g.key === "guard" && k < 2) p.position = (k === 0 ? "2" : "1") as BasketballPlayer["position"];
      out.push(p);
    }
  });
  return out;
}

interface Scenario {
  label: string;
  input: RotationInput;
}

function scenarios(): Scenario[] {
  const list: Scenario[] = [];
  for (const layout of GROUP_LAYOUT_IDS) {
    for (let n = 8; n <= 12; n++) {
      for (let subSize = 1; subSize <= 5; subSize++) {
        for (const periods of [2, 4]) {
          for (const placed of [false, true]) {
            for (const tags of [false, true]) {
              if (tags && !groupsFor({ groupLayout: layout, guardSpots: 2, frontSpots: 3 }).some((g) => g.key === "guard")) continue;
              const players = roster(layout, n, tags);
              const settings: BasketballSettings = periods === 2
                ? { halfMinutes: 20, periods: 2, shiftMinutes: 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize, groupLayout: layout }
                : { halfMinutes: 8, periods: 4, shiftMinutes: 2, guardSpots: 2, frontSpots: 3, flexShifts: 0, subSize, groupLayout: layout };
              const order = players.map((p) => p.id);
              let input: RotationInput = { players, settings, order };
              if (placed && subSize === 5) {
                // The coach's own fives, with two players traded between them.
                const fives = fivesFromOrder(players, settings, order, []);
                const a = fives.first[0];
                const b = fives.second.find((id): id is string => typeof id === "string");
                const mine = a && b ? tradeFives(fives, a, b) : fives;
                input = { players, settings, order: fivesOrder(mine), homes: homeSpots(mine) };
              } else if (placed) {
                // The coach put the starter at the 1 at the 4 instead.
                const start = Object.fromEntries(courtSpots(startState(input)).flatMap((x) => (x.spot ? [[x.id, x.spot]] : []))) as Record<string, CourtSpot>;
                const first = Object.keys(start).find((id) => start[id] === 1);
                if (!first || Object.keys(start).length < 5) continue;
                input = { ...input, starterSpots: moveToSpot(start, first, 4) };
              }
              list.push({
                label: `${layout}, ${n} players, ${subSize} at a time, ${periods === 2 ? "halves" : "quarters"}${placed ? ", starters placed" : ""}${tags ? ", guards tagged" : ""}`,
                input,
              });
            }
          }
        }
      }
    }
  }
  return list;
}

// ── Counting ──────────────────────────────────────────────────────────────
const tally = new Map<string, { checked: number; missed: number; games: Set<string>; badGames: Set<string>; examples: string[] }>();
function count(kind: Kind, check: Check, game: string, ok: boolean, detail: () => string) {
  const key = `${kind} | ${check}`;
  const t = tally.get(key) ?? { checked: 0, missed: 0, games: new Set(), badGames: new Set(), examples: [] };
  tally.set(key, t);
  t.checked++;
  t.games.add(game);
  if (ok) return;
  t.missed++;
  t.badGames.add(game);
  if (t.examples.length < 3) t.examples.push(`${game}: ${detail()}`);
}
let differentFive = 0;

const asSpots = (list: { spot: CourtSpot | null; id: string }[]): Spots => Object.fromEntries(list.flatMap((x) => (x.spot ? [[x.id, x.spot]] : [])));
const bySpot = (five: string[]): Spots => Object.fromEntries(five.map((id, k) => [id, k + 1]));
const same = (a: Spots, b: Spots) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const show = (a: Spots) => Object.entries(a).sort((x, y) => x[1] - y[1]).map(([id, spot]) => `${spot} ${id}`).join(", ");
const reloaded = (s: LiveState): LiveState => JSON.parse(JSON.stringify(s));

/** The court drawing as the page keeps it (pages/basketball-court-display.tsx): it remembers the last spots it drew. */
class Floor {
  previous: Map<string, CourtSpot> | null = null;
  draw(s: LiveState): { spot: CourtSpot | null; id: string }[] {
    const next = courtSpots(s, this.previous);
    this.previous = new Map(next.filter((x) => x.spot !== null).map((x) => [x.id, x.spot as CourtSpot]));
    return next;
  }
  /** The page's takeSpots: whoever goes in gets the spot of the player they go in for. */
  takeSpots(pairs: { in: string; out: string }[]) {
    const map = this.previous;
    if (!map) return;
    for (const p of pairs) {
      const [a, b] = [map.get(p.in), map.get(p.out)];
      map.delete(p.in);
      map.delete(p.out);
      if (b) map.set(p.in, b);
      if (a) map.set(p.out, a);
    }
  }
  /** The page's Sub made button. */
  subMade(s: LiveState, now: number): LiveState {
    if (s.nextFive || spotsNow(s)) this.takeSpots(nextSubPairs(s));
    return makeSub(s, now);
  }
}

/** One game, start to finish, subs on time. `event` happens once, mid shift, at the given shift. */
function play(sc: Scenario, kind: Kind, eventShift: number | null) {
  const { input, label } = sc;
  const settings = input.settings;
  const slots = shiftSlots(settings);
  const startMs = (i: number) => (minutesBefore(settings, slots[i].period) + slots[i].startMin) * 60_000;
  const plan = spotsByShift(buildRotation(input), input.players);
  const planAt = (i: number): Spots | null => {
    const m = plan.get(i);
    return m ? Object.fromEntries([...m].map(([spot, id]) => [id, spot])) : null;
  };

  // With home spots saved on players the placement rule may move someone who stays on (lib/basketball-placement.ts);
  // without them, whoever stays on in the closing five keeps their spot.
  const homeRule = input.players.some((p) => p.position);
  const floor = new Floor();
  let s = startState(input);
  let drawn = asSpots(floor.draw(s));
  /** After the coach's own change the game page no longer applies: readers are checked against the floor. */
  let offPlan = false;
  let moved: { id: string; spot: number } | null = null;
  /** A player the coach sent in for someone: they take exactly that spot (checked once, at shift `by`). */
  let sent: { id: string; spot: number; by: number } | null = null;
  let back: { shift: number; player: BasketballPlayer } | null = null;
  const sentCheck = (i: number) => {
    if (!sent || sent.by !== i) return;
    const x = sent;
    sent = null;
    const again = asSpots(courtSpots(reloaded(s), null));
    count(kind, "in takes that spot", label, drawn[x.id] === x.spot && again[x.id] === x.spot, () => `shift ${i}: ${x.id} was sent in at the ${x.spot}; floor ${drawn[x.id]}, after a reload ${again[x.id]}`);
  };
  /** The next-sub line against two floors: a player coming on at a spot someone left is paired with them. */
  const pairsCheck = (pairs: { in: string; out: string }[], was: Spots, now: Spots, when: string) => {
    const expected = Object.keys(now).filter((id) => was[id] === undefined).flatMap((id) => {
      const out = Object.keys(was).find((x) => was[x] === now[id]);
      return out && now[out] === undefined ? [`${id} for ${out}`] : [];
    });
    const said = pairs.map((p) => `${p.in} for ${p.out}`);
    const real = pairs.every((p) => now[p.in] !== undefined && was[p.in] === undefined && was[p.out] !== undefined && now[p.out] === undefined);
    count(kind, "pairs", label, real && expected.every((x) => said.includes(x)), () => `${when}: line says ${said.join(", ")}; before ${show(was)}; after ${show(now)}`);
  };
  /** What the Subs tab said at some earlier time about each later sub: shift → spots. */
  const promised: { check: Check; from: number; rows: Map<number, Spots> }[] = [];

  const truthAt = (i: number): Spots | null => (offPlan ? drawn : planAt(i));
  const readAll = (i: number, when: string) => {
    const truth = truthAt(i);
    if (!truth) return;
    if (!offPlan && !same(Object.fromEntries(onCourtIds(s).map((id) => [id, 0])), Object.fromEntries(Object.keys(truth).map((id) => [id, 0])))) {
      differentFive++;
      return;
    }
    count(kind, "floor", label, same(drawn, truth), () => `${when}: floor ${show(drawn)}; game page ${show(truth)}`);
    // Once the game has started, a device that opens it never has to place the five from nothing: it reads the
    // saved floor (or, following a full plan, the plan's own order). So the placement rule's stopgap for "nothing
    // drawn before" (coachPins with no previous, lib/basketball-placement.ts) is not reached mid game.
    if (s.phase !== "pregame") {
      const fresh = reloaded(s);
      count(kind, "saved floor in use", label, !!fresh.script || floorNow(fresh) !== null, () => `${when}: no saved floor for ${onCourtIds(s).join(", ")}`);
    }
    const again = asSpots(courtSpots(reloaded(s), null));
    count(kind, "reload", label, same(again, truth), () => `${when}: after a reload ${show(again)}; ${offPlan ? "floor" : "game page"} ${show(truth)}`);
    if (moved && onCourtIds(s).includes(moved.id)) {
      const m = moved;
      count(kind, "moved stays", label, drawn[m.id] === m.spot && again[m.id] === m.spot, () => `${when}: ${m.id} was put at the ${m.spot}; floor ${drawn[m.id]}, after a reload ${again[m.id]}`);
    } else {
      moved = null;
    }
  };
  /** What was promised for shift `i` against what the floor shows once it's there. */
  const keepPromises = (i: number) => {
    for (const p of promised) {
      const said = p.rows.get(i);
      const truth = truthAt(i);
      if (!said || !truth) continue;
      count(kind, p.check, label, same(said, truth), () => `sub at shift ${i}, read at shift ${p.from}: Subs tab ${show(said)}; ${offPlan ? "floor" : "game page"} ${show(truth)}`);
    }
  };
  const readSubsTab = (check: Check, from: number) => {
    const rows = new Map<number, Spots>();
    for (const row of upcomingSubs(reloaded(s))) if (!row.flex && row.five.length === 5 && !rows.has(row.shift)) rows.set(row.shift, bySpot(row.five));
    promised.push({ check, from, rows });
    // The Rebalance preview starts from upcomingPlan: the same fives in the same spot order.
    const p = upcomingPlan(reloaded(s));
    let k = 0;
    for (let i = p.firstShift; i < slots.length && k < p.shifts.length; i++) {
      if (slots[i].flex) continue;
      const five = p.shifts[k++];
      const said = rows.get(i);
      if (said && five.length === 5) count(kind, "plan", label, same(bySpot(five), said), () => `shift ${i}: Rebalance plan ${show(bySpot(five))}; Subs tab ${show(said)}`);
    }
  };

  readAll(0, "before tip-off");
  s = startClock(s, 0);
  s = settle(s, 10_000);
  drawn = asSpots(floor.draw(s));
  readAll(0, "after Start");
  readSubsTab("subs at tip-off", 0);

  let did = false;
  for (let i = 1; i < slots.length; i++) {
    if (slots[i].flex || slots[i].period > (settings.periods ?? 2)) break;
    const now = startMs(i) + 1000;
    // The coach's own change, in the middle of the shift before this sub.
    if (!did && eventShift !== null && i - 1 === eventShift && s.phase === "live") {
      did = true;
      const mid = now - 30_000;
      s = settle(s, mid);
      const on = floor.draw(s);
      const last = bench(s).slice(-1)[0];
      if (kind === "coach moved a player") {
        const a = on.find((x) => x.spot === 2);
        if (a) {
          s = moveOnCourt(s, mid, on, a.id, 5);
          moved = { id: a.id, spot: 5 };
        }
      } else if (kind === "player taken out" || kind === "taken out, put back") {
        const a = on.find((x) => x.spot === 3) ?? on[0];
        s = takeOut(s, mid, a.id);
        if (kind === "taken out, put back") back = { shift: i + 1, player: input.players.find((p) => p.id === a.id)! };
      } else if (kind === "coach's own next five") {
        // One bench player for the player at the 4, at the next sub; everyone else stays on.
        const a = on.find((x) => x.spot === 4);
        if (a && last) {
          s = setNextFive(s, on.map((x) => (x.id === a.id ? last : x.id)), [{ in: last, out: a.id }]);
          sent = { id: last, spot: 4, by: i };
        }
      } else if (kind === "manual sub") {
        // The page's own order: the drawing takes the spots, then the sub is made.
        const a = on.find((x) => x.spot === 1);
        if (a && last) {
          const chosen = [{ in: last, out: a.id }];
          floor.takeSpots(chosen);
          s = manualSub(s, mid, on.map((x) => (x.id === a.id ? last : x.id)), chosen);
          sent = { id: last, spot: 1, by: i - 1 };
        }
      }
      offPlan = true;
      drawn = asSpots(floor.draw(s));
      readAll(i - 1, `shift ${i - 1}, right after the coach's change`);
      sentCheck(i - 1);
      // From here the Subs tab is read fresh: it has to match the floor as it goes on.
      promised.length = 0;
      readSubsTab("subs later", i - 1);
    }
    // A player who was taken out comes back, in the middle of a later shift.
    if (back && i - 1 === back.shift && s.phase === "live") {
      const mid = now - 30_000;
      s = putBack(settle(s, mid), mid, back.player);
      back = null;
      drawn = asSpots(floor.draw(s));
      readAll(i - 1, `shift ${i - 1}, right after the player came back`);
      promised.length = 0;
      readSubsTab("subs later", i - 1);
    }
    // To this sub time (through a break if there is one).
    s = settle(s, now);
    if (s.phase === "halftime") s = startClock(s, now - 500);
    s = settle(s, now);
    if (s.phase !== "live") break;
    if (!offPlan && i > 1) readSubsTab("subs later", i);
    // The next-sub line: whoever goes in takes the spot of whoever they go in for.
    const pairs = s.subsMade < i ? nextSubPairs(s) : [];
    const before = drawn;
    for (let guard = 0; s.subsMade < i && guard < 6; guard++) s = floor.subMade(s, now);
    drawn = asSpots(floor.draw(s));
    const truth = truthAt(i);
    const was = offPlan ? before : planAt(i - 1);
    if (truth && was && pairs.length) pairsCheck(pairs, was, truth, `sub at shift ${i}`);
    readAll(i, `after the sub at shift ${i}`);
    sentCheck(i);
    keepPromises(i);
  }

  // The closing five: three who are on and two from the bench, picked just before the flex.
  const flexAt = slots.findIndex((x) => x.flex);
  if (flexAt > 0 && s.phase === "live" && slots[flexAt].period === s.half) {
    const now = startMs(flexAt) + 1000;
    s = settle(s, now - 5000);
    const on = floor.draw(s).filter((x) => x.spot !== null).map((x) => x.id);
    s = setFlexIds(s, [...on.slice(0, 3), ...bench(s).slice(0, 2)]);
    s = settle(s, now);
    if (s.phase === "live") {
      const row = upcomingSubs(reloaded(s)).find((x) => x.flex);
      const pairs = nextSubPairs(s);
      const before = drawn;
      s = floor.subMade(s, now);
      drawn = asSpots(floor.draw(s));
      const again = asSpots(courtSpots(reloaded(s), null));
      const said = row ? bySpot(row.five) : {};
      count(kind, "closing five", label, same(said, drawn) && same(again, drawn) && (homeRule || on.slice(0, 3).every((id) => drawn[id] === before[id])), () => `Subs tab ${show(said)}; floor ${show(drawn)}; after a reload ${show(again)}; before ${show(before)}`);
      if (pairs.length) pairsCheck(pairs, before, drawn, "closing five");
    }
  }

  // Overtime: no planned subs, so the coach subs by hand, one bench player for the player at the 2.
  const end = gameLength(settings) * 60_000;
  for (let guard = 0; guard < 6 && s.phase !== "final"; guard++) {
    s = settle(s, end + 1000);
    if (s.phase === "halftime") s = startClock(s, end);
  }
  if (s.phase === "final") {
    s = startClock(addOvertime(s, 3), end + 60_000);
    const mid = end + 90_000;
    s = settle(s, mid);
    const on = floor.draw(s);
    const a = on.find((x) => x.spot === 2);
    const inn = bench(s)[0];
    if (a && inn && s.phase === "live") {
      const chosen = [{ in: inn, out: a.id }];
      floor.takeSpots(chosen);
      s = manualSub(s, mid, on.map((x) => (x.id === a.id ? inn : x.id)), chosen);
      drawn = asSpots(floor.draw(s));
      const again = asSpots(courtSpots(reloaded(s), null));
      const kept = on.every((x) => x.id === a.id || drawn[x.id] === x.spot);
      count(kind, "overtime sub", label, drawn[inn] === 2 && kept && same(again, drawn), () => `${inn} for ${a.id} at the 2: floor ${show(drawn)}; after a reload ${show(again)}`);
    }
  }
}

const every = scenarios();
const full = !!process.env.SPOTS_FULL;
// The sample: every 13th game, which walks through every layout, roster size, sub size and both formats.
const all = every.filter((sc, k) => (process.env.SPOTS_ONLY ? sc.label.startsWith(process.env.SPOTS_ONLY) : full || k % 13 === 0));
const KINDS: Kind[] = ["coach moved a player", "player taken out", "taken out, put back", "coach's own next five", "manual sub"];
all.forEach((sc, k) => {
  play(sc, "as planned", null);
  // The full sweep makes each change early and later; the sample alternates.
  for (const at of full ? [1, 3] : [k % 2 ? 3 : 1]) for (const kind of KINDS) play(sc, kind, at);
});

// ── Report ────────────────────────────────────────────────────────────────
const verbose = !!process.env.SPOTS_VERBOSE;
let missed = 0;
console.log(`basketball-spots-agree: ${all.length} of ${every.length} games (layout × 8–12 players × 1–5 at a time × halves/quarters × starters placed or not × guards tagged or not)${full ? "" : "; SPOTS_FULL=1 plays them all"}`);
console.log("what is compared                              | misses / checks | games with a miss / games");
for (const [key, t] of [...tally].sort()) {
  missed += t.missed;
  console.log(`${key.padEnd(45)} | ${String(t.missed).padStart(6)} / ${String(t.checked).padEnd(6)} | ${String(t.badGames.size).padStart(4)} / ${t.games.size}`);
  if (verbose) for (const e of t.examples) console.log(`    e.g. ${e}`);
}
if (differentFive) console.log(`(${differentFive} sub times left out: the game and the game page had different players on, which is a different problem)`);
if (missed) {
  console.log(`basketball-spots-agree: FAILED, ${missed} misses`);
  process.exit(1);
}
console.log("basketball-spots-agree: all checks passed");
