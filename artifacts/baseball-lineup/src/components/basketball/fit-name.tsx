import { useLayoutEffect, useState } from "react";
import { fitName, type FitNameResult } from "@/lib/fit-name";

/**
 * A name in a small box on a phone: whole words on at most `lines` lines, never "…" (lib/fit-name). It steps
 * down through `sizes`; a team's name (`shorten`) then drops words from the end, with the whole name as a
 * tooltip and for screen readers. The element's width must come from the layout (flex-1 or w-full), not
 * from its text.
 */
export function FitName({ text, sizes, className, lines = 2, shorten = true }: { text: string; sizes: number[]; className: string; lines?: number; shorten?: boolean }) {
  const [el, setEl] = useState<HTMLSpanElement | null>(null);
  const [fit, setFit] = useState<FitNameResult>({ px: sizes[0], shown: text, short: false });
  useLayoutEffect(() => {
    if (!el) return;
    const ctx = document.createElement("canvas").getContext("2d");
    const pick = () => {
      const width = el.getBoundingClientRect().width;
      if (!ctx) return;
      const cs = getComputedStyle(el);
      const upper = cs.textTransform === "uppercase";
      const measure = (t: string, px: number) => {
        ctx.font = `${cs.fontWeight} ${px}px ${cs.fontFamily}`;
        return ctx.measureText(upper ? t.toUpperCase() : t).width * 1.04;
      };
      const r = fitName({ text, width, sizes, lines, measure });
      const next = shorten || !r.short ? r : { px: sizes[sizes.length - 1], shown: text, short: false };
      setFit((f) => (f.px === next.px && f.shown === next.shown ? f : next));
    };
    pick();
    const ro = new ResizeObserver(pick);
    ro.observe(el);
    // Measured again once the display font is in: a first open measures with the stand-in font, which is wider.
    let gone = false;
    void document.fonts?.ready.then(() => { if (!gone) pick(); });
    document.fonts?.addEventListener("loadingdone", pick);
    return () => {
      gone = true;
      ro.disconnect();
      document.fonts?.removeEventListener("loadingdone", pick);
    };
  }, [el, text, sizes.join(","), lines, shorten]);
  return (
    <span ref={setEl} className={className} style={{ fontSize: fit.px }} title={fit.short ? text : undefined}>
      {fit.short ? (
        <>
          <span aria-hidden="true">{fit.shown}</span>
          <span className="sr-only">{text}</span>
        </>
      ) : (
        fit.shown
      )}
    </span>
  );
}
