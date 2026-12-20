import { useEffect, useState } from "react";

/** Whether a CSS media query matches right now. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const change = () => setOn(mq.matches);
    change();
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, [query]);
  return on;
}

/** The same test as the `pad:` variant in index.css. */
export const PAD = "(min-width: 700px) and (min-height: 580px)";

/** The same test as the `side:` variant in index.css (a phone on its side). */
export const SIDE = "(orientation: landscape) and (max-height: 579.98px) and (pointer: coarse)";

/** The same test as the `phone:` variant in index.css (a touch screen too small for `pad`, either way up). */
/** A phone (or any short window) on its side: the one-row scoreboard. Never at the same time as PAD. */
export const FLAT = "(orientation: landscape) and (max-height: 579.98px)";
export const PHONE = "(pointer: coarse) and ((max-width: 699.98px) or (max-height: 579.98px))";
