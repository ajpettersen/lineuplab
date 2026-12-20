// Splitting a list into pages that fit a box (components/basketball/fit-pages.tsx).

/** The Back / Next row's height, px. */
export const CONTROLS_PX = 44;

/**
 * Pages for items given their heights: as many whole rows as fit in `room`
 * (less the Back / Next row when more than one page is needed), never ending a
 * page on a heading. Returns the first item of each page. Pure, for tests.
 */
export function pageStarts(heights: number[], headings: boolean[], room: number, gap: number, cols = 1): number[] {
  const rows: { start: number; h: number; heading: boolean }[] = [];
  for (let i = 0; i < heights.length; i += cols) {
    rows.push({ start: i, h: Math.max(...heights.slice(i, i + cols)), heading: headings.slice(i, i + cols).some(Boolean) });
  }
  const total = rows.reduce((sum, r, i) => sum + r.h + (i ? gap : 0), 0);
  if (rows.length === 0 || total <= room) return [0];
  const fit = room - CONTROLS_PX;
  const starts = [0];
  let used = 0;
  rows.forEach((r, i) => {
    const add = used ? gap + r.h : r.h;
    if (used && used + add > fit) {
      // A heading that ended the last page goes with the rows it heads.
      const prev = rows[i - 1];
      if (prev?.heading && starts[starts.length - 1] !== prev.start) {
        starts.push(prev.start);
        used = prev.h + gap + r.h;
      } else {
        starts.push(r.start);
        used = r.h;
      }
    } else {
      used += add;
    }
  });
  return starts;
}

