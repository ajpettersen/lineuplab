// Phones, Court tab: the two lists' layout (src/lib/court-lists.ts). Every row a finger-sized target, names
// whole, the bench pages instead of shrinking, and nothing depends on a tap or a drag.
import assert from "node:assert/strict";
import { LIST_GAP, LISTS_GAP, PAGER_PX, PAGER_ROW_PX, ROW_MIN, ROW_TIGHT, phoneLists } from "../src/lib/court-lists.ts";

const measure = (name: string) => name.length * 9; // about 15px bold
const five = ["Indy", "Jordan", "Anastasia", "Bartholomew", "Alexandria"];
const ten = ["Jo", "Avery", "Blake", "Casey", "Devon", "Emery", "Finley", "Gray", "Harper", "Maximiliano"];
const nameW = Math.max(84, ...five.map(measure)); // 99

// Every layout: rows at least ROW_MIN, the lists fit the space, in-game cells hold the longest name.
function check(label: string, w: number, h: number, inNames = five, bench = ten) {
  const l = phoneLists({ w, h, inNames, benchNames: bench, measure });
  assert.ok(l.rowPx >= (l.stacked ? ROW_TIGHT : ROW_MIN), `${label}: rows ${l.rowPx}px`);
  const tall = (r: number) => r * l.rowPx + (r - 1) * LIST_GAP;
  const used = l.stacked ? tall(l.rows) + LIST_GAP + tall(l.benchRows) : (l.headings ? 20 : 0) + tall(l.rows);
  assert.ok(used <= h, `${label}: ${used}px of ${h}px`);
  assert.ok(Math.ceil(inNames.length / l.inCols) <= l.rows, `${label}: everyone in the game shows`);
  const inCell = (l.inPx - (l.inCols - 1) * LIST_GAP) / l.inCols;
  assert.ok(inCell >= nameW + 4 + 12 + 16 + 6 - 0.5, `${label}: in-game cell ${inCell}px holds the longest name`);
  const strip = l.pager === "strip" ? PAGER_PX + LIST_GAP : l.pager === "row" ? PAGER_ROW_PX + LIST_GAP : 0;
  const benchCell = ((l.stacked ? w + LISTS_GAP : w) - LISTS_GAP - (l.stacked ? 0 : l.inPx) - strip - (l.benchCols - 1) * LIST_GAP) / l.benchCols;
  assert.ok(benchCell >= Math.max(64, ...bench.map(measure)) + 20 - 0.5, `${label}: bench cell ${benchCell}px holds the longest name`);
  // Pages hold everyone; a page plus its Back / Next cell fits the rows.
  assert.ok(l.perPage * l.pages >= bench.length, `${label}: every bench player is on a page`);
  assert.ok(l.perPage + (l.pager === "cell" ? 1 : 0) <= l.benchCols * l.benchRows, `${label}: a page fits`);
  assert.equal(l.pages > 1, l.pager !== null, `${label}: Back / Next only when it pages`);
  if (l.pager === "strip") assert.ok(l.benchRows >= 2, `${label}: two buttons one over the other need two rows`);
  if (l.pager === "row") assert.equal(l.benchRows, 1, `${label}: side by side only beside a one-row bench`);
  if (l.pager === "cell") assert.ok(l.benchCols * l.benchRows >= 2, `${label}: room for a player and Back / Next`);
  if (!l.stacked) assert.equal(l.benchRows, l.rows);
  return l;
}

// Upright 360x640 (main ~ 344 x 330 with a sub due): one column in the game, with the spot labels; bench pages.
{
  const l = check("360x640", 344, 330);
  assert.equal(l.inCols, 1, "five in one column, not three");
  assert.equal(l.headings, true);
  assert.ok(l.pages > 1, "ten on the bench page rather than shrink");
}
// Taller phones: everyone fits in one column each.
{
  const l = check("430x932", 414, 600);
  assert.equal(l.inCols, 1);
  assert.equal(l.pages, 1);
}
// Sideways, short: two rows (headings dropped to make the second), three in-game columns, bench paged.
{
  const l = check("640x360 with alerts", 624, 99);
  assert.equal(l.headings, false);
  assert.equal(l.rows, 2);
  assert.equal(l.inCols, 3);
  assert.ok(l.pages > 1);
  assert.equal(l.pager, "strip");
  assert.ok(l.perPage >= 2, "at least two bench players a page");
  assert.equal(l.spotLabels, false, "no PG/SG when they'd cost the bench a player");
}
// One row: Back / Next side by side, beside the bench or in a cell after it, whichever shows more players.
{
  const l = check("one row", 1100, 60);
  assert.equal(l.rows, 1);
  assert.ok(l.pager === "row" || l.pager === "cell");
  assert.ok(l.perPage >= 2, `${l.perPage} a page`);
}
// Upright 360x640 mid-game with the lineup-changed row: too short for one column of five beside the bench,
// so the five go across the whole width (whole names) with the bench under them, not squeezed into three.
{
  const l = check("360x640 mid-game", 344, 180);
  assert.equal(l.stacked, true);
  assert.equal(l.inCols, 2);
  assert.equal(l.rows, 3);
  assert.ok(l.benchRows >= 1);
  assert.ok(l.perPage >= 2, `more than one bench player a page (${l.perPage})`);
}
// The same phone with the "changed from the plan" row folded into the sub line: two bench rows.
{
  const l = check("360x640 mid-game, measured", 344, 224);
  assert.equal(l.stacked, true);
  assert.ok(l.benchRows >= 2);
  assert.ok(l.perPage >= 4, `four bench players a page (${l.perPage})`);
}
// Roomy enough upright: side by side as before.
assert.equal(phoneLists({ w: 344, h: 330, inNames: five, benchNames: ten, measure }).stacked, false);
check("667x375", 651, 140);
check("844x390", 828, 155);
check("932x430", 916, 200);
// A tiny space still never shrinks a row below a finger.
{
  const l = phoneLists({ w: 600, h: 30, inNames: five, benchNames: ten, measure });
  assert.equal(l.rowPx, ROW_MIN);
  assert.equal(l.rows, 1);
}
// Nobody on the bench, or before the space is measured.
check("empty bench", 344, 330, five, []);
assert.deepEqual(
  (({ inCols, benchCols, pages }) => ({ inCols, benchCols, pages }))(phoneLists({ w: 0, h: 0, inNames: five, benchNames: ten, measure })),
  { inCols: 1, benchCols: 1, pages: 1 },
);
// The layout depends only on the space and the names: the same in, the same out.
assert.deepEqual(phoneLists({ w: 828, h: 155, inNames: five, benchNames: ten, measure }), phoneLists({ w: 828, h: 155, inNames: five, benchNames: ten, measure }));

console.log("court-lists: ok");
