import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Link } from "wouter";
import { ArrowLeft, ArrowLeftRight, ChevronLeft, ChevronRight, Loader2, Pause, Pencil, Play, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PAD, useMedia } from "@/hooks/use-media";
import { useToast } from "@/hooks/use-toast";
import { toastError } from "@/lib/toast-error";
import { useConfirm } from "@/lib/confirm";
import type { CourtSpot, GroupLayoutId } from "@/lib/basketball-rotation";
import {
  clampToCourt,
  fetchPlays,
  frameAt,
  holderAt,
  playTimeline,
  PLAYS_KEY,
  savePlay,
  stepCount,
  type BasketballPlay,
  type Point,
} from "@/lib/basketball-plays";
import { BenchMarker, COURT_WITH_BENCH_VIEWBOX, PlayDiagram } from "@/components/basketball/court";
import type { PlayDraft } from "@/components/basketball/play-editor";
import { PlayWhiteboard } from "@/components/basketball/play-whiteboard";

/** A drawing that's there but not saved yet. */
const asPlay = (d: PlayDraft): BasketballPlay => ({ ...d, id: d.id ?? 0, name: d.name || "New play", sortOrder: 0 });

/**
 * Full-screen plays for a timeout (court display → Plays). Shows a play big,
 * with the names of whoever is at each spot right now, one step at a time.
 * Players can be dragged around to talk something through, and a new play can
 * be drawn and run right here, saved or not.
 */
export function PlaysViewer({
  open,
  onClose,
  exitHref,
  namesBySpot,
  clockRunning,
  onPauseClock,
  note = null,
  canEdit = false,
  defaultLayout = "guards-front",
  benchSide,
  onBenchSide,
  standalone = false,
  startPlayId = null,
}: {
  open: boolean;
  onClose: () => void;
  /** Where Exit goes: the same place as on the other pages. Not used when `standalone`. */
  exitHref?: string;
  namesBySpot: Partial<Record<CourtSpot, string>>;
  clockRunning: boolean;
  onPauseClock: () => void;
  /** e.g. "Timeout 2 this half · clock stopped at 12:34". */
  note?: string | null;
  /** May draw and save plays. */
  canEdit?: boolean;
  defaultLayout?: GroupLayoutId;
  /** Which side our bench is on, facing the basket we're shooting at now (null = not set yet). */
  benchSide: "left" | "right" | null;
  onBenchSide: (side: "left" | "right") => void;
  /** Outside a game (Team → Plays, Settings → Plays): fills the whole screen and goes back to the list of plays. */
  standalone?: boolean;
  /** The play to show when this mounts. */
  startPlayId?: number | null;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: plays = [], isLoading } = useQuery({ queryKey: PLAYS_KEY, queryFn: fetchPlays, enabled: open });
  const [playId, setPlayId] = useState<number | null>(startPlayId);
  const [listPage, setListPage] = useState(0);
  const pad = useMedia(PAD);
  const landscape = useMedia("(orientation: landscape)");
  // `step` = how many steps have been played (0 = set up). While a step plays,
  // `anim` holds it and how far through it is (0–1).
  const [step, setStep] = useState(0);
  const [anim, setAnim] = useState<{ step: number; t: number } | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const [slow, setSlow] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // Phones: a play's notes lie over its drawing, a tap away.
  const [notesOpen, setNotesOpen] = useState(false);
  // Drawing here: what's open in the editor, and a drawing that isn't saved yet
  // (it survives closing Plays, so a timeout running out doesn't lose it).
  const [editing, setEditing] = useState<PlayDraft | "new" | null>(null);
  const [draft, setDraft] = useState<PlayDraft | null>(null);
  const [showDraft, setShowDraft] = useState(false);
  const latest = useRef<PlayDraft | null>(null);
  // Players dragged around by hand; only on screen, never saved.
  const [moved, setMoved] = useState<Partial<Record<CourtSpot, Point>>>({});
  const play = showDraft && draft ? asPlay(draft) : plays.find((p) => p.id === playId) ?? null;
  const steps = play ? stepCount(play.data) : 1;
  const hasSteps = !!play && play.data.actions.length > 0;
  const timeline = useMemo(() => (play ? playTimeline(play.data) : []), [play]);
  const stepMs = slow ? 3600 : 1500;

  // Run the animation: advance t every frame; at the end of a step, rest there,
  // or go straight into the next step when playing the whole play.
  useEffect(() => {
    if (!anim) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setAnim((a) => {
        if (!a) return a;
        const t = a.t + dt / stepMs;
        if (t < 1) return { ...a, t };
        setStep(a.step);
        if (autoPlay && a.step < steps) return { step: a.step + 1, t: -0.25 }; // short pause between steps
        setAutoPlay(false);
        return null;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [anim !== null, stepMs, autoPlay, steps]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = () => {
    setAnim(null);
    setAutoPlay(false);
  };
  const show = (id: number | null, asDraft = false) => {
    stop();
    setStep(0);
    setShowAll(false);
    setMoved({});
    setPlayId(id);
    setShowDraft(asDraft);
  };
  const save = useMutation({
    mutationFn: (d: PlayDraft) => savePlay({ ...d, name: d.name || `Play ${format(new Date(), "MMM d, h:mm a")}` }),
    onSuccess: (saved) => {
      qc.setQueryData<BasketballPlay[]>(PLAYS_KEY, (old = []) => (old.some((p) => p.id === saved.id) ? old.map((p) => (p.id === saved.id ? saved : p)) : [...old, saved]));
      void qc.invalidateQueries({ queryKey: PLAYS_KEY });
      setEditing(null);
      setDraft(null);
      show(saved.id);
      toast({ title: `Saved "${saved.name}"` });
    },
    onError: (err, d) => {
      // Keep the drawing: it can still be run, and saved later.
      setDraft(d);
      toastError(toast, "Couldn't save the play. It's still here to run; try saving again later", err);
    },
  });
  const openEditor = async (d: PlayDraft | "new") => {
    // Only one unsaved drawing is kept, so starting another would lose it.
    if (draft && d !== draft) {
      const replace = await confirm({
        title: `"${draft.name || "New play"}" isn't saved`,
        description: "Drawing something else now throws it away. To keep it, go back, open it and save it.",
        confirmText: "Throw it away",
        cancelText: "Go back",
        variant: "destructive",
      });
      if (!replace) return;
      setDraft(null);
    }
    stop();
    latest.current = null;
    setEditing(d);
  };
  /** Leaving the whiteboard keeps the drawing as an unsaved play, if there's anything new on it. */
  const keepDrawing = () => {
    if (editing && latest.current && latest.current.data.actions.length > 0 && JSON.stringify(latest.current.data) !== JSON.stringify(editing === "new" ? null : editing.data)) {
      setDraft(latest.current);
      setPlayId(null);
      setShowDraft(true);
    }
  };
  // Outside a game nothing outlives this screen, so leaving with a drawing that
  // isn't saved asks first. (In a game the drawing is kept instead: see below.)
  const unsavedDrawing = () =>
    !!draft ||
    (!!editing && !!latest.current && latest.current.data.actions.length > 0 && JSON.stringify(latest.current.data) !== JSON.stringify(editing === "new" ? null : editing.data));
  const asking = useRef(false);
  const leaving = useRef(false);
  const leave = async () => {
    if (!standalone) return onClose();
    if (asking.current || leaving.current) return;
    if (unsavedDrawing()) {
      asking.current = true;
      const name = (editing && editing !== "new" ? editing.name : draft?.name) || "This drawing";
      const go = await confirm({
        title: `${name === "This drawing" ? name : `"${name}"`} isn't saved`,
        description: "Leaving now throws away what you drew. To keep it, go back and tap Save.",
        confirmText: "Leave without saving",
        cancelText: "Keep drawing",
        variant: "destructive",
      });
      // Not at once: the Escape that closed the question is still on its way here.
      window.setTimeout(() => { asking.current = false; }, 0);
      if (!go) return;
    }
    leaving.current = true;
    // Drop the history entry added below, so the browser's Back goes where it did before.
    if (window.history.state?.playsPreview) window.history.back();
    onClose();
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const unsavedRef = useRef(unsavedDrawing);
  unsavedRef.current = unsavedDrawing;
  // Outside a game: the browser's Back button closes the preview (asking first)
  // instead of leaving the page, and closing the tab with a drawing warns.
  useEffect(() => {
    if (!standalone || !open) return;
    window.history.pushState({ ...(window.history.state ?? {}), playsPreview: true }, "");
    const onPop = () => {
      if (leaving.current) return;
      if (!unsavedRef.current()) {
        leaving.current = true;
        onClose();
        return;
      }
      // Stay put until they answer.
      window.history.pushState({ ...(window.history.state ?? {}), playsPreview: true }, "");
      void leaveRef.current();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (unsavedRef.current()) e.preventDefault();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [standalone, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // However Plays is left (the bottom bar, Escape, Back to court), the drawing is kept.
  useEffect(() => {
    if (open || !editing) return;
    keepDrawing();
    setEditing(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const dragProps = (spot: CourtSpot) => ({
    style: { cursor: anim ? undefined : "grab", touchAction: "none" as const },
    onPointerDown: (e: PointerEvent<SVGGElement>) => {
      if (anim) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<SVGGElement>) => {
      const svg = e.currentTarget.ownerSVGElement;
      if (anim || !svg || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const at = pt.matrixTransform(svg.getScreenCTM()!.inverse());
      setMoved((m) => ({ ...m, [spot]: clampToCourt({ x: at.x, y: at.y }) }));
    },
  });
  const playStep = (n: number) => {
    setMoved({});
    setShowAll(false);
    setStep(n - 1);
    setAutoPlay(false);
    setAnim({ step: n, t: 0 });
  };
  const playAll = () => {
    setMoved({});
    setShowAll(false);
    setStep(0);
    setAutoPlay(true);
    setAnim({ step: 1, t: 0 });
  };

  // What to draw: moving players while a step plays; otherwise everyone where
  // the last step left them, with the next step's arrows showing what's coming.
  const view: Partial<Parameters<typeof PlayDiagram>[0]> = (() => {
    if (!play || !hasSteps) return {};
    if (showAll) return { actionStyle: () => "normal" as const };
    if (anim) {
      const motion = timeline[anim.step - 1];
      const t = Math.max(0, anim.t);
      const frame = frameAt(motion, t);
      return {
        positions: frame.positions,
        ballPoint: frame.ball,
        ballHolder: holderAt(motion, t),
        actionStyle: (a: { step: number }) => (a.step === anim.step ? ("hot" as const) : ("hidden" as const)),
      };
    }
    const rest = step > 0 ? timeline[step - 1] : null;
    return {
      positions: rest?.to,
      ballHolder: rest ? rest.ballTo : play.data.ballSpot,
      actionStyle: (a: { step: number }) => (step >= steps ? ("faded" as const) : a.step === step + 1 ? ("normal" as const) : ("hidden" as const)),
    };
  })();

  useEffect(() => {
    if (!open || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void leaveRef.current();
      if (e.key === "ArrowRight" && !anim && step < steps) playStep(step + 1);
      if (e.key === "ArrowLeft") {
        stop();
        setMoved({});
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, steps, editing, anim !== null, step]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  // A screenful of plays at a time instead of scrolling (phones: four).
  const perPage = !pad ? 4 : landscape ? 8 : 6;
  const pages = Math.max(1, Math.ceil(plays.length / perPage));
  const at = Math.min(listPage, pages - 1);
  const shown = plays.slice(at * perPage, (at + 1) * perPage);
  return (
    <div
      // Everything but the court display's bottom bar (h-14, h-16 on iPad). Outside a game: the whole screen.
      className={standalone ? "fixed inset-0 z-40 flex flex-col bg-background pb-[env(safe-area-inset-bottom)]" : "fixed inset-x-0 bottom-[calc(3.5rem+1px+var(--court-nav-pad,env(safe-area-inset-bottom)))] [@media(orientation:landscape)_and_(max-height:579.98px)]:bottom-[calc(2.75rem+1px+var(--court-nav-pad,env(safe-area-inset-bottom)))] top-0 z-30 flex flex-col bg-background pad:bottom-[calc(4rem+1px+var(--court-nav-pad,env(safe-area-inset-bottom)))] low:bottom-[calc(3.5rem+1px+var(--court-nav-pad,env(safe-area-inset-bottom)))]"}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
      role="region"
      aria-label="Plays"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 md:px-5">
        <div className="flex min-w-0 max-w-full items-center gap-1 sm:gap-2">
          {/* Always here, drawing too. In a game the drawing is kept (see keepDrawing); outside one, leaving asks first. */}
          <Button variant="outline" className="h-11 shrink-0 gap-1 border-2 px-3 font-bold" onClick={() => void leave()}>
            <ArrowLeft className="h-4 w-4" /> {standalone ? "Back to plays" : "Back to court"}
          </Button>
          {!editing && !standalone && exitHref && (
            <Link href={exitHref} className="shrink-0">
              <Button variant="ghost" className="h-11 px-2 text-muted-foreground">Exit</Button>
            </Link>
          )}
          {play && !editing && !standalone && (
            <Button variant="ghost" className="h-11 shrink-0 gap-1 px-2" onClick={() => show(null)}>
              <ChevronLeft className="h-4 w-4" /> All plays
            </Button>
          )}
          <h2 className="line-clamp-2 min-w-0 font-display text-xl font-bold uppercase leading-tight sm:text-2xl sm:leading-tight">
            {editing ? (editing === "new" || !editing.id ? "Draw a play" : "Change the play") : play ? play.name : "Plays"}
          </h2>
          {showDraft && draft && !editing && <span className="shrink-0 rounded-md bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950 dark:bg-amber-900/50 dark:text-amber-100">Not saved</span>}
          {note && <span className="hidden rounded-md bg-amber-100 px-2 py-1 text-sm font-semibold text-amber-950 sm:inline dark:bg-amber-900/50 dark:text-amber-100">{note}</span>}
        </div>
        <div className="flex items-center gap-2">
          {clockRunning && (
            <Button variant="secondary" className="gap-1" onClick={onPauseClock}>
              <Pause className="h-4 w-4" /> Pause clock
            </Button>
          )}
          {(editing || play) && benchSide && (
            <Button variant="outline" className="gap-1" onClick={() => onBenchSide(benchSide === "left" ? "right" : "left")}>
              <ArrowLeftRight className="h-4 w-4" /> Flip bench
            </Button>
          )}
          {editing && (
            <Button variant="ghost" className="gap-1" onClick={() => { keepDrawing(); setEditing(null); }}><ChevronLeft className="h-4 w-4" /> All plays</Button>
          )}
          {canEdit && !play && !editing && (
            <Button className="gap-1" onClick={() => openEditor("new")}>
              <Plus className="h-4 w-4" /> Draw a play
            </Button>
          )}
        </div>
      </div>

      {editing ? (
        <PlayWhiteboard
          key={editing === "new" ? "new" : `${editing.id ?? "draft"}`}
          initial={editing === "new" ? null : editing}
          defaultLayout={defaultLayout}
          names={namesBySpot}
          bench={<BenchMarker side={benchSide} onPick={onBenchSide} />}
          saving={save.isPending}
          onChange={(d) => { latest.current = d; }}
          onRun={(d) => {
            setDraft(d);
            setEditing(null);
            show(null, true);
            playAll();
          }}
          onSave={(d) => save.mutate(d)}
        />
      ) : !play ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 pad:p-5">
          {draft && (
            <button
              type="button"
              onClick={() => show(null, true)}
              className="mb-3 flex w-full items-center justify-between gap-3 rounded-md border-2 border-amber-400 bg-amber-50 px-3 py-2 text-left text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <span><span className="font-bold">{draft.name || "New play"}</span> · not saved yet</span>
              <span className="text-sm font-semibold underline">Open</span>
            </button>
          )}
          {isLoading ? (
            <p className="text-muted-foreground">Loading plays…</p>
          ) : plays.length === 0 ? (
            <p className="text-muted-foreground">No plays yet. {canEdit ? "Tap Draw a play to make one." : "A coach can draw them here or in Settings → Plays."}</p>
          ) : (
            <ul className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-3 landscape:grid-cols-4 landscape:grid-rows-1 pad:landscape:grid-rows-2 pad:portrait:grid-rows-3">
              {shown.map((p) => (
                <li key={p.id} className="min-h-0">
                  <button
                    type="button"
                    onClick={() => show(p.id)}
                    className="flex h-full w-full flex-col overflow-hidden rounded-md border text-left hover:border-primary"
                  >
                    <div className="min-h-0 w-full flex-1 p-1">
                      <PlayDiagram data={p.data} groupLayout={p.groupLayout} />
                    </div>
                    <div className="shrink-0 truncate border-t px-2 py-1.5 text-base font-bold pad:py-2 pad:text-lg">{p.name}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <div className="flex shrink-0 items-center justify-center gap-4 pt-2 pad:pt-3">
              <Button variant="outline" className="gap-1" disabled={at === 0} onClick={() => setListPage(at - 1)}><ChevronLeft className="h-5 w-5" /> Back</Button>
              <span className="font-semibold tabular-nums">{at + 1} of {pages}</span>
              <Button variant="outline" className="gap-1" disabled={at >= pages - 1} onClick={() => setListPage(at + 1)}>More plays <ChevronRight className="h-5 w-5" /></Button>
            </div>
          )}
        </div>
      ) : !pad ? (
        // Phones: the play and its buttons fit the screen, nothing scrolls. On its side, the buttons go beside it.
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-2 overflow-hidden p-2 landscape:grid-cols-[minmax(0,1fr)_15rem] landscape:grid-rows-1">
          <div className="relative flex min-h-0 items-center justify-center [container-type:size]">
            <div className="aspect-[584/470] w-[min(100cqw,calc(100cqh*584/470))]">
              <PlayDiagram viewBox={COURT_WITH_BENCH_VIEWBOX} data={play.data} groupLayout={play.groupLayout} names={namesBySpot} tokenScale={1.25} big {...view} positions={{ ...view.positions, ...moved }} tokenProps={dragProps}>
                <BenchMarker side={benchSide} onPick={onBenchSide} />
              </PlayDiagram>
            </div>
            {notesOpen && play.notes && (
              <div className="absolute inset-0 overflow-hidden rounded-md border bg-background/95 p-3 text-base whitespace-pre-wrap" role="note">
                {play.notes}
              </div>
            )}
          </div>
          <div className="flex min-h-0 flex-col justify-end gap-1.5">
            {hasSteps && (
              <>
                <div className="text-xs font-semibold text-muted-foreground">
                  {anim ? `Step ${anim.step} of ${steps}…` : step === 0 ? "Set up" : step >= steps ? "Done" : `After step ${step} of ${steps}`}
                </div>
                <div className="grid grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] gap-1.5">
                  <Button className="h-11 gap-1 px-2" onClick={anim && autoPlay ? stop : playAll}>
                    {anim && autoPlay ? <><Pause className="h-5 w-5" /> Stop</> : <><Play className="h-5 w-5" /> Play</>}
                  </Button>
                  <Button
                    variant="outline"
                    className="h-11 px-0"
                    aria-label="Back a step"
                    disabled={step === 0 && !anim}
                    onClick={() => {
                      stop();
                      setShowAll(false);
                      setMoved({});
                      setStep((s2) => Math.max(0, (anim ? anim.step - 1 : s2) - (anim ? 0 : 1)));
                    }}
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <Button variant="outline" className="h-11 px-0" aria-label="Next step" disabled={!!anim || step >= steps} onClick={() => playStep(step + 1)}>
                    <ChevronRight className="h-5 w-5" />
                  </Button>
                  <Button
                    variant="outline"
                    className="h-11 px-0"
                    aria-label="Start over"
                    disabled={step === 0 && !anim && !showAll && Object.keys(moved).length === 0}
                    onClick={() => {
                      stop();
                      setStep(0);
                      setShowAll(false);
                      setMoved({});
                    }}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-1.5 text-xs">
              {hasSteps && (
                <>
                  <button type="button" aria-pressed={slow} className={`h-9 rounded-md border px-2 font-semibold ${slow ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setSlow(!slow)}>Slow</button>
                  <button
                    type="button"
                    aria-pressed={showAll}
                    className={`h-9 rounded-md border px-2 font-semibold ${showAll ? "bg-primary text-primary-foreground" : ""}`}
                    onClick={() => {
                      stop();
                      setStep(0);
                      setShowAll((v) => !v);
                    }}
                  >
                    All lines
                  </button>
                </>
              )}
              {play.notes && (
                <button type="button" aria-pressed={notesOpen} className={`h-9 rounded-md border px-2 font-semibold ${notesOpen ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setNotesOpen((v) => !v)}>Notes</button>
              )}
              {Object.keys(moved).length > 0 && (
                <button type="button" className="h-9 rounded-md border px-2 font-semibold" onClick={() => setMoved({})}>Put them back</button>
              )}
              {canEdit && (
                <button type="button" className="flex h-9 items-center gap-1 rounded-md border px-2 font-semibold" onClick={() => openEditor(showDraft && draft ? draft : { id: play.id, name: play.name, notes: play.notes, groupLayout: play.groupLayout, data: play.data })}>
                  <Pencil className="h-3.5 w-3.5" /> {showDraft ? "Keep drawing" : "Draw on it"}
                </button>
              )}
              {canEdit && showDraft && draft && (
                <>
                  <button type="button" className="h-9 rounded-md border px-2 font-semibold" onClick={() => { setDraft(null); show(null); }}>Discard</button>
                  <button type="button" className="flex h-9 items-center gap-1 rounded-md bg-primary px-2 font-semibold text-primary-foreground disabled:opacity-60" disabled={save.isPending} onClick={() => save.mutate(draft)}>
                    {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save play
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden p-3 pad:p-5 pad:landscape:grid-cols-[minmax(0,1fr)_18rem] pad:landscape:grid-rows-1 pad:portrait:grid-rows-[minmax(0,1fr)_auto]">
          <div className="flex min-h-0 items-center justify-center">
            <div className="aspect-[584/470] max-h-full w-full max-w-[min(100%,calc((100dvh-12rem)*584/470))] pad:aspect-auto pad:h-full pad:max-w-none">
              <PlayDiagram viewBox={COURT_WITH_BENCH_VIEWBOX} data={play.data} groupLayout={play.groupLayout} names={namesBySpot} tokenScale={1.25} big {...view} positions={{ ...view.positions, ...moved }} tokenProps={dragProps}>
                <BenchMarker side={benchSide} onPick={onBenchSide} />
              </PlayDiagram>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            {hasSteps && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-muted-foreground">
                  {anim ? `Step ${anim.step} of ${steps}…` : step === 0 ? "Set up" : step >= steps ? "Done" : `After step ${step} of ${steps}`}
                </div>
                <Button size="lg" className="w-full gap-2" onClick={anim && autoPlay ? stop : playAll}>
                  {anim && autoPlay ? <><Pause className="h-5 w-5" /> Stop</> : <><Play className="h-5 w-5" /> Play the whole play</>}
                </Button>
                <div className="flex gap-2">
                  <Button
                    size="lg"
                    variant="outline"
                    className="flex-1 gap-1"
                    disabled={step === 0 && !anim}
                    onClick={() => {
                      stop();
                      setShowAll(false);
                      setMoved({});
                      setStep((s2) => Math.max(0, (anim ? anim.step - 1 : s2) - (anim ? 0 : 1)));
                    }}
                  >
                    <ChevronLeft className="h-5 w-5" /> Back
                  </Button>
                  <Button size="lg" variant="outline" className="flex-1 gap-1" disabled={!!anim || step >= steps} onClick={() => playStep(step + 1)}>
                    Next step <ChevronRight className="h-5 w-5" />
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex h-11 overflow-hidden rounded-md border text-sm font-semibold" role="radiogroup" aria-label="Speed">
                    {[false, true].map((isSlow) => (
                      <button
                        key={String(isSlow)}
                        type="button"
                        role="radio"
                        aria-checked={slow === isSlow}
                        onClick={() => setSlow(isSlow)}
                        className={`px-3 ${slow === isSlow ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                      >
                        {isSlow ? "Slow" : "Normal"}
                      </button>
                    ))}
                  </div>
                  <Button
                    variant="outline"
                    className="h-11 flex-1 gap-1"
                    disabled={step === 0 && !anim && !showAll && Object.keys(moved).length === 0}
                    onClick={() => {
                      stop();
                      setStep(0);
                      setShowAll(false);
                      setMoved({});
                    }}
                  >
                    <RotateCcw className="h-4 w-4" /> Start over
                  </Button>
                </div>
                <Button
                  variant="outline"
                  className="h-11 w-full"
                  onClick={() => {
                    stop();
                    setStep(0);
                    setShowAll((v) => !v);
                  }}
                >
                  {showAll ? "Hide the lines" : "Show every line at once"}
                </Button>
              </div>
            )}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => openEditor(showDraft && draft ? draft : { id: play.id, name: play.name, notes: play.notes, groupLayout: play.groupLayout, data: play.data })}>
                  <Pencil className="h-4 w-4" /> {showDraft ? "Keep drawing" : "Draw on it"}
                </Button>
                {showDraft && draft && (
                  <Button variant="ghost" className="h-11" onClick={() => { setDraft(null); show(null); }}>Discard</Button>
                )}
                {showDraft && draft && (
                  <Button className="h-11 flex-1 gap-1" disabled={save.isPending} onClick={() => save.mutate(draft)}>
                    {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save play
                  </Button>
                )}
              </div>
            )}
            {play.notes && <p className="whitespace-pre-wrap rounded-md bg-muted/60 p-3 text-base">{play.notes}</p>}
            <p className="text-xs text-muted-foreground">
              {benchSide ? "" : "Tap the side our bench is on. "}Drag a player to move them; the saved play doesn't change.
              {Object.keys(moved).length > 0 && (
                <button type="button" className="ml-1 text-primary underline" onClick={() => setMoved({})}>Put them back</button>
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
