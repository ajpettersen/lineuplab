// Phones, Court tab: "In the game" and "Bench" side by side with no court drawing. How many columns each
// list gets, how tall the rows are and how many bench players go on a page, from the space and the names.
// Rules: every row is a tap and drop target at least ROW_MIN tall; names always show whole (each column
// is as wide as its longest name); the bench pages rather than shrinking; nothing here depends on a tap
// or a drag, so nothing moves under a finger. Pure, tested in test/court-lists.test.ts.

/** Gap between rows and between columns, px. */
export const LIST_GAP = 6;
/** Smallest row: a finger-sized target. */
export const ROW_MIN = 44;
/** Rows may come down to this only when the lists are stacked on a short portrait screen. */
export const ROW_TIGHT = 40;
/** Tallest row, so a short list doesn't turn into big slabs. */
export const ROW_MAX = 56;
/** The "In the game" / "Bench" headings with their gap. */
export const HEADING_PX = 20;
/** Gap between the two lists. */
export const LISTS_GAP = 8;
/** Names are drawn bold at this size. */
export const NAME_PX = 15;
/** Back / Next beside the bench when it pages: one button over the other. */
export const PAGER_PX = 44;
/** Back / Next side by side beside a one-row bench: two 40px buttons and their gap. */
export const PAGER_ROW_PX = 86;
/** Room the second line (minutes, a "going out" mark and a fouls badge, "12:30 « 3F") needs in the game. */
const SECOND_LINE_PX = 84;
/** On the bench the second line is the minutes and, for whoever comes in next, » ("12:30 »"). */
const BENCH_LINE_PX = 64;

export interface PhoneLists {
  /**
   * "In the game" across the whole width with the bench under it: when side by side would squeeze the names
   * in the game (a narrow phone with little height left). Otherwise side by side.
   */
  stacked: boolean;
  /** Bench rows (the same as `rows` side by side). */
  benchRows: number;
  /** Show the two headings (dropped only when that buys a row on a short screen). */
  headings: boolean;
  /** Rows that fit. */
  rows: number;
  rowPx: number;
  inCols: number;
  /** Width of the "In the game" list; the bench gets the rest. */
  inPx: number;
  /** "PG", "SG"… under the spot numbers. */
  spotLabels: boolean;
  benchCols: number;
  /** Bench players on a page. */
  perPage: number;
  pages: number;
  /**
   * Where Back / Next go when the bench pages: "strip", one over the other beside the bench (PAGER_PX wide);
   * "row", side by side beside a one-row bench (PAGER_ROW_PX wide); "cell", side by side in the cell after the
   * last player; null, no paging.
   */
  pager: "strip" | "row" | "cell" | null;
}

/**
 * `w`, `h`: the space for both lists. `measure(name)`: a name's width in px, bold at NAME_PX.
 * Before the space is measured (`h` 0), one column each and no paging.
 */
export function phoneLists(o: { w: number; h: number; inNames: string[]; benchNames: string[]; measure: (name: string) => number }): PhoneLists {
  const n = o.inNames.length;
  const b = o.benchNames.length;
  const textW = (names: string[], least = SECOND_LINE_PX) => Math.ceil(Math.max(least, ...names.map(o.measure)));
  // Border, padding, spot column (with or without its label), gap, the name and minutes.
  const inCell = (labels: boolean) => 4 + 12 + (labels ? 28 : 16) + 6 + textW(o.inNames);
  // Border, padding, the name over its minutes (and the "next in" arrow, on the minutes' line).
  const benchCell = 4 + 16 + textW(o.benchNames, BENCH_LINE_PX);
  const span = (cols: number, cell: number) => cols * cell + (cols - 1) * LIST_GAP;
  if (!o.h || !o.w) {
    return { stacked: false, benchRows: Math.max(n, b, 1), headings: true, rows: Math.max(n, b, 1), rowPx: ROW_MIN, inCols: 1, inPx: span(1, inCell(true)), spotLabels: true, benchCols: 1, perPage: Math.max(b, 1), pages: 1, pager: null };
  }

  const rowsIn = (space: number) => Math.max(1, Math.floor((space + LIST_GAP) / (ROW_MIN + LIST_GAP)));
  let headings = true;
  let rows = rowsIn(o.h - HEADING_PX);
  if (rows < 3 && (rowsIn(o.h) > rows || o.h - HEADING_PX < ROW_MIN)) {
    headings = false;
    rows = rowsIn(o.h);
  }
  const space = o.h - (headings ? HEADING_PX : 0);
  const rowPx = Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor((space - (rows - 1) * LIST_GAP) / rows)));

  // In the game: as few columns as fit the rows, as wide as its own names.
  const inCols = Math.max(1, Math.ceil(n / rows));
  const W = o.w - LISTS_GAP;
  const fit = (px: number) => Math.max(0, Math.min(4, Math.floor((px + LIST_GAP) / (benchCell + LIST_GAP))));
  const benchFor = (px: number, rows: number): Pick<PhoneLists, "benchCols" | "perPage" | "pages" | "pager"> => {
    const cols = Math.max(1, Math.min(fit(px), Math.ceil(b / rows)));
    if (fit(px) >= 1 && b <= cols * rows) return { benchCols: cols, perPage: Math.max(b, 1), pages: 1, pager: null };
    // Back / Next one over the other beside the bench (two rows or more), side by side beside it (one row), or
    // in a cell after the last player: whichever puts the most players on a page.
    const c = Math.max(1, fit(px));
    const options: { cols: number; perPage: number; pager: "strip" | "row" | "cell" }[] = [];
    if (c * rows >= 2) options.push({ cols: c, perPage: c * rows - 1, pager: "cell" });
    const s = fit(px - PAGER_PX - LIST_GAP);
    if (rows >= 2 && s >= 1) options.push({ cols: s, perPage: s * rows, pager: "strip" });
    const r = fit(px - PAGER_ROW_PX - LIST_GAP);
    if (rows === 1 && r >= 1) options.push({ cols: r, perPage: r, pager: "row" });
    if (!options.length) options.push({ cols: c, perPage: 1, pager: "row" });
    const best = options.reduce((a, x) => (x.perPage > a.perPage ? x : a));
    return { benchCols: best.cols, perPage: best.perPage, pages: Math.ceil(b / best.perPage), pager: best.pager };
  };
  // The bench keeps room for a player (and, on one row, Back / Next beside them) unless that would squeeze the
  // players in the game below half.
  const benchNeeds = rows >= 2 ? benchCell : 2 * benchCell + LIST_GAP;
  const inPxFor = (labels: boolean) => Math.min(span(inCols, inCell(labels)), Math.max(W - benchNeeds, Math.round(W / 2)));
  // "PG", "SG"… only when they don't cost the bench a player per page.
  const spotLabels = benchFor(W - inPxFor(true), rows).perPage >= benchFor(W - inPxFor(false), rows).perPage;
  const inPx = inPxFor(spotLabels);
  const side: PhoneLists = { stacked: false, benchRows: rows, headings, rows, rowPx, inCols, inPx, spotLabels, ...benchFor(W - inPx, rows) };
  if (inPx >= span(inCols, inCell(spotLabels))) return side;

  // Side by side would squeeze the names in the game: stack them, whole width, if a bench row still fits under.
  // Rows come down to ROW_TIGHT only when that puts more bench players on a page.
  let stacked: PhoneLists | null = null;
  for (const row of [ROW_MIN, ROW_TIGHT]) {
    const cols = (labels: boolean) => Math.max(1, Math.min(n, Math.floor((o.w + LIST_GAP) / (inCell(labels) + LIST_GAP))));
    const labels = Math.ceil(n / cols(true)) <= Math.ceil(n / cols(false));
    const sCols = cols(labels);
    if (span(sCols, inCell(labels)) > o.w) continue;
    const sRows = Math.ceil(n / sCols);
    const inH = sRows * row + (sRows - 1) * LIST_GAP;
    // Stacked, the two lists are as far apart as their rows (their outlines tell them apart).
    const left = o.h - inH - LIST_GAP;
    if (left < row) continue;
    const bRows = Math.max(1, Math.floor((left + LIST_GAP) / (row + LIST_GAP)));
    const all = sRows + bRows;
    const px = Math.max(row, Math.min(ROW_MAX, Math.floor((o.h - (all - 1) * LIST_GAP) / all)));
    const next: PhoneLists = { stacked: true, benchRows: bRows, headings: false, rows: sRows, rowPx: px, inCols: sCols, inPx: o.w, spotLabels: labels, ...benchFor(o.w, bRows) };
    if (!stacked || next.perPage > stacked.perPage) stacked = next;
  }
  if (stacked) return stacked;
  return side;
}
