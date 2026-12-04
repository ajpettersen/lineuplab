/**
 * Makes the printed bench sheet as big as it can be on exactly one page.
 *
 * The sheet has a fixed width (index.css). This picks the largest type that
 * keeps it within one page's height, then makes a name that's still too wide
 * for its box smaller on its own. Nothing is ever cut off.
 */
const IN = 96;
const PT = 96 / 72;
/** Letter or A4 landscape inside the page margins, with a little to spare. */
export const SHEET_HEIGHT = 7.35 * IN;
/** Big enough to read from a bench; more than this only spreads the sheet out. */
const MAX = 25 * PT;
const COMFORTABLE = 15 * PT;
const MIN = 5 * PT;
/** The small print gives way before the names do. */
const FOOT_SIZES = [10.5, 9, 8, 7].map((pt) => pt * PT);

export function fitSheet(sheet: HTMLElement): void {
  const holder = sheet.parentElement;
  if (!holder) return;
  // It's display: none on screen, so lay it out off to the side to measure it.
  const before = holder.getAttribute("style");
  holder.style.cssText = "display:block;position:absolute;left:-200in;top:0;visibility:hidden";
  try {
    const set = (name: string, px: number) => sheet.style.setProperty(name, `${px}px`);
    const height = () => sheet.getBoundingClientRect().height;
    const names = [...sheet.querySelectorAll<HTMLElement>(".gs-name")];
    const fitNames = () => {
      for (const el of names) el.style.fontSize = "";
      const tooWide = names.map((el) => [el, el.scrollWidth / el.clientWidth] as const).filter(([, by]) => by > 1);
      for (const [el, by] of tooWide) el.style.fontSize = `${Math.floor(98 / by)}%`;
    };
    const fits = (size: number) => {
      set("--gs-size", size);
      fitNames();
      return height() <= SHEET_HEIGHT;
    };

    set("--gs-pad", 0);
    let size = MIN;
    for (const foot of FOOT_SIZES) {
      set("--gs-foot", foot);
      let [low, high] = [MIN, MAX];
      if (fits(high)) low = high;
      else
        while (high - low > 0.25) {
          const mid = (low + high) / 2;
          if (fits(mid)) low = mid;
          else high = mid;
        }
      size = low;
      if (size >= COMFORTABLE) break;
    }
    fits(size);

    // Room left over goes to the rows, so they're easier to follow across.
    const rows = sheet.querySelectorAll("tbody tr.gs-row").length;
    if (rows > 0) set("--gs-pad", Math.min(0.16 * IN, Math.max(0, SHEET_HEIGHT - height() - 2) / rows / 2));
  } finally {
    if (before === null) holder.removeAttribute("style");
    else holder.setAttribute("style", before);
  }
}
