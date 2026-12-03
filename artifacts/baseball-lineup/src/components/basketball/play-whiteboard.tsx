import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Eraser, Loader2, Move, Pencil, Play, Save, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CourtSpot, GroupLayoutId } from "@/lib/basketball-rotation";
import {
  addStroke,
  blankPlay,
  clampToCourt,
  distanceToLine,
  MAX_PLAY_LINES,
  positionsAt,
  smoothPath,
  stepCount,
  zigzagPath,
  type PlayActionType,
  type PlayData,
  type Point,
} from "@/lib/basketball-plays";
import { COURT_WITH_BENCH_VIEWBOX, CourtLines, HOT_STROKE, PEN_STROKE, PlayLayers } from "@/components/basketball/court";
import { keepAttached } from "@/components/basketball/play-attach";
import type { PlayDraft } from "@/components/basketball/play-editor";

type Tool = "move" | "erase" | PlayActionType;

const line = (d: string, extra?: ReactNode, dash?: string) => (
  <svg viewBox="0 0 30 24" className="h-6 w-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
    <path d={d} strokeDasharray={dash} />
    {extra}
  </svg>
);
const head = <path d="M 22 6 L 28 12 L 22 18" />;
const TOOLS: { tool: Tool; label: string; hint: string; icon: ReactNode }[] = [
  { tool: "move", label: "Move", hint: "Drag players into place. Tap one to give them the ball.", icon: <Move className="h-6 w-6" /> },
  { tool: "cut", label: "Run", hint: "Draw from a player to where they run.", icon: line("M 2 12 L 27 12", head) },
  { tool: "dribble", label: "Dribble", hint: "Draw from the ball handler to where they dribble.", icon: line("M 2 12 L 6 6 L 11 18 L 16 6 L 21 14 L 27 12", head) },
  { tool: "pass", label: "Pass", hint: "Draw from the passer to whoever catches it.", icon: line("M 2 12 L 26 12", head, "4 5") },
  { tool: "screen", label: "Screen", hint: "Draw from a player to where they set the screen.", icon: line("M 2 12 L 24 12", <path d="M 25 4 L 25 20" />) },
  { tool: "pen", label: "Pen", hint: "Draw anything: circle a spot, mark an area.", icon: <Pencil className="h-6 w-6" /> },
  { tool: "erase", label: "Erase", hint: "Rub out a line.", icon: <Eraser className="h-6 w-6" /> },
];

/**
 * Drawing a play like on a whiteboard (court display → Plays): the court fills
 * the screen, pick a marker and draw. Every step starts with the players
 * where the last one left them. Names and saving come last, if at all.
 */
export function PlayWhiteboard({
  initial,
  defaultLayout,
  names,
  bench,
  saving,
  onRun,
  onSave,
  onChange,
}: {
  initial: PlayDraft | null;
  defaultLayout: GroupLayoutId;
  names: Partial<Record<CourtSpot, string>>;
  /** Our bench, drawn beside the court. */
  bench: ReactNode;
  saving: boolean;
  onRun: (play: PlayDraft) => void;
  onSave: (play: PlayDraft) => void;
  /** Every change, so a drawing isn't lost when the timeout ends. */
  onChange: (play: PlayDraft) => void;
}) {
  const [data, setData] = useState<PlayData>(() => initial?.data ?? blankPlay());
  const [step, setStep] = useState(() => stepCount(initial?.data ?? blankPlay()));
  const [tool, setTool] = useState<Tool>(initial ? "cut" : "move");
  const [history, setHistory] = useState<{ data: PlayData; step: number }[]>([]);
  const [stroke, setStroke] = useState<{ type: PlayActionType; points: Point[] } | null>(null);
  const [drag, setDrag] = useState<{ spot: CourtSpot; from: Point; moved: boolean; before: PlayData } | null>(null);
  const erasing = useRef<PlayData | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(initial?.name ?? "");
  const svgRef = useRef<SVGSVGElement>(null);
  const groupLayout = initial?.groupLayout ?? defaultLayout;

  const draft: PlayDraft = { id: initial?.id, name: name.trim(), notes: initial?.notes ?? null, groupLayout, data };
  const report = useRef(onChange);
  report.current = onChange;
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => report.current(latest.current), [data, name]);

  // Where everyone is when this step starts, and who has the ball.
  const now = useMemo(() => positionsAt(data, step), [data, step]);
  const steps = Math.max(stepCount(data), step);
  const full = data.actions.length >= MAX_PLAY_LINES;

  const remember = (before: PlayData) => setHistory((h) => [...h, { data: before, step }].slice(-60));
  const change = (next: PlayData) => {
    remember(data);
    setData(next);
  };
  const undo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setData(last.data);
    setStep(last.step);
    setHistory((h) => h.slice(0, -1));
  };

  const toCourt = (e: PointerEvent): Point => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return clampToCourt({ x: p.x, y: p.y });
  };
  const playerAt = (p: Point): CourtSpot | null => {
    let best: CourtSpot | null = null;
    let bestD = 36;
    for (const { spot } of data.players) {
      const q = now.positions[spot];
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = spot;
      }
    }
    return best;
  };
  const eraseAt = (p: Point) =>
    setData((d) => {
      const hit = d.actions.findIndex((a) => a.step === step && distanceToLine(p, a.points) < 14);
      return hit < 0 ? d : { ...d, actions: d.actions.filter((_, i) => i !== hit) };
    });

  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (stroke || drag || erasing.current) return; // one finger at a time
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toCourt(e);
    if (tool === "erase") {
      erasing.current = data;
      eraseAt(p);
      return;
    }
    const spot = playerAt(p);
    if (tool === "move") {
      if (spot === null) return;
      // The set-up is step 1; after that, dragging someone draws their run.
      if (step === 1) setDrag({ spot, from: p, moved: false, before: data });
      else if (!full) setStroke({ type: "cut", points: [now.positions[spot], p] });
      return;
    }
    if (full) return;
    setStroke({ type: tool, points: tool !== "pen" && spot !== null ? [now.positions[spot], p] : [p] });
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!stroke && !drag && !erasing.current) return;
    const p = toCourt(e);
    if (erasing.current) eraseAt(p);
    else if (drag) {
      if (!drag.moved && Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < 6) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      setData((d) => keepAttached(d, { ...d, players: d.players.map((x) => (x.spot === drag.spot ? { ...x, x: Math.round(p.x), y: Math.round(p.y) } : x)) }));
    } else if (stroke) {
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= 3) setStroke({ ...stroke, points: [...stroke.points, p] });
    }
  };
  const onUp = () => {
    if (erasing.current) {
      if (erasing.current !== data) remember(erasing.current);
      erasing.current = null;
    }
    if (drag) {
      if (drag.moved) remember(drag.before);
      else if (data.ballSpot !== drag.spot) change({ ...data, ballSpot: drag.spot });
      setDrag(null);
    }
    if (stroke) {
      const next = addStroke(data, stroke.type, step, stroke.points, now.positions);
      if (next) change(next);
      setStroke(null);
    }
  };

  const drawing = stroke && (
    <path
      d={stroke.type === "dribble" ? zigzagPath(stroke.points) : stroke.type === "pass" ? smoothPath([stroke.points[0], stroke.points[stroke.points.length - 1]]) : smoothPath(stroke.points)}
      fill="none"
      stroke={stroke.type === "pen" ? PEN_STROKE : HOT_STROKE}
      strokeWidth="4"
      strokeLinecap="round"
      strokeDasharray={stroke.type === "pass" ? "9 7" : undefined}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 p-1 md:p-3">
        <svg
          ref={svgRef}
          viewBox={COURT_WITH_BENCH_VIEWBOX}
          className="h-full w-full touch-none select-none"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          style={{ cursor: tool === "move" ? "grab" : "crosshair" }}
          role="img"
          aria-label="Draw the play"
        >
          <CourtLines />
          <PlayLayers
            data={data}
            groupLayout={groupLayout}
            names={names}
            big
            tokenScale={1.25}
            positions={now.positions}
            ballHolder={now.holder}
            actionStyle={(a) => (a.step > step ? "hidden" : a.step < step ? "faded" : "normal")}
          />
          {drawing}
          {bench}
        </svg>
      </div>

      <div className="space-y-2 border-t px-2 pb-2 pt-2 md:px-5">
        <p className="text-center text-xs text-muted-foreground" aria-live="polite">
          {full ? "That's as many lines as a play can hold. Erase one to add more." : step > 1 && tool === "move" ? "Drag a player to where they go next." : TOOLS.find((t) => t.tool === tool)!.hint}
        </p>
        <div className="mx-auto grid max-w-3xl grid-cols-7 gap-1" role="radiogroup" aria-label="Markers">
          {TOOLS.map((t) => (
            <button
              key={t.tool}
              type="button"
              role="radio"
              aria-checked={tool === t.tool}
              onClick={() => setTool(t.tool)}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-md border-2 text-[11px] font-bold sm:text-sm ${tool === t.tool ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
            >
              <span className="flex h-6 items-center">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
        {naming ? (
          <form
            className="mx-auto flex max-w-3xl flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onSave(draft);
            }}
          >
            <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name it (optional)" aria-label="Play name" className="h-11 min-w-40 flex-1" />
            <Button type="button" variant="ghost" className="h-11" onClick={() => setNaming(false)}>Back</Button>
            {initial?.id && (
              <Button type="button" variant="outline" className="h-11" disabled={saving} onClick={() => onSave({ ...draft, id: undefined, name: draft.name === initial.name ? `${draft.name} 2`.slice(0, 60) : draft.name })}>
                Save as new
              </Button>
            )}
            <Button type="submit" className="h-11 gap-1" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} {initial?.id ? "Save changes" : "Save"}
            </Button>
          </form>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-1">
            <div className="flex gap-1">
              <Button variant="outline" size="icon" className="h-11 w-11" aria-label="Undo" disabled={history.length === 0} onClick={undo}><Undo2 className="h-5 w-5" /></Button>
              <Button variant="outline" size="icon" className="h-11 w-11" aria-label={`Clear step ${step}`} disabled={!data.actions.some((a) => a.step === step)} onClick={() => change({ ...data, actions: data.actions.filter((a) => a.step !== step) })}>
                <Trash2 className="h-5 w-5" />
              </Button>
            </div>
            <div className="flex items-center rounded-md border">
              <Button variant="ghost" size="icon" className="h-11 w-9" aria-label="Previous step" disabled={step === 1} onClick={() => setStep(step - 1)}><ChevronLeft className="h-5 w-5" /></Button>
              <span className="min-w-12 text-center text-sm font-bold">Step {step}</span>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-9"
                aria-label={step < steps ? "Next step" : "Add a step"}
                disabled={step >= 10 || (step >= stepCount(data) && !data.actions.some((a) => a.step === step))}
                onClick={() => setStep(step + 1)}
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
            <div className="flex w-full gap-2 sm:w-auto">
              <Button variant="secondary" className="h-11 flex-1 gap-1 px-4" disabled={!data.actions.some((a) => a.type !== "pen")} onClick={() => onRun(draft)}><Play className="h-4 w-4" /> Run it</Button>
              <Button className="h-11 flex-1 gap-1 px-4" onClick={() => setNaming(true)}><Save className="h-4 w-4" /> Save</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
