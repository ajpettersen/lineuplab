import assert from "node:assert/strict";
import { boardFrom, boardPairs, dropOnBoard } from "../src/lib/basketball-sub-board.ts";

const ON = ["a", "b", "c", "d", "e"];
const ALL = [...ON, "v", "w", "x", "y", "z"];
const drop = (board: string[], p: string, q: string) => {
  const one = dropOnBoard(ON, board, p, q);
  assert.deepEqual(one, dropOnBoard(ON, board, q, p), `${p} on ${q} is the same as ${q} on ${p}`);
  return one;
};

// Bench on court: in for that player. Again on the same place: replaces who was going in.
let s = drop(ON, "x", "b");
assert.deepEqual(boardPairs(ON, s), [{ in: "x", out: "b" }]);
assert.deepEqual(boardPairs(ON, drop(s, "y", "x")), [{ in: "y", out: "b" }]);
// Their own player dropped back: no change after all.
assert.deepEqual(drop(s, "b", "x"), ON);
// Going in for someone else instead.
assert.deepEqual(boardPairs(ON, drop(s, "x", "d")), [{ in: "x", out: "d" }]);
// Two going in trade who they go in for.
s = drop(s, "y", "c");
assert.deepEqual(boardPairs(ON, drop(s, "x", "y")), [{ in: "y", out: "b" }, { in: "x", out: "c" }]);
// Someone coming out stays on; the one going in for them goes in for the other.
assert.deepEqual(boardPairs(ON, drop(s, "b", "e")), [{ in: "y", out: "c" }, { in: "x", out: "e" }]);
// Nothing to do.
assert.deepEqual(drop(ON, "a", "b"), ON);
assert.deepEqual(drop(ON, "x", "y"), ON);
assert.deepEqual(boardFrom(ON, boardPairs(ON, s)), s);

// Any run of drops: five different players, and whoever stays is in their own place.
let board = ON;
let seed = 7;
const pick = () => ALL[(seed = (seed * 1103515245 + 12345) % 2147483648) % ALL.length];
for (let i = 0; i < 5000; i++) {
  board = dropOnBoard(ON, board, pick(), pick());
  assert.equal(new Set(board).size, 5);
  board.forEach((id, k) => ON.includes(id) && assert.equal(ON[k], id));
}

console.log("basketball-sub-board: all checks passed");
