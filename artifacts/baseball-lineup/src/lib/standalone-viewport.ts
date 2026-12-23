import { useEffect, useState } from "react";

/**
 * iOS home-screen apps with `viewport-fit=cover` and the see-through
 * `black-translucent` status bar get a page area that stops short of the bottom
 * of the screen by the status bar's height (WebKit bugs 254868 / 301994: 812 of
 * 874 px on iOS 26; also after the keyboard opens or the phone turns). Nothing
 * can be drawn below it, so a bar pinned to the bottom floats that high.
 *
 * index.html now asks for a solid black status bar, which gives the page the
 * whole screen below it (the page is still smaller than the screen, by the bar,
 * but it starts below the bar: see shortfall()), so this normally finds none. It stays as a
 * guard: icons added before the change keep the see-through bar until they are
 * added again, and iOS has made the page short in other ways before. When the
 * page is short, the court display's tabs drop the home-indicator padding
 * (it would only lift them further off the edge).
 */
export type ViewportFacts = {
  standalone: boolean;
  innerWidth: number;
  innerHeight: number;
  screenWidth: number;
  screenHeight: number;
  /** env(safe-area-inset-top / -left / -right) in px, read with a probe element (0 when unknown). */
  insetTop: number;
  insetLeft: number;
  insetRight: number;
};

/**
 * Pixels the page stops short of the screen's bottom edge (0 when it reaches it, or isn't a home-screen app).
 *
 * A page smaller than the screen is only short when it is drawn under the status bar, i.e. when it starts at
 * the top of the screen. Under the solid status bar the page starts below the bar and has a top inset of 0:
 * it is just as much smaller than the screen (812 of 874), but it reaches the bottom edge. Upright, the bar
 * is drawn over the page only when the top inset is above 0. Sideways an iPhone hides its status bar and
 * puts the insets at the sides, so a side inset above 0 means a phone that is drawn edge to edge; an iPad
 * on its side under the solid bar has no side insets and starts below its bar, so it isn't counted.
 */
export function shortfall(v: ViewportFacts): number {
  if (!v.standalone || v.innerWidth <= 0 || v.innerHeight <= 0) return 0;
  const long = Math.max(v.screenWidth, v.screenHeight);
  const short = Math.min(v.screenWidth, v.screenHeight);
  if (long <= 0) return 0;
  // iOS reports the screen in portrait whichever way the phone is held.
  const upright = v.innerHeight >= v.innerWidth;
  const underBar = v.insetTop > 0 || (!upright && (v.insetLeft > 0 || v.insetRight > 0));
  if (!underBar) return 0;
  const full = upright ? long : short;
  const gap = full - v.innerHeight;
  // A few pixels is rounding; more than a third of the screen is something else (split view, a keyboard).
  return gap >= 8 && gap <= full / 3 ? Math.round(gap) : 0;
}

/** The safe-area insets, read from a hidden fixed element padded with env(). */
export function readInsets(w: Window = window): { insetTop: number; insetLeft: number; insetRight: number } {
  const doc = w.document;
  const probe = doc.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding-top:env(safe-area-inset-top,0px);padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)";
  doc.body.appendChild(probe);
  const css = w.getComputedStyle(probe);
  const px = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const insets = { insetTop: px(css.paddingTop), insetLeft: px(css.paddingLeft), insetRight: px(css.paddingRight) };
  doc.body.removeChild(probe);
  return insets;
}

export function readViewport(w: Window = window): ViewportFacts {
  const nav = w.navigator as Navigator & { standalone?: boolean };
  const standalone = nav.standalone === true;
  return {
    standalone,
    innerWidth: w.innerWidth,
    innerHeight: w.innerHeight,
    screenWidth: w.screen.width,
    screenHeight: w.screen.height,
    // Only a home-screen app needs them (shortfall() is 0 otherwise), so a browser tab never makes a probe.
    ...(standalone ? readInsets(w) : { insetTop: 0, insetLeft: 0, insetRight: 0 }),
  };
}

/**
 * One check: when the page is short, hide and show the root with a forced reflow (which brings the height
 * back when it was only stuck after the keyboard or a turn of the phone). Says whether it did.
 */
export function relayoutIfShort(w: Window = window): boolean {
  if (shortfall(readViewport(w)) <= 0) return false;
  const root = w.document.getElementById("root");
  if (!root) return false;
  root.style.display = "none";
  void root.offsetHeight;
  root.style.display = "";
  return true;
}


/**
 * How far the page stops short of the screen's bottom edge in an iOS home-screen
 * app (0 everywhere else). On a short page it first asks the browser to lay the
 * page out again (hide and show the root with a forced reflow), which brings the
 * height back when it was only stuck after the keyboard or a turn of the phone.
 */
export function useStandaloneShortfall(): number {
  const [gap, setGap] = useState(() => (typeof window === "undefined" ? 0 : shortfall(readViewport())));
  useEffect(() => {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    if (nav.standalone !== true) return;
    let timer = 0;
    let after = 0;
    const measure = () => {
      relayoutIfShort(window);
      // Read again once the browser has had a moment to settle on the new height.
      clearTimeout(after);
      after = window.setTimeout(() => setGap(shortfall(readViewport())), 50);
    };
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(measure, 140);
    };
    measure();
    const events = ["resize", "orientationchange", "pageshow", "focusout"] as const;
    for (const e of events) window.addEventListener(e, soon);
    window.visualViewport?.addEventListener("resize", soon);
    document.addEventListener("visibilitychange", soon);
    return () => {
      clearTimeout(timer);
      clearTimeout(after);
      for (const e of events) window.removeEventListener(e, soon);
      window.visualViewport?.removeEventListener("resize", soon);
      document.removeEventListener("visibilitychange", soon);
    };
  }, []);
  return gap;
}
