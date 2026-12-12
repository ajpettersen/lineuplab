// The closing-five card is made from earlier games only (Auditor, 2026-12-06):
// today's game doesn't count toward the floors the moment it starts.
import assert from "node:assert/strict";
import { type GameLog, type LogEvent } from "../src/lib/basketball-lineups.ts";
import { suggestClosingFive } from "../src/lib/basketball-suggest.ts";
import { earlierGames } from "../src/lib/basketball-suggest-games.ts";

const A = ["a", "b", "c", "d", "e"];
const B = ["f", "g", "h", "i", "j"];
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
const suggest = (games: GameLog[]) => suggestClosingFive({ games, availableIds: [...A, ...B] });

// One earlier game with a five at +9 in 16:40; today's game (id 7) has just started with that five on.
const earlier = game(1, [{ on: A, min: 16 + 40 / 60, us: 15, them: 6 }, { on: B, min: 14, us: 4, them: 4 }]);
const today = game(7, [{ on: A, min: 1 / 60 }]);
assert.equal(suggest([earlier, today]).status, "ok", "counting today's game, it would be suggested straight away");
const used = earlierGames([earlier, today], 7);
assert.deepEqual(used.map((g) => g.gameId), [1]);
assert.equal(suggest(used).status, "not-enough-games", "from earlier games only: one game isn't enough");
assert.deepEqual(suggest(used).candidates, []);

// 11:59 together over two earlier games doesn't become 12:00 a second after tip-off.
const short = [game(1, [{ on: A, min: 6, us: 9, them: 2 }, { on: B, min: 14, us: 4, them: 4 }]), game(2, [{ on: A, min: 5 + 59 / 60, us: 6, them: 2 }, { on: B, min: 14, us: 4, them: 4 }])];
const tip = game(7, [{ on: A, min: 1 / 60 }]);
assert.equal(suggest([...short, tip]).candidates.length, 1, "counting today's second, it would qualify");
assert.equal(suggest(earlierGames([...short, tip], 7)).candidates.length, 0, "earlier games only: still 11:59");

// Other games are untouched, and a finished game counts as usual once another is on.
assert.deepEqual(earlierGames([earlier, today], 99).map((g) => g.gameId), [1, 7]);

console.log("basketball-suggest-games: all checks passed");
