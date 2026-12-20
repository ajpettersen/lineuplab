// Paging lists so nothing on the phone court display scrolls (src/lib/fit-pages.ts).
import assert from "node:assert/strict";
import { CONTROLS_PX, pageStarts } from "../src/lib/fit-pages.ts";

const flat = (n: number) => Array.from({ length: n }, () => false);

// Everything fits: one page, no Back / Next row.
assert.deepEqual(pageStarts([40, 40, 40], flat(3), 136, 8), [0]);
assert.deepEqual(pageStarts([], [], 100, 8), [0], "an empty list is one page");

// Too many: pages fill the room less the Back / Next row.
{
  const room = 200; // 200 - 44 = 156 for rows: three 40s with 8px gaps (136), not four (184)
  assert.equal(CONTROLS_PX, 44);
  assert.deepEqual(pageStarts(Array(10).fill(40), flat(10), room, 8), [0, 3, 6, 9]);
}

// Rows of different heights.
assert.deepEqual(pageStarts([100, 30, 30, 100, 30], flat(5), 180, 6), [0, 2, 4]);

// One row taller than the room still gets its own page (it's clipped, never scrolled).
assert.deepEqual(pageStarts([300, 20, 20], flat(3), 150, 6), [0, 1]);

// A heading never ends a page: it moves to the next page with the rows it heads.
{
  const heights = [20, 40, 40, 20, 40, 40];
  const headings = [true, false, false, true, false, false];
  // 160 - 44 = 116: "On court" heading, two rows (20+8+40+8+40 = 116), then the "Bench" heading wouldn't fit.
  assert.deepEqual(pageStarts(heights, headings, 160, 8), [0, 3]);
  // 180 - 44 = 136: the "Bench" heading fits on page one but its row doesn't, so the heading goes too.
  assert.deepEqual(pageStarts(heights, headings, 180, 8), [0, 3]);
}

// Columns: rows are as tall as their tallest item, pages start at a row.
assert.deepEqual(pageStarts([40, 60, 40, 40, 40, 40, 40, 40], flat(8), 160, 8, 2), [0, 4]);

console.log("fit-pages: ok");
