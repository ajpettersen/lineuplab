// Team names on phones (src/lib/fit-name.ts): whole words, at most two lines, never below the smallest
// size given, and words dropped from the end only when nothing else fits.
import assert from "node:assert/strict";
import { fitName, linesFor } from "../src/lib/fit-name.ts";

// About 0.6 of the size per letter, like the display face in capitals.
const measure = (t: string, px: number) => t.length * px * 0.6;
const eden = "Eden Prairie Lady Eagles Gold";

// Roomy: the whole name at the largest size.
assert.deepEqual(fitName({ text: eden, width: 400, sizes: [14, 13, 12], measure }), { px: 14, shown: eden, short: false });
// Narrower: two lines, a size smaller if that's what it takes.
{
  const r = fitName({ text: eden, width: 130, sizes: [14, 13, 12], measure });
  assert.equal(r.shown, eden);
  assert.ok(linesFor(eden.split(" "), 130, r.px, measure) <= 2);
}
// Too narrow for all of it on two lines at 12px: words drop from the end, never below 12px, never "…".
{
  const r = fitName({ text: eden, width: 95, sizes: [13, 12], measure });
  assert.equal(r.short, true);
  assert.ok(r.px >= 12);
  assert.ok(eden.startsWith(r.shown) && !r.shown.includes("…"));
  assert.ok(linesFor(r.shown.split(" "), 95, r.px, measure) <= 2);
  assert.equal(r.shown, "Eden Prairie Lady Eagles", "only the last word goes");
}
// Short names are never shortened.
assert.deepEqual(fitName({ text: "Tigers", width: 60, sizes: [13, 12], measure }), { px: 13, shown: "Tigers", short: false });
// One word wider than the box: shown whole at the smallest size.
assert.deepEqual(fitName({ text: "Supercalifragilistic", width: 40, sizes: [13, 12], measure }), { px: 12, shown: "Supercalifragilistic", short: false });
// No width at all (the box is squeezed out, or not laid out yet): the first word at the smallest size, never the
// whole name one letter a line.
for (const width of [0, -3, NaN]) assert.deepEqual(fitName({ text: eden, width, sizes: [13, 12], measure }), { px: 12, shown: "Eden", short: true });
assert.deepEqual(fitName({ text: "Wayzata", width: 0, sizes: [13, 12], measure }), { px: 12, shown: "Wayzata", short: false });
// Shortened, it doesn't end on a word that looks cut off ("5th", "of"), but two words stay.
{
  const blue = "Minnetonka Skippers 5th Grade Blue";
  const at = (text: string, width: number) => fitName({ text, width, sizes: [12], measure }).shown;
  assert.equal(at(blue, 90), "Minnetonka Skippers");
  assert.equal(at(blue, 131), "Minnetonka Skippers 5th Grade");
  assert.equal(at("Wayzata 5th Grade Basketball Club", 62), "Wayzata 5th");
  // The whole name may end that way.
  assert.equal(at("Eagles 5th", 200), "Eagles 5th");
}
// One line asked for.
assert.equal(fitName({ text: "Eden Prairie", width: 200, sizes: [12], lines: 1, measure }).shown, "Eden Prairie");

console.log("fit-name: ok");
