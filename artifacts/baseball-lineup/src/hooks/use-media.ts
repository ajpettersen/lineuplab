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
export const PAD = "(min-width: 700px) and (min-height: 600px)";
