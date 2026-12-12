// Lineup suggestions from +/- (lib/basketball-suggest.ts): when a five is
// shown, how they're ranked, "no clear best", who's here, the pairs fallback,
// and that accepting one only sets the closing five.
import assert from "node:assert/strict";
import { DEFAULT_BASKETBALL_SETTINGS, type BasketballPlayer } from "../src/lib/basketball-rotation.ts";
import { type GameLog, type LogEvent } from "../src/lib/basketball-lineups.ts";
import { setFlexIds, startClock, startState } from "../src/lib/basketball-live.ts";
import { clearlyBetter, luckMargin, pairStats, suggestClosingFive } from "../src/lib/basketball-suggest.ts";

const A = ["a", "b", "c", "d", "e"];
const B = ["f", "g", "h", "i", "j"];
const ALL = [...A, ...B];

/** A game from stretches of play: who was on, for how long, and the points for and against in that time. */
function game(gameId: number, parts: { on: string[]; min: number; us?: number; them?: number }[]): GameLog {
  const events: LogEvent[] = [];
  let at = 0;
  for (const p of parts) {
    events.push({ kind: "lineup", at, on: p.on });
    if (p.us) events.push({ team: "us", pts: p.us, at: at + 1, on: p.on });
    if (p.them) events.push({ team: "them", pts: p.them, at: at + 2, on: p.on });
    at += p.min * 60;
  }
  return { gameId, gameSec: at, events };
}
const suggest = (games: GameLog[], availableIds = ALL, more: Partial<Parameters<typeof suggestClosingFive>[0]> = {}) =>
  suggestClosingFive({ games, availableIds, ...more });
const keys = (r: ReturnType<typeof suggest>) => r.candidates.map((c) => [...c.ids].sort().join(""));

// The luck margin: about ±11 at 55 points, ±5 at 12.
assert.ok(Math.abs(luckMargin(55) - 11.1) < 0.1);
assert.ok(Math.abs(luckMargin(12) - 5.2) < 0.1);

// 1. When a five is shown: 12 minutes together, in 2 games, at +3 or better. Each one short of that isn't.
{
  const other = { on: B, min: 14, us: 4, them: 4 }; // B is level: never a candidate
  const two = (min: number, plus: number) => [game(1, [{ on: A, min: min / 2, us: plus + 6, them: 6 }, other]), game(2, [{ on: A, min: min / 2 }, other])];
  assert.deepEqual(keys(suggest(two(12, 3))), ["abcde"], "12 minutes, 2 games, +3: shown");
  assert.deepEqual(keys(suggest(two(11, 10))), [], "11 minutes: not shown, however good");
  assert.deepEqual(keys(suggest(two(12, 2))), [], "+2: not shown");
  const oneGame = [game(1, [{ on: A, min: 20, us: 20, them: 2 }, other]), game(2, [other])];
  assert.deepEqual(keys(suggest(oneGame)), [], "one game only: not shown, however good");
  assert.equal(suggest(oneGame).status, "cannot-compare");
  const shown = suggest(two(12, 3));
  assert.equal(shown.status, "ok");
  const c = shown.candidates[0];
  assert.deepEqual([c.basis, c.confidence, c.plusMinus, c.pointsFor, c.pointsAgainst, c.seconds, c.games, c.per10], ["five", "early", 3, 9, 6, 720, 2, 2.5]);
  assert.equal(c.luck, 5.8, "±5.8 is luck over 15 points");
  assert.equal(c.clear, false, "+3 is inside it");
  assert.equal(c.minutes, undefined);
}

// 2. Ranking: a short hot streak doesn't beat a longer steady five (10 neutral minutes are added to each).
{
  const games = [
    game(1, [{ on: A, min: 6, us: 4, them: 0 }, { on: B, min: 15, us: 12, them: 3 }]),
    game(2, [{ on: A, min: 6, us: 2, them: 2 }, { on: B, min: 15, us: 4, them: 4 }]),
  ];
  const r = suggest(games);
  // A: +4 in 12 minutes (3.3 per 10). B: +9 in 30 (3.0 per 10). B is first.
  assert.deepEqual(keys(r), ["fghij", "abcde"]);
  assert.deepEqual(r.candidates.map((c) => c.per10), [3, 3.3], "the coach still sees the real per-10 figures");
  assert.equal(r.status, "no-clear-best", "and they can't be told apart beyond luck");
}

// 3. "Solid": 25 minutes, 3 games and a +/- beyond luck. Short of any one, it's an early read.
{
  const three = (us: number, them: number, gamesWithA = 3) =>
    [1, 2, 3].map((id) => game(id, id <= gamesWithA ? [{ on: A, min: 27 / gamesWithA, us: id === 1 ? us : 0, them: id === 1 ? them : 0 }, { on: B, min: 5 }] : [{ on: B, min: 5 }]));
  const solid = suggest(three(30, 10)).candidates[0];
  assert.deepEqual([solid.confidence, solid.clear, solid.plusMinus, solid.games], ["solid", true, 20, 3]);
  const lucky = suggest(three(24, 20)).candidates[0];
  assert.deepEqual([lucky.confidence, lucky.clear, lucky.plusMinus], ["early", false, 4], "+4 over 44 points is inside luck");
  const twoGames = suggest(three(30, 10, 2)).candidates[0];
  assert.deepEqual([twoGames.confidence, twoGames.games, twoGames.seconds], ["early", 2, 27 * 60], "2 games: early");
  const short = suggest([1, 2, 3].map((id) => game(id, [{ on: A, min: 8, us: id === 1 ? 30 : 0, them: id === 1 ? 10 : 0 }, { on: B, min: 5 }]))).candidates[0];
  assert.deepEqual([short.confidence, short.clear, short.seconds], ["early", true, 24 * 60], "24 minutes: early");
}

// 4. A season like AJ's: two set fives, +13 in 43.2 minutes over 3 games and +7 in 39.3 over 2. Both are ahead;
// the 6-point gap is inside luck, so there's no clear best, and mixed fives can't be compared.
{
  const games = [
    game(1, [{ on: A, min: 14.4, us: 14, them: 8 }, { on: B, min: 19.65, us: 16, them: 12 }]),
    game(2, [{ on: A, min: 14.4, us: 12, them: 8 }, { on: B, min: 19.65, us: 15, them: 12 }]),
    game(3, [{ on: A, min: 14.4, us: 11, them: 8 }, { on: ["a", "b", "c", "f", "g"], min: 5, us: 2, them: 6 }]),
  ];
  const r = suggest(games);
  assert.equal(r.status, "no-clear-best");
  assert.deepEqual(keys(r), ["abcde", "fghij"]);
  const [a, b] = r.candidates;
  assert.deepEqual([a.plusMinus, Math.round(a.seconds / 6) / 10, a.games, a.confidence, a.clear], [13, 43.2, 3, "solid", true]);
  assert.deepEqual([b.plusMinus, Math.round(b.seconds / 6) / 10, b.games, b.confidence, b.clear], [7, 39.3, 2, "early", false]);
  assert.equal(clearlyBetter(a, b), false);
  assert.equal(r.mixedComparable, false, "mixed fives haven't played together enough to compare");
  assert.equal(r.skipped, undefined);
  // Minutes are carried as information and change nothing: the same order whoever is owed.
  const minutes = Object.fromEntries(ALL.map((id) => [id, { playedSec: A.includes(id) ? 1500 : 600, targetSec: 1200 }]));
  const withMinutes = suggest(games, ALL, { minutes });
  assert.deepEqual(keys(withMinutes), ["abcde", "fghij"], "the five over their minutes still comes first");
  assert.deepEqual(withMinutes.candidates[0].minutes?.[0], { id: "a", playedSec: 1500, targetSec: 1200 });
  // The five planned now, for a side-by-side (one that has barely played has its own small numbers).
  const current = suggest(games, ALL, { currentIds: ["a", "b", "c", "f", "g"] }).current!;
  assert.deepEqual([current.plusMinus, current.seconds, current.games], [-4, 300, 1]);
  assert.deepEqual(suggest(games, ALL, { currentIds: ["a", "b", "c", "d", "j"] }).current?.seconds, 0, "never played together: zeros");
}

// 5. A clear best: the gap is bigger than both luck margins together.
{
  const games = [1, 2].map((id) => game(id, [{ on: A, min: 20, us: 20, them: 5 }, { on: B, min: 20, us: 10, them: 8 }]));
  const r = suggest(games);
  assert.equal(r.status, "ok");
  assert.deepEqual(keys(r), ["abcde", "fghij"]);
  assert.equal(clearlyBetter(r.candidates[0], r.candidates[1]), true);
  assert.equal(clearlyBetter(r.candidates[1], r.candidates[0]), false);

  // 6. Someone in the best five isn't here: the next five that's all here, and the best one is reported with who's missing.
  const noE = suggest(games, ALL.filter((id) => id !== "e"));
  assert.deepEqual(keys(noE), ["fghij"]);
  assert.equal(noE.status, "ok");
  assert.deepEqual([noE.skipped?.ids.join(""), noE.skipped?.missingIds, noE.skipped?.plusMinus], ["abcde", ["e"], 30]);
  assert.ok(noE.candidates.every((c) => !c.ids.includes("e")), "nobody is swapped into the five");
  // The worse five's player is out: nothing to report.
  const noJ = suggest(games, ALL.filter((id) => id !== "j"));
  assert.deepEqual(keys(noJ), ["abcde"]);
  assert.equal(noJ.skipped, undefined);
  // Neither five is all here, and the mixes haven't played together: can't compare, and the best is still reported.
  const neither = suggest(games, ALL.filter((id) => id !== "e" && id !== "j"));
  assert.deepEqual([neither.status, neither.candidates.length, neither.skipped?.missingIds], ["cannot-compare", 0, ["e"]]);
}

// 5b. "ok" needs the first to beat every candidate shown, not just the second. X is +50 in 40 minutes over
// 4 games and clearly better than Y (+15 in 40), but not than Z (+6 in 12 minutes over 2 games).
{
  const X = ["a", "b", "c", "d", "e"], Y = ["f", "g", "h", "i", "j"], Z = ["k", "l", "m", "n", "o"];
  const games = [1, 2, 3, 4].map((id) =>
    game(id, [
      { on: X, min: 10, us: 15, them: id <= 2 ? 5 : 0 },
      { on: Y, min: 10, us: id <= 2 ? 15 : 0, them: id <= 2 ? 7.5 : 0 },
      ...(id <= 2 ? [{ on: Z, min: 6, us: 7, them: 4 }] : []),
    ]),
  );
  const r = suggest(games, [...X, ...Y, ...Z]);
  assert.deepEqual(keys(r), ["abcde", "fghij", "klmno"]);
  const [x, y, z] = r.candidates;
  assert.deepEqual([x.plusMinus, x.seconds, x.games, y.plusMinus, y.seconds, z.plusMinus, z.seconds, z.games], [50, 2400, 4, 15, 2400, 6, 720, 2]);
  assert.equal(clearlyBetter(x, y), true);
  assert.equal(clearlyBetter(x, z), false, "Z has seen too few points to rule out");
  assert.equal(r.status, "no-clear-best");
  // Without Z here, X is clearly the best of what's shown.
  assert.equal(suggest(games, [...X, ...Y]).status, "ok");
}

// 5c. A logged lineup with someone in it twice isn't a five: never a candidate, never reported as skipped,
// and a game with only such lineups isn't a tracked game.
{
  const twice = ["a", "a", "b", "c", "d"];
  const games = [1, 2].map((id) => game(id, [{ on: twice, min: 20, us: 30, them: 2 }, { on: B, min: 20, us: 10, them: 6 }]));
  const r = suggest(games);
  assert.deepEqual(keys(r), ["fghij"]);
  assert.equal(r.skipped, undefined);
  assert.ok(r.candidates.every((c) => new Set(c.ids).size === 5));
  assert.deepEqual(keys(suggest(games, ["a", "b", "c", "d", "e"])), []);
  assert.equal(suggest([1, 2].map((id) => game(id, [{ on: twice, min: 20, us: 30, them: 2 }]))).status, "not-enough-games");
}

// 7. No five qualifies: a five built from pairs. Six players, every five of them 10 minutes over 2 games
// (under 12), so each pair has 40 minutes together. Everyone but f is good together.
{
  const six = ["a", "b", "c", "d", "e", "f"];
  const fivesOf = six.map((out) => six.filter((id) => id !== out));
  const games = [1, 2].map((id) => game(id, fivesOf.map((on) => ({ on, min: 5, us: on.includes("f") ? 2 : 6, them: on.includes("f") ? 3 : 2 }))));
  const pairs = new Map(pairStats(games).map((p) => [p.key, p]));
  assert.deepEqual([pairs.get("a,b")!.seconds, pairs.get("a,b")!.plusMinus, pairs.get("a,b")!.games], [2400, 2, 2], "a+b: 40 minutes, +8 without f, -6 with");
  assert.deepEqual([pairs.get("a,f")!.seconds, pairs.get("a,f")!.plusMinus], [2400, -8]);
  assert.equal(pairs.size, 15);

  const r = suggest(games, six);
  assert.equal(r.status, "ok");
  assert.deepEqual(keys(r), ["abcde"], "fives with f add up negative, so they're not offered");
  const c = r.candidates[0];
  assert.deepEqual([c.basis, c.confidence, c.clear], ["pairs", "early", false], "always an early read, never 'clear'");
  assert.deepEqual(c.pairs, { counted: 10, plusMinus: 20, seconds: 24000 });
  assert.deepEqual([c.seconds, c.plusMinus, c.games], [600, 8, 2], "and the five's own time together is shown: 10 minutes");
  assert.equal(r.mixedComparable, true);
  // Deliberate: fives from pairs are always "ok", up to 3 listed, every one an early read.
  {
    const allGood = [1, 2].map((id) => game(id, fivesOf.map((on) => ({ on, min: 5, us: on.includes("f") ? 5 : 6, them: 2 }))));
    const many = suggest(allGood, six);
    assert.deepEqual([many.status, many.candidates.length, many.candidates[0].ids.join("")], ["ok", 3, "abcde"]);
    assert.ok(many.candidates.every((x) => x.basis === "pairs" && x.confidence === "early" && !x.clear));
  }

  // Guard and front spots: with 2 guard spots and a, b, c all guards, a+b+c+d+e doesn't fit; every five that fits has f.
  const roles = { a: "guard", b: "guard", c: "guard", d: "front", e: "front", f: "front" } as const;
  const spots = suggest(games, six, { roles, guardSpots: 2, frontSpots: 3 });
  assert.deepEqual([spots.status, spots.candidates.length], ["cannot-compare", 0]);
  // With a and b the guards it fits, and guards come first.
  const fits = suggest(games, six, { roles: { ...roles, c: "front" }, guardSpots: 2, frontSpots: 3 });
  assert.deepEqual(fits.candidates[0].ids, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(suggest(games, six, { roles: { ...roles, a: "front", c: "front", e: "guard" }, guardSpots: 2, frontSpots: 3 }).candidates[0].ids, ["b", "e", "a", "c", "d"]);
  // Short of guards today (nobody fits the spots): any five.
  assert.deepEqual(keys(suggest(games, six, { roles: { ...roles, a: "front", b: "front", c: "front" }, guardSpots: 2, frontSpots: 3 })), ["abcde"]);

  // 8 of the 10 pairs must count. e is out and a new player is here: only 6 of the pairs have played together.
  const withNew = suggest(games, ["a", "b", "c", "d", "x", "y"]);
  assert.deepEqual([withNew.status, withNew.candidates.length, withNew.mixedComparable], ["cannot-compare", 0, false]);
  // Exactly 8 is enough: x has 20 minutes with a and with b (in 2 games), none with c or d.
  const withX = (on: string[]) => games.map((g, i) => game(g.gameId, [...fivesOf.map((five) => ({ on: five, min: 5, us: five.includes("f") ? 2 : 6, them: five.includes("f") ? 3 : 2 })), { on, min: 10, us: i === 0 ? 4 : 0 }]));
  const eight = suggest(withX(["a", "b", "x"]), ["a", "b", "c", "d", "x"]);
  assert.deepEqual([eight.status, keys(eight), eight.candidates[0]?.pairs?.counted, eight.candidates[0]?.seconds], ["ok", ["abcdx"], 8, 0], "8 pairs count; the five itself has never played together, and says so");
  // 7 isn't: x has only played with a.
  assert.equal(suggest(withX(["a", "x"]), ["a", "b", "c", "d", "x"]).status, "cannot-compare");
  // A pair with plenty of time but in one game only doesn't count.
  const oneGamePairs = suggest([game(1, fivesOf.map((on) => ({ on, min: 10, us: 6, them: 2 }))), game(2, [{ on: ["a", "b", "c", "d", "x"], min: 5 }])], six);
  assert.deepEqual([oneGamePairs.status, oneGamePairs.candidates.length], ["cannot-compare", 0]);
}

// 8. Fewer than 2 tracked games: not enough yet. A game with no log doesn't count as one.
{
  const one = game(1, [{ on: A, min: 20, us: 30, them: 2 }, { on: B, min: 20, us: 2, them: 2 }]);
  assert.deepEqual([suggest([one]).status, suggest([one]).candidates.length], ["not-enough-games", 0]);
  assert.equal(suggest([]).status, "not-enough-games");
  assert.equal(suggest([one, { gameId: 2, gameSec: 2400, events: [] }]).status, "not-enough-games");
  assert.equal(suggest([one, { ...one, gameId: 2 }]).status, "ok");
}

// 9. A basket taken back counts for nothing, for fives and for pairs.
{
  const base = [1, 2].map((id) => game(id, [{ on: A, min: 10, us: 4, them: 2 }, { on: B, min: 10 }]));
  const undone: GameLog = { ...base[0], events: [...base[0].events, { team: "us", pts: 0, at: 50, on: A }, { team: "them", pts: 3, at: 60, on: A }, { team: "them", pts: -3, at: 61, on: A }] };
  const c = suggest([undone, base[1]]).candidates[0];
  assert.deepEqual([c.plusMinus, c.pointsFor, c.pointsAgainst], [4, 8, 4]);
  assert.deepEqual(pairStats([undone, base[1]]).find((p) => p.key === "a,b")!.plusMinus, 4);
}

// 10. Accepting a suggestion only sets the closing five: the rotation, the plan and everyone's minutes stay as they were.
{
  const players: BasketballPlayer[] = ALL.map((id, i) => ({ id, name: id, role: i % 5 < 2 ? ("guard" as const) : ("front" as const), position: null }));
  const settings = { ...DEFAULT_BASKETBALL_SETTINGS, flexShifts: 1, flexMinutes: 1.5 };
  const s = startClock(startState({ players, order: ALL, settings }), 0);
  const games = [1, 2].map((id) => game(id, [{ on: B, min: 20, us: 20, them: 5 }, { on: A, min: 20, us: 10, them: 8 }]));
  const pick = suggest(games, ALL, { roles: Object.fromEntries(players.map((p) => [p.id, p.role])) }).candidates[0];
  assert.deepEqual(pick.ids, ["f", "g", "h", "i", "j"], "guards first");
  const accepted = setFlexIds(s, pick.ids);
  assert.deepEqual(accepted.flexIds, pick.ids);
  const { flexIds: _was, ...before } = s;
  const { flexIds: _now, ...after } = accepted;
  assert.deepEqual(after, before, "nothing else in the game changed");
}

// Home spots: carried as information (where the five would stand, who'd be out of range). Never drops or reorders a five.
{
  const games = [game(1, [{ on: A, min: 8, us: 12, them: 4 }, { on: B, min: 8, us: 4, them: 4 }]), game(2, [{ on: A, min: 8, us: 6, them: 2 }, { on: B, min: 8 }])];
  const plain = suggest(games);
  assert.equal(plain.candidates[0].spots, undefined, "no home spots: nothing added");
  assert.equal(plain.candidates[0].outOfRange, undefined);
  // Nobody in the five has a home spot: still nothing added.
  assert.deepEqual(suggest(games, ALL, { homes: { f: 1 } }), plain);
  // A five that fits: each at home, nobody out of range.
  const fits = suggest(games, ALL, { homes: { a: 5, b: 4, c: 3, d: 2, e: 1 } });
  assert.deepEqual(fits.candidates[0].spots, [{ spot: 1, id: "e" }, { spot: 2, id: "d" }, { spot: 3, id: "c" }, { spot: 4, id: "b" }, { spot: 5, id: "a" }]);
  assert.deepEqual(fits.candidates[0].outOfRange, []);
  // A five that can't fit (three 1s, two 3s) is still suggested, with the same numbers, and says who is out of range.
  const tight = suggest(games, ALL, { homes: { a: 1, b: 1, c: 1, d: 3, e: 3 } });
  const { spots: _s, outOfRange, ...rest } = tight.candidates[0];
  assert.deepEqual(rest, plain.candidates[0], "same five, same numbers, same order");
  assert.deepEqual(outOfRange, [{ id: "c", home: 1, spot: 3, stepsOver: 1 }, { id: "e", home: 3, spot: 5, stepsOver: 1 }]);
  assert.equal(tight.status, plain.status);
  // A player with no home spot is fine anywhere in their own group's spots.
  const grouped = suggest(games, ALL, {
    roles: { a: "guard", b: "guard", c: "front", d: "front", e: "front" },
    homes: { a: 1, b: 2, c: 3, d: 4 },
    groupSpots: { guard: [1, 2], front: [3, 4, 5] },
  });
  assert.deepEqual(grouped.candidates[0].spots?.find((x) => x.id === "e"), { spot: 5, id: "e" });
  assert.deepEqual(grouped.candidates[0].outOfRange, []);
}

console.log("basketball-suggest: ok");
