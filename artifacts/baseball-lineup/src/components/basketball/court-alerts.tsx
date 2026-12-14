import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";

/**
 * One message about the game itself, shown in the court display's alerts strip.
 *
 * `question` is for a choice the coach must make before anything else (which of two games to keep): it can't be
 * hidden and always comes first. `noHide` is for a message that needs one answer (OK, Undo) and then goes: no Hide,
 * and it isn't shrunk to a pill while a sub is due. Everything else can sit for minutes, so it has Hide, which shrinks
 * it to a coloured pill with a word on it (`pill`) beside Exit.
 */
export type CourtAlert = {
  id: string;
  tone: "red" | "amber";
  question?: boolean;
  noHide?: boolean;
  /** A few words: what shows where the strip is narrow. */
  short: string;
  /** A word or two for the pill, e.g. "Not saved", "4 on court". */
  pill: string;
  /** The whole message. */
  full: ReactNode;
  actions: { label: string; onClick: () => void; primary?: boolean }[];
  /** Test id for this message's strip (the copy read to screen readers doesn't get it). */
  testId?: string;
};

const TONE = {
  red: { bar: "bg-red-600 text-white", main: "bg-white text-black hover:bg-white/90", other: "border border-white text-white hover:bg-white/15", pill: "bg-red-600 text-white" },
  amber: { bar: "bg-amber-300 text-amber-950", main: "bg-amber-950 text-white hover:bg-amber-900", other: "border border-amber-950 text-amber-950 hover:bg-amber-950/10", pill: "bg-amber-300 text-amber-950" },
} as const;

/**
 * A press on the strip counts only if it began on that same button at least this long after the message came to the
 * front (or the pill appeared). A finger already on its way to a control when the message appeared does nothing.
 * Keyboard presses always count.
 */
export const ARM_MS = 500;
/** When each thing to press came to be where it is: shared, so a strip that moves to another place keeps it. */
const SINCE = new Map<string, number>();
let strips = 0;

/**
 * The court display's alerts strip: one message at a time, in the order given (most serious first); "+N" steps to
 * the next. Where it goes:
 *
 * - `place="slot"` (phones, where the page scrolls): an ordinary row at the top of the screen, OUTSIDE the page's
 *   scroll box, so nothing is ever under it at any scroll position. On a phone on its side the row is at the bottom,
 *   above the tabs: at the top it would push the team names out of sight (the screen is too short for both). `useSteadyScroll` keeps what's on screen still
 *   when it appears or goes. Pills go in `pillsHost` (an empty spot in the scoreboard's Exit row, which scrolls).
 * - `place="top"` (an upright iPad, which doesn't scroll): over the Exit / team-names row, above the scores.
 * - `place="over"` (iPad on its side, where the top row is full): over the words of the "Next sub" line, leaving that
 *   line's buttons uncovered. Render this component INSIDE that line's text box, which must be `relative`. While a
 *   sub is due (`quiet`), a message that can be hidden shows as its pill, so "Sub now" is never covered by it.
 *   After the final whistle the page keeps that line's box, empty, for it.
 */
export function CourtAlerts({
  alerts,
  place,
  quiet = false,
  pillsHost = null,
}: {
  alerts: CourtAlert[];
  place: "slot" | "top" | "over";
  quiet?: boolean;
  pillsHost?: HTMLElement | null;
}) {
  const pad = place === "over";
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  // A message the coach reopened from its pill stays open even while a sub is due.
  const [opened, setOpened] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [more, setMore] = useState(false);

  const ids = alerts.map((a) => a.id).join("|");
  useEffect(() => {
    // A message that went away is forgotten, so if it comes back it opens again. And whenever the set changes, the
    // strip goes back to the first in line: a serious one never waits unseen behind a lesser one.
    setHidden((h) => {
      const next = new Set([...h].filter((id) => alerts.some((a) => a.id === id)));
      return next.size === h.size ? h : next;
    });
    setStep(0);
    setMore(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by id, not by the array's identity
  }, [ids]);

  const isPill = (a: CourtAlert) => !a.question && !a.noHide && (hidden.has(a.id) || (quiet && opened !== a.id));
  const open = alerts.filter((a) => !isPill(a));
  const pills = alerts.filter(isPill);
  const shown = open.length ? open[Math.min(step, open.length - 1) % open.length] : null;
  const tone = shown ? TONE[shown.tone] : null;

  // When each thing the coach could press came to be where it is. Keyed by message, not by render, so a message
  // whose words change (the other game's score going up) doesn't start the wait again.
  // Kept outside the component, so a strip that moves to another place (an iPad turning) doesn't start the wait
  // again. Forgotten once no strip has been on screen for a second, so a game opened later starts fresh.
  const since = useRef(SINCE);
  useEffect(() => {
    strips++;
    return () => {
      strips--;
      setTimeout(() => {
        if (strips === 0) SINCE.clear();
      }, 1000);
    };
  }, []);
  const seen = new Set<string>();
  const mark = (key: string) => {
    seen.add(key);
    if (!since.current.has(key)) since.current.set(key, performance.now());
  };
  if (shown) mark(`front:${shown.id}`);
  for (const a of pills) mark(`pill:${a.id}`);
  for (const key of [...since.current.keys()]) if (!seen.has(key)) since.current.delete(key);

  const down = useRef<{ el: Element | null; t: number }>({ el: null, t: 0 });
  const onPointerDownCapture = useCallback((e: { target: EventTarget }) => {
    down.current = { el: e.target instanceof Element ? e.target.closest("button") : null, t: performance.now() };
  }, []);
  /** Runs `fn` only for a press that began on this button once it had been there `ARM_MS`, or for a key press. */
  const guarded = (key: string, fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail === 0) return fn();
    const at = since.current.get(key);
    const d = down.current;
    down.current = { el: null, t: 0 };
    if (at === undefined || d.el !== e.currentTarget || d.t < at + ARM_MS) return;
    fn();
  };

  const hide = (a: CourtAlert) => {
    setHidden((h) => new Set(h).add(a.id));
    setOpened(null);
    setMore(false);
  };
  const reopen = (a: CourtAlert) => {
    setHidden((h) => {
      const next = new Set(h);
      next.delete(a.id);
      return next;
    });
    setOpened(a.id);
    setStep(Math.max(0, alerts.filter((x) => x.id === a.id || !isPill(x)).findIndex((x) => x.id === a.id)));
  };

  const slot = place === "slot";
  // The whole message closes on a tap anywhere outside the strip (the tap still does what it was for: the page
  // under it doesn't move when the message closes).
  const stripEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const close = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !stripEl.current?.contains(e.target)) setMore(false);
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [more]);
  const btn = "inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-2 text-sm font-bold min-[400px]:px-2.5";
  const front = shown ? `front:${shown.id}` : "";
  const strip = shown && tone && (
    <div
      data-testid="court-alert"
      data-alert={shown.id}
      ref={stripEl}
      onPointerDownCapture={onPointerDownCapture}
      className={`pointer-events-auto relative min-w-0 flex-1 shadow-md ${tone.bar} ${pad ? "rounded-md" : ""}`}
    >
      {/* When the buttons don't leave the words room for two or three words, they go to a second line. */}
      <div className={`flex flex-wrap items-center gap-1.5 px-2 py-0.5 ${pad ? "min-h-11" : "min-h-12"}`} style={slot ? { paddingLeft: "max(0.5rem, env(safe-area-inset-left))", paddingRight: "max(0.5rem, env(safe-area-inset-right))" } : undefined}>
        {/* Narrow: a few words; tap them for the whole message. Wide: the whole message, two lines at most. */}
        <button type="button" aria-expanded={more} onClick={guarded(front, () => setMore((m) => !m))} className="flex min-h-11 min-w-[7.5rem] flex-1 items-center gap-1 text-left text-sm font-bold leading-tight min-[700px]:hidden">
          <span className="truncate">{shown.short}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 ${more ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
        <span data-testid={shown.testId} className="hidden min-w-0 flex-1 text-sm font-bold leading-tight min-[700px]:line-clamp-2 pad:text-base pad:leading-tight">{shown.full}</span>
        {shown.actions.map((a) => (
          <button key={a.label} type="button" onClick={guarded(front, a.onClick)} className={`${btn} ${a.primary ? tone.main : tone.other}`}>
            {a.label}
          </button>
        ))}
        {open.length > 1 && (
          <button type="button" onClick={guarded(front, () => { setStep((s) => (Math.min(s, open.length - 1) + 1) % open.length); setMore(false); })} className={`${btn} min-w-11 ${tone.other}`} aria-label={`${open.length - 1} more: show the next`}>
            +{open.length - 1}
          </button>
        )}
        {!shown.question && !shown.noHide && (
          <button type="button" onClick={guarded(front, () => hide(shown))} className={`${btn} min-w-11 ${tone.other}`} aria-label={`Hide: ${shown.pill}`}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {/* The whole message, under the strip. In the slot it is part of the strip (the page below steps aside, as for
          the strip itself); elsewhere the page doesn't scroll and this only shows on narrow screens, which use the slot. */}
      {more && (
        <div className={`px-3 pb-2 text-sm font-semibold min-[700px]:hidden ${slot ? "" : `absolute inset-x-0 top-full pt-2 shadow-md ${tone.bar}`}`} data-testid="court-alert-more">
          {shown.full}
        </div>
      )}
    </div>
  );

  // Hidden messages: coloured pills with a word on them, beside Exit. Tap one to bring its message back.
  const pillRow = pills.length > 0 && (
    <div className="flex shrink-0 gap-1 pr-1" onPointerDownCapture={onPointerDownCapture}>
      {pills.map((a) => (
        <button key={a.id} type="button" data-testid="court-alert-pill" onClick={guarded(`pill:${a.id}`, () => reopen(a))} aria-label={`${a.pill}: show the message`} className="pointer-events-auto flex h-11 items-start pt-1.5">
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold shadow ${TONE[a.tone].pill}`}>{a.pill}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      {/* Said once, when the message in front changes. It lives at the end of the page, outside the sub line (itself
          a live region), and the strip is not a live region, so opening "more" or hiding says nothing twice. */}
      {createPortal(
        <div className="sr-only" role="alert" aria-atomic="true">
          {shown ? <span key={shown.id}>{shown.full}</span> : null}
        </div>,
        document.body,
      )}
      {slot ? (
        <>
          {strip}
          {pillRow && pillsHost && createPortal(pillRow, pillsHost)}
        </>
      ) : pad ? (
        <>
          {pillRow && <div className="pointer-events-none fixed left-[4.5rem] z-40 flex" style={{ top: "env(safe-area-inset-top)" }}>{pillRow}</div>}
          {strip && (
            // Over the words of the line it sits in, centred on them; that line's buttons stay clear.
            <div aria-live="off" className="pointer-events-none absolute inset-x-0 top-1/2 z-40 flex -translate-y-1/2">{strip}</div>
          )}
        </>
      ) : (
        (strip || pillRow) && (
          // Right of Exit, so nothing is ever under it.
          <div className="pointer-events-none fixed left-[4.5rem] right-0 z-40 flex items-start" style={{ top: "env(safe-area-inset-top)" }}>
            {pillRow}
            {strip}
          </div>
        )
      )}
    </>
  );
}

/**
 * Keeps what's on screen still while the slot above the page's scroll box grows or shrinks (a message appearing,
 * going, or opening its "more" text).
 *
 * The slot growing by d makes the box d shorter at the top, so the box scrolls d further: everything still visible
 * stays put, and the top d of it is now scrolled out of the box, never under the slot. Shrinking does the reverse.
 * When the box is too near its top to scroll back by d, a blank spacer at the top of the box takes the difference
 * instead of letting the page slide down; it is removed (with the same scroll change) once it's out of sight.
 *
 * Runs in a ResizeObserver, which reports after layout and before paint, so the page never shows a moved frame.
 * Returns `toTop`, for going to the top of the page (switching pages).
 * Takes the elements themselves (from callback refs), so it starts once the page has actually rendered them.
 *
 * `below`: the slot is under the scroll box instead (a phone on its side). Then the box just gets shorter at the
 * bottom and nothing on screen moves by itself, so there is nothing to keep still.
 */
export function useSteadyScroll(s: HTMLElement | null, b: HTMLElement | null, sp: HTMLElement | null, on: boolean, below = false) {
  const gap = useRef(0);
  useLayoutEffect(() => {
    if (!on || !s || !b || !sp) return;
    let h = s.getBoundingClientRect().height;
    // The scroll position as the coach left it. Read from here, not from the box, when the slot changes: by then
    // the browser may already have clamped it to the box's new size.
    let top = b.scrollTop;
    const scrollTo = (px: number) => {
      b.scrollTop = px;
      top = b.scrollTop;
    };
    const setGap = (px: number) => {
      gap.current = px;
      sp.style.height = `${px}px`;
    };
    const ro = new ResizeObserver(() => {
      const next = s.getBoundingClientRect().height;
      const d = next - h;
      h = next;
      if (!d || below) return;
      // What's on screen sits at (slot + gap - scrollTop) + its place in the page: keep that sum.
      const want = gap.current - top - d;
      if (want <= 0) {
        setGap(0);
        scrollTo(-want);
      } else {
        setGap(want);
        scrollTo(0);
      }
    });
    ro.observe(s);
    const onScroll = () => {
      top = b.scrollTop;
      if (gap.current > 0 && top >= gap.current) {
        const to = top - gap.current;
        setGap(0);
        scrollTo(to);
      }
    };
    b.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      b.removeEventListener("scroll", onScroll);
      setGap(0);
    };
  }, [on, s, b, sp, below]);
  return useCallback(() => {
    if (!on || !b) return false;
    gap.current = 0;
    if (sp) sp.style.height = "0px";
    b.scrollTo(0, 0);
    return true;
  }, [on, b, sp]);
}
