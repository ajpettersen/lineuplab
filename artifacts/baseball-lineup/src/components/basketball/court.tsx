import { useId, type ReactNode, type SVGProps } from "react";
import { groupsFor, type CourtSpot, type GroupLayoutId } from "@/lib/basketball-rotation";
import { screenBar, smoothPath, zigzagPath, type PlayAction, type PlayData } from "@/lib/basketball-plays";

/** Half-court lines (viewBox 0 0 500 470, basket at the bottom). */
export function CourtLines() {
  return (
    <>
      <rect x="2" y="2" width="496" height="466" rx="6" className="fill-amber-100 stroke-amber-900/60 dark:fill-amber-950/40 dark:stroke-amber-200/40" strokeWidth="3" />
      <g className="fill-none stroke-amber-900/60 dark:stroke-amber-200/40" strokeWidth="3">
        <rect x="190" y="280" width="120" height="188" />
        <circle cx="250" cy="280" r="60" />
        <path d="M 35 468 L 35 400 A 215 215 0 0 1 465 400 L 465 468" />
        <line x1="220" y1="430" x2="280" y2="430" />
        <circle cx="250" cy="415" r="11" />
        <path d="M 190 2 A 60 60 0 0 0 310 2" />
      </g>
    </>
  );
}

// Light on a dark court (see .court-dark in index.css).
const STROKE = "var(--play-line, #0f172a)";
export const HOT_STROKE = "var(--play-hot, #b45309)";
export const PEN_STROKE = "var(--play-pen, #dc2626)";

/** The half court plus a strip down each side for our bench. */
export const COURT_WITH_BENCH_VIEWBOX = "-42 0 584 470";

/**
 * Our bench beside the court, so players can tell which sideline is which.
 * Until it's set, both sides ask; after that, tapping it moves it across.
 */
export function BenchMarker({ side, onPick }: { side: "left" | "right" | null; onPick?: (side: "left" | "right") => void }) {
  const strip = (at: "left" | "right") => {
    const set = side === at;
    const x = at === "left" ? -38 : 506;
    const pick = onPick && (() => onPick(set ? (at === "left" ? "right" : "left") : at));
    return (
      <g
        key={at}
        transform={`translate(${x} 95)`}
        onPointerDown={pick && ((e) => { e.stopPropagation(); e.preventDefault(); pick(); })}
        role={pick ? "button" : undefined}
        aria-label={set ? `Our bench is on the ${at}. Tap to switch sides.` : `Put our bench on the ${at}`}
        style={{ cursor: pick ? "pointer" : undefined }}
      >
        <rect width="32" height="280" rx="8" className={set ? "fill-emerald-700" : "fill-transparent stroke-muted-foreground"} strokeWidth="2" strokeDasharray={set ? undefined : "6 6"} />
        <text transform="translate(16 140) rotate(-90)" textAnchor="middle" dy="0.35em" className={set ? "fill-white" : "fill-muted-foreground"} style={{ font: `800 ${set ? 23 : 18}px sans-serif`, letterSpacing: "0.06em" }}>
          {set ? "OUR BENCH" : "Our bench here?"}
        </text>
      </g>
    );
  };
  return <>{(["left", "right"] as const).filter((at) => side === null || side === at).map(strip)}</>;
}

/** One drawn action (cut / pass / dribble / screen). */
export function ActionPath({ action, markerId, faded, highlight, big }: { action: PlayAction; markerId: string; faded?: boolean; highlight?: boolean; big?: boolean }) {
  const common: SVGProps<SVGPathElement> = {
    fill: "none",
    stroke: highlight ? HOT_STROKE : STROKE,
    strokeWidth: (highlight ? 4 : 3) + (big ? 2 : 0),
    strokeLinecap: "round",
    strokeLinejoin: "round",
    opacity: faded ? 0.3 : 1,
  };
  if (action.type === "screen") {
    const bar = screenBar(action.points);
    return (
      <g opacity={faded ? 0.3 : 1}>
        <path d={smoothPath(action.points)} {...common} opacity={1} />
        {bar && <line x1={bar.a.x} y1={bar.a.y} x2={bar.b.x} y2={bar.b.y} stroke={common.stroke} strokeWidth={5} strokeLinecap="round" />}
      </g>
    );
  }
  if (action.type === "pen") return <path d={smoothPath(action.points)} {...common} stroke={PEN_STROKE} strokeWidth={big ? 6 : 4} />;
  const d = action.type === "dribble" ? zigzagPath(action.points) : smoothPath(action.points);
  return <path d={d} {...common} strokeDasharray={action.type === "pass" ? (big ? "12 11" : "9 7") : undefined} markerEnd={`url(#${markerId})`} />;
}

/**
 * A play's layers: the actions (up to `uptoStep`, with that step highlighted
 * when stepping through) and the 1–5 tokens with their group initial and,
 * optionally, a player name under each.
 */
export function PlayLayers({
  data,
  groupLayout,
  names,
  uptoStep,
  showStepNumbers,
  tokenProps,
  tokenScale = 1,
  big = false,
  positions,
  ballHolder,
  ballPoint,
  actionStyle,
}: {
  data: PlayData;
  /** Override where players are drawn (playback). */
  positions?: Partial<Record<CourtSpot, { x: number; y: number }>>;
  /** Override who has the ball (playback); null = nobody. */
  ballHolder?: CourtSpot | null;
  /** The ball in the air (playback). */
  ballPoint?: { x: number; y: number } | null;
  /** Playback: how to draw each line; overrides `uptoStep`. */
  actionStyle?: (a: PlayAction) => "hidden" | "faded" | "normal" | "hot";
  groupLayout: GroupLayoutId;
  names?: Partial<Record<CourtSpot, string>>;
  uptoStep?: number;
  showStepNumbers?: boolean;
  tokenProps?: (spot: CourtSpot) => SVGProps<SVGGElement>;
  tokenScale?: number;
  /** For kids looking at it from a few feet away: thick lines, big names, no small print. */
  big?: boolean;
}) {
  const markerId = useId().replace(/:/g, "");
  const markerHot = `${markerId}-hot`;
  const groups = groupsFor({ groupLayout, guardSpots: 2, frontSpots: 3 });
  const short = (spot: CourtSpot) => groups.find((g) => g.spots.includes(spot))?.short ?? "";
  const styleOf = (a: PlayAction) =>
    actionStyle
      ? actionStyle(a)
      : uptoStep === undefined
        ? "normal"
        : a.step > uptoStep
          ? "hidden"
          : a.step === uptoStep && uptoStep > 0
            ? "hot"
            : a.step < uptoStep
              ? "faded"
              : "normal";
  const actions = data.actions.filter((a) => styleOf(a) !== "hidden");
  const holder = ballHolder === undefined ? data.ballSpot : ballHolder;
  return (
    <>
      <defs>
        <marker id={markerId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={STROKE} />
        </marker>
        <marker id={markerHot} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={HOT_STROKE} />
        </marker>
      </defs>
      {actions.map((a, i) => {
        const style = styleOf(a);
        const hot = style === "hot";
        return <ActionPath key={i} action={a} markerId={hot ? markerHot : markerId} faded={style === "faded"} highlight={hot} big={big} />;
      })}
      {showStepNumbers &&
        actions.map((a, i) => (
          <g key={`n${i}`} transform={`translate(${midOf(a.points).x} ${midOf(a.points).y - 12})`}>
            <circle r="9" fill="#fff" stroke="#0f172a" strokeWidth="1.5" />
            <text textAnchor="middle" dy="0.35em" fontSize="11" fontWeight="700" fill="#0f172a">{a.step}</text>
          </g>
        ))}
      {data.players.map((base) => {
        const p = { ...base, ...(positions?.[base.spot] ?? {}) };
        const name = names?.[p.spot];
        const r = 22 * tokenScale;
        const nameW = name ? Math.min(150, Math.max(56, Math.min(name.length, 11) * 12.5 + 16)) : 0;
        // Names stay inside the drawing when a player is near an edge.
        const nameX = Math.max(-38 + nameW / 2 - p.x, Math.min(538 - nameW / 2 - p.x, 0));
        const nameUp = p.y > 418;
        return (
          <g key={p.spot} transform={`translate(${p.x} ${p.y})`} {...tokenProps?.(p.spot)}>
            <circle r={r} className="fill-primary stroke-background" strokeWidth={3} />
            <text textAnchor="middle" dy={big ? "0.36em" : "0.1em"} className="fill-primary-foreground" style={{ font: `700 ${(big ? 27 : 18) * tokenScale}px var(--font-display, sans-serif)` }}>
              {p.spot}
            </text>
            {!big && <text textAnchor="middle" dy={`${1.3}em`} className="fill-primary-foreground" style={{ font: `600 ${9 * tokenScale}px sans-serif`, opacity: 0.85 }}>
              {short(p.spot)}
            </text>}
            {holder === p.spot && <circle cx={r * 0.85} cy={-r * 0.85} r={(big ? 11 : 7) * tokenScale} fill="#f97316" stroke="#7c2d12" strokeWidth={1.5} />}
            {name && big && (
              <g transform={`translate(${nameX} ${nameUp ? -r - 34 : r + 3})`}>
                <rect x={-nameW / 2} width={nameW} height={30} rx={8} className="fill-background stroke-border" strokeWidth={1.5} />
                <text textAnchor="middle" y={22} className="fill-foreground" style={{ font: "800 21px sans-serif" }}>
                  {name.length > 11 ? `${name.slice(0, 10)}…` : name}
                </text>
              </g>
            )}
            {name && !big && (
              <>
                <rect x={-55} y={r + 3} width={110} height={22} rx={6} className="fill-background/95 stroke-border" strokeWidth={1.5} />
                <text textAnchor="middle" y={r + 19} className="fill-foreground" style={{ font: "700 14px sans-serif" }}>
                  {name.length > 12 ? `${name.slice(0, 11)}…` : name}
                </text>
              </>
            )}
          </g>
        );
      })}
      {ballPoint && <circle cx={ballPoint.x} cy={ballPoint.y} r={(big ? 12 : 8) * tokenScale} fill="#f97316" stroke="#7c2d12" strokeWidth={1.5} />}
    </>
  );
}

/** The middle of a line (for its step number). */
function midOf(points: { x: number; y: number }[]): { x: number; y: number } {
  if (points.length === 2) return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
  return points[Math.floor(points.length / 2)];
}

/** A complete, read-only play diagram. */
export function PlayDiagram(props: Parameters<typeof PlayLayers>[0] & { className?: string; children?: ReactNode; viewBox?: string }) {
  const { className, children, viewBox = "0 0 500 470", ...rest } = props;
  return (
    <svg viewBox={viewBox} className={className ?? "h-full w-full"} role="img" aria-label="Play diagram">
      <CourtLines />
      <PlayLayers {...rest} />
      {children}
    </svg>
  );
}
