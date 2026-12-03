// Basketball teams: turn the two team colors (Settings → Team Colors) into the
// colors the app and the court display use, so any pair stays readable. The
// team's darkest color goes on the bars (header, scoreboard); the other one,
// lightened if it has to be, is the highlight on them. So blue and black gives
// black bars with blue highlights and blue buttons.
// Tested in test/team-theme.test.ts.

export const DEFAULT_PRIMARY = "220 85% 22%";
export const DEFAULT_SECONDARY = "42 95% 55%";

type Hsl = { h: number; s: number; l: number };

export function parseHsl(value: string | null | undefined): Hsl | null {
  const m = /^(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%$/.exec(value ?? "");
  return m ? { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) } : null;
}
const css = (c: Hsl) => `${Math.round(c.h)} ${Math.round(c.s)}% ${Math.round(c.l)}%`;

/** WCAG relative luminance. */
function luminance({ h, s, l }: Hsl): number {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}
export function contrast(a: Hsl, b: Hsl): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const WHITE: Hsl = { h: 0, s: 0, l: 100 };
const INK: Hsl = { h: 220, s: 45, l: 10 };
/** Change the lightness a step at a time until it reads against `on`. */
function until(c: Hsl, on: Hsl, ratio: number, step: 1 | -1): Hsl {
  let x = c;
  while (contrast(x, on) < ratio && x.l + step >= 0 && x.l + step <= 100) x = { ...x, l: x.l + step };
  return x;
}
const ink = (on: Hsl) => css(contrast(WHITE, on) >= 3.5 ? WHITE : INK);

/** CSS variables to set on <html> for a basketball team. */
export function teamTheme(primary: string | null | undefined, secondary: string | null | undefined): Record<string, string> {
  if (!parseHsl(primary) && !parseHsl(secondary)) return {}; // the app's own navy and gold
  // Buttons and links sit on a near-white page, so a very light color is darkened.
  const main = until(parseHsl(primary) ?? parseHsl(DEFAULT_PRIMARY)!, WHITE, 3, -1);
  const other = parseHsl(secondary) ?? parseHsl(DEFAULT_SECONDARY)!;
  // A dark second color (black, navy) is for the bars: it can't be seen as a highlight on them.
  const otherIsBar = other.l <= 25 && other.l < main.l;
  const bar = until(otherIsBar ? other : main, WHITE, 4.5, -1);
  const bright = otherIsBar ? main : other;
  const highlight = until(bright, bar, 5, 1);
  const board = { ...bar, l: Math.min(bar.l, Math.max(5, bar.l * 0.55)) };
  const shade = (by: number) => ({ ...bar, l: Math.max(0, Math.min(100, bar.l + by)) });
  const hsl = (c: Hsl) => `hsl(${css(c)})`;
  const onHighlight = ink(highlight);
  return {
    "--primary": css(main),
    "--primary-foreground": ink(main),
    "--ring": css(main),
    "--accent": css(highlight),
    "--accent-foreground": onHighlight,
    "--sidebar": css(bar),
    "--sidebar-border": css(shade(-4)),
    "--sidebar-accent": css(shade(8)),
    "--sidebar-primary": css(highlight),
    "--sidebar-primary-foreground": onHighlight,
    "--sidebar-ring": css(highlight),
    "--brand": hsl(bar),
    "--brand-d": hsl(shade(-3)),
    "--brand-dd": hsl(shade(-6)),
    "--brand-l": hsl(shade(4)),
    "--brand-ll": hsl(shade(8)),
    // The next game card and the court display's scoreboard.
    "--highlight": hsl(highlight),
    "--highlight-hover": hsl({ ...highlight, l: Math.min(96, highlight.l + 8) }),
    "--highlight-glow": `hsl(${css(highlight)} / 0.35)`,
    "--highlight-ink": `hsl(${onHighlight})`,
    "--board": hsl(board),
    "--board-highlight": hsl(until(bright, board, 7, 1)),
    "--board-stripe": hsl(bright.l < 12 ? highlight : bright),
  };
}
