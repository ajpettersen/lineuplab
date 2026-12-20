import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CONTROLS_PX as CONTROLS, pageStarts } from "@/lib/fit-pages";

export interface PageItem {
  key: string;
  node: ReactNode;
  /** A heading: never left alone at the bottom of a page. */
  heading?: boolean;
}

/**
 * A list that fits its box: it never scrolls. Items that don't fit go on more
 * pages, with Back / Next. Each item is measured in an invisible copy at the
 * same width, so rows of any height page cleanly. Don't put drag-and-drop
 * items in it (the copy would register them twice).
 */
export function FitPages({
  items,
  label,
  gap = 6,
  minColWidth = 0,
  maxCols = 1,
  className = "",
  resetKey,
}: {
  items: PageItem[];
  /** For the Back / Next buttons, e.g. "players". */
  label: string;
  gap?: number;
  /** With maxCols > 1: as many columns as fit at this width. */
  minColWidth?: number;
  maxCols?: number;
  className?: string;
  /** Back to the first page when this changes. */
  resetKey?: string | number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [starts, setStarts] = useState<number[]>([0]);
  const [cols, setCols] = useState(1);
  const [page, setPage] = useState(0);
  const keys = items.map((i) => i.key).join("|");
  useLayoutEffect(() => setPage(0), [resetKey]);
  useLayoutEffect(() => {
    const b = box.current;
    const c = copy.current;
    if (!b || !c) return;
    const run = () => {
      const width = b.clientWidth;
      const n = maxCols > 1 && minColWidth > 0 ? Math.max(1, Math.min(maxCols, Math.floor((width + gap) / (minColWidth + gap)))) : 1;
      setCols((was) => (was === n ? was : n));
      const heights = [...c.children].map((el) => (el as HTMLElement).offsetHeight);
      const next = pageStarts(heights, items.map((i) => !!i.heading), b.clientHeight, gap, n);
      setStarts((was) => (was.join() === next.join() ? was : next));
    };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(b);
    ro.observe(c);
    return () => ro.disconnect();
    // `items` changes on every render; its keys (and the copy's size) say when to measure again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, gap, minColWidth, maxCols]);
  const p = Math.min(page, starts.length - 1);
  const from = starts[p] ?? 0;
  const to = starts[p + 1] ?? items.length;
  const grid = { gap: `${gap}px`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
  return (
    <div ref={box} className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${className}`}>
      {/* The invisible copy every item is measured in: the same width and columns, all items. */}
      <div ref={copy} aria-hidden="true" className="pointer-events-none invisible absolute inset-x-0 top-0 grid items-start" style={grid}>
        {items.map((i) => <div key={i.key} className="min-w-0">{i.node}</div>)}
      </div>
      <div className="grid min-h-0 flex-1 content-start overflow-hidden" style={grid}>
        {items.slice(from, to).map((i) => <div key={i.key} className="min-w-0">{i.node}</div>)}
      </div>
      {starts.length > 1 && (
        <div className="mt-auto flex shrink-0 items-center justify-between gap-2 pt-1" style={{ height: CONTROLS }}>
          <button
            type="button"
            className="flex h-10 items-center gap-1 rounded-md border px-3 text-sm font-bold disabled:opacity-40"
            disabled={p === 0}
            aria-label={`Back: earlier ${label}`}
            onClick={() => setPage(p - 1)}
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </button>
          <span className="text-sm tabular-nums text-muted-foreground">{p + 1} of {starts.length}</span>
          <button
            type="button"
            className="flex h-10 items-center gap-1 rounded-md border px-3 text-sm font-bold disabled:opacity-40"
            disabled={p === starts.length - 1}
            aria-label={`Next: more ${label}`}
            onClick={() => setPage(p + 1)}
          >
            Next <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
