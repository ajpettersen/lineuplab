import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";

/**
 * One message about the game itself, shown in the court display's alerts strip.
 *
 * `question` is for a choice the coach must make before anything else (which of two games to keep): it can't be
 * hidden, always comes first, and may cover Exit. Everything else can sit for minutes, so it has Hide, which shrinks
 * it to a coloured pill with a word on it (`pill`) beside Exit.
 */
export type CourtAlert = {
  id: string;
  tone: "red" | "amber";
  question?: boolean;
  /** A few words: what shows where the strip is narrow. */
  short: string;
  /** A word or two for the pill, e.g. "Not saved", "4 on court". */
  pill: string;
  /** The whole message. */
  full: ReactNode;
  actions: { label: string; onClick: () => void; primary?: boolean }[];
};

const TONE = {
  red: { bar: "bg-red-600 text-white", main: "bg-white text-black hover:bg-white/90", other: "border border-white text-white hover:bg-white/15", pill: "bg-red-600 text-white" },
  amber: { bar: "bg-amber-300 text-amber-950", main: "bg-amber-950 text-white hover:bg-amber-900", other: "border border-amber-950 text-amber-950 hover:bg-amber-950/10", pill: "bg-amber-300 text-amber-950" },
} as const;

/**
 * The court display's alerts strip. It lies OVER the page and takes no room, so nothing on the court moves when a
 * message appears or goes, and it is always on screen without scrolling.
 *
 * - `place="top"` (phones, and an upright iPad): pinned to the top of the screen, inside the Exit / team-names row,
 *   above the scores, clock and score buttons.
 * - `place="over"` (iPad on its side, where the top row is full): over the words of the "Next sub" line, leaving that
 *   line's buttons uncovered. Render this component INSIDE that line's text box, which must be `relative`. While a
 *   sub is due (`quiet`), a message that can be hidden shows as its pill, so "Sub now" is never covered by it.
 * - `place="flow"`: an ordinary row that takes room, as these messages used to be. Only for the one case with nowhere
 *   to overlay: an iPad on its side after the final whistle, when the sub line is gone.
 *
 * One message at a time, in the order given (put the most serious first); "+N" steps to the next.
 */
export function CourtAlerts({ alerts, place, quiet = false }: { alerts: CourtAlert[]; place: "top" | "over" | "flow"; quiet?: boolean }) {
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

  const isPill = (a: CourtAlert) => !a.question && (hidden.has(a.id) || (quiet && opened !== a.id));
  const open = alerts.filter((a) => !isPill(a));
  const pills = alerts.filter(isPill);
  const shown = open.length ? open[Math.min(step, open.length - 1) % open.length] : null;
  const tone = shown ? TONE[shown.tone] : null;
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

  const btn = "inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-2.5 text-sm font-bold";
  const strip = shown && tone && (
    <div
      data-testid="court-alert"
      data-alert={shown.id}
      className={`pointer-events-auto relative flex min-w-0 flex-1 items-center gap-1.5 px-2 shadow-md ${tone.bar} ${pad ? "min-h-11 rounded-md" : "min-h-12"}`}
    >
      {/* Narrow: a few words; tap them for the whole message. Wide: the whole message, two lines at most. */}
      <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left text-sm font-bold leading-tight min-[700px]:hidden">
        <span className="truncate">{shown.short}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 ${more ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      <span className="hidden min-w-0 flex-1 text-sm font-bold leading-tight min-[700px]:line-clamp-2 pad:text-base pad:leading-tight">{shown.full}</span>
      {shown.actions.map((a) => (
        <button key={a.label} type="button" onClick={a.onClick} className={`${btn} ${a.primary ? tone.main : tone.other}`}>
          {a.label}
        </button>
      ))}
      {open.length > 1 && (
        <button type="button" onClick={() => { setStep((s) => (Math.min(s, open.length - 1) + 1) % open.length); setMore(false); }} className={`${btn} min-w-11 ${tone.other}`} aria-label={`${open.length - 1} more: show the next`}>
          +{open.length - 1}
        </button>
      )}
      {!shown.question && (
        <button type="button" onClick={() => hide(shown)} className={`${btn} min-w-11 ${tone.other}`} aria-label={`Hide: ${shown.pill}`}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {more && (
        <div className={`absolute inset-x-0 top-full px-3 py-2 text-sm font-semibold shadow-md min-[700px]:hidden ${tone.bar}`} data-testid="court-alert-more">
          {shown.full}
        </div>
      )}
    </div>
  );

  // Hidden messages: coloured pills with a word on them, beside Exit. Tap one to bring its message back.
  const pillRow = pills.length > 0 && (
    <div className="flex shrink-0 gap-1 pr-1">
      {pills.map((a) => (
        <button key={a.id} type="button" data-testid="court-alert-pill" onClick={() => reopen(a)} aria-label={`${a.pill}: show the message`} className="pointer-events-auto flex h-11 items-start pt-1.5">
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
      {place === "flow" ? (
        (strip || pillRow) && (
          <div className="flex shrink-0 items-start">
            {pillRow}
            {strip}
          </div>
        )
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
          // A question may cover Exit; anything else, and the pills, start to the right of it.
          <div className="pointer-events-none fixed right-0 z-40 flex items-start" style={{ top: "env(safe-area-inset-top)", left: shown?.question ? 0 : "4.5rem" }}>
            {pillRow}
            {strip}
          </div>
        )
      )}
    </>
  );
}
