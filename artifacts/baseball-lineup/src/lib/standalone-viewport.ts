import { useEffect, useState } from "react";

/**
 * iOS home-screen apps (standalone, `viewport-fit=cover`, the see-through
 * `black-translucent` status bar) sometimes get a page area that stops short of
 * the bottom of the screen, by about the status bar's height (WebKit bug 313800:
 * 812 of 874 px on an iPhone 16 Pro, iOS 26.3.1; also after the keyboard opens or
 * the phone turns, iOS 17 to 27). Nothing can be drawn below it, so a bar pinned to
 * the bottom floats that high, and the home-indicator padding (34 px) on top of it
 * left a band of empty space under the court display's tabs.
 */
export type ViewportFacts = {
  standalone: boolean;
  innerWidth: number;
  innerHeight: number;
  screenWidth: number;
  screenHeight: number;
};

/** Pixels the page stops short of the screen's bottom edge (0 when it reaches it, or isn't a home-screen app). */
export function shortfall(v: ViewportFacts): number {
  if (!v.standalone || v.innerWidth <= 0 || v.innerHeight <= 0) return 0;
  const long = Math.max(v.screenWidth, v.screenHeight);
  const short = Math.min(v.screenWidth, v.screenHeight);
  if (long <= 0) return 0;
  // iOS reports the screen in portrait whichever way the phone is held.
  const full = v.innerHeight >= v.innerWidth ? long : short;
  const gap = full - v.innerHeight;
  // A few pixels is rounding; more than a third of the screen is something else (split view, a keyboard).
  return gap >= 8 && gap <= full / 3 ? Math.round(gap) : 0;
}

export function readViewport(w: Window = window): ViewportFacts {
  const nav = w.navigator as Navigator & { standalone?: boolean };
  return {
    standalone: nav.standalone === true,
    innerWidth: w.innerWidth,
    innerHeight: w.innerHeight,
    screenWidth: w.screen.width,
    screenHeight: w.screen.height,
  };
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
      if (shortfall(readViewport()) > 0) {
        const root = document.getElementById("root");
        if (root) {
          root.style.display = "none";
          void root.offsetHeight;
          root.style.display = "";
        }
      }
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
