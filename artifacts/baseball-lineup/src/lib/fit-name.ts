// A team's name in a small box on a phone: whole words, at most `lines` lines, never "…". Tries each size
// (largest first) with the whole name; only if none fits does it drop words from the end, one at a time,
// at the sizes given. Pure, tested in test/fit-name.test.ts.

export interface FitNameResult {
  /** Font size, px. */
  px: number;
  /** What to show: the whole name, or its first words. */
  shown: string;
  /** True when words were dropped (show the whole name as a tooltip and to screen readers). */
  short: boolean;
}

/** Lines the words take at `px` in `width` (Infinity when one word alone is wider). */
export function linesFor(words: string[], width: number, px: number, measure: (text: string, px: number) => number): number {
  if (words.some((w) => measure(w, px) > width)) return Infinity;
  let lines = words.length ? 1 : 0;
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, px) <= width) line = next;
    else {
      lines += 1;
      line = word;
    }
  }
  return lines;
}

/** Words a shortened name shouldn't end on: "Skippers 5th", "City of", "Eagles 10". */
const DANGLING = /^(\d+(st|nd|rd|th)?|u\d+|\d+u|of|the|at|and|for|in|on|&|\+|-|–|\/|vs\.?)$/i;

export function fitName(o: { text: string; width: number; sizes: number[]; lines?: number; measure: (text: string, px: number) => number }): FitNameResult {
  const max = o.lines ?? 2;
  const words = o.text.trim().split(/\s+/).filter(Boolean);
  const smallest = o.sizes[o.sizes.length - 1];
  if (!words.length) return { px: smallest, shown: o.text, short: false };
  // No room at all (or not laid out yet): the least there is to show, so the name never pushes what's around it.
  if (!(o.width > 0)) return { px: smallest, shown: words[0], short: words.length > 1 };
  for (let keep = words.length; keep >= 1; keep--) {
    const some = words.slice(0, keep);
    // Shortened, but not to something that looks cut off. Two words stay either way.
    if (keep < words.length && keep > 2 && DANGLING.test(some[keep - 1])) continue;
    for (const px of o.sizes) {
      if (linesFor(some, o.width, px, o.measure) <= max) return { px, shown: some.join(" "), short: keep < words.length };
    }
  }
  // Even the first word alone is too wide at the smallest size: show it whole anyway (it may break).
  return { px: smallest, shown: words[0], short: words.length > 1 };
}
