// The floating copy of a dragged player sits under the finger wherever the row was grabbed.
import assert from "node:assert/strict";
import { centreOn } from "../src/lib/drag-under-finger.ts";

// A bench row 500 wide at x 300..800, 48 tall at y 600..648.
const row = { left: 300, top: 600, width: 500, height: 48 };
const middleAfter = (start: { x: number; y: number }, moved: { x: number; y: number }) => {
  const by = centreOn(start, row);
  return { x: row.left + row.width / 2 + by.x + moved.x, y: row.top + row.height / 2 + by.y + moved.y };
};
// Grabbed at its left end, middle and right end, then carried anywhere: the copy's middle is where the finger is.
for (const gx of [305, 550, 795]) {
  for (const gy of [602, 624, 646]) {
    for (const moved of [{ x: 0, y: 0 }, { x: -200, y: -350 }, { x: 133, y: -500 }]) {
      assert.deepEqual(middleAfter({ x: gx, y: gy }, moved), { x: gx + moved.x, y: gy + moved.y });
    }
  }
}
// Grabbed dead centre: nothing to correct.
assert.deepEqual(centreOn({ x: 550, y: 624 }, row), { x: 0, y: 0 });
// Before the library has measured anything: leave it alone.
assert.deepEqual(centreOn(null, row), { x: 0, y: 0 });
assert.deepEqual(centreOn({ x: 1, y: 1 }, null), { x: 0, y: 0 });

console.log("drag-under-finger: ok");
