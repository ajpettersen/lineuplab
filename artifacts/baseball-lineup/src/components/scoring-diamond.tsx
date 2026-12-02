import { useRef } from "react";
import type { Runner } from "@workspace/scoring";

/**
 * The diamond on the scorekeeper's screen: who is playing where this
 * inning (from the saved lineup, the same source the Field Display uses)
 * and who is standing on each base (from the event log).
 *
 * Positions are laid out as percentages of a square so it scales from a
 * phone to the iPad without a fixed-size canvas.
 */
const SPOTS: Array<{ pos: string; left: number; top: number }> = [
  { pos: "P", left: 50, top: 56 },
  { pos: "C", left: 50, top: 88 },
  { pos: "1B", left: 72, top: 50 },
  { pos: "2B", left: 61, top: 36 },
  { pos: "SS", left: 39, top: 36 },
  { pos: "3B", left: 28, top: 50 },
  { pos: "LF", left: 18, top: 16 },
  { pos: "CF", left: 50, top: 8 },
  { pos: "RF", left: 82, top: 16 },
  // Ten-player field: some teams play four outfielders.
  { pos: "LCF", left: 36, top: 8 },
  { pos: "RCF", left: 64, top: 8 },
];

/** Bases drawn at the corners, with the runner on them if we know who. */
const BASE_SPOTS: Array<{ left: number; top: number; label: string }> = [
  { left: 78, top: 56, label: "1st" },
  { left: 50, top: 28, label: "2nd" },
  { left: 22, top: 56, label: "3rd" },
];

export function ScoringDiamond({
  positions,
  runners,
  nameOf,
  atBat,
  onRunnerTap,
  onRunnerHold,
}: {
  /** Position code → player id, for the inning being scored. */
  positions: Record<string, number>;
  runners: [Runner, Runner, Runner];
  nameOf: (playerId: number) => string;
  atBat: number | null;
  /** Tap a runner: moves them up one base (home = scores). */
  onRunnerTap?: (base: 1 | 2 | 3) => void;
  /** Hold a runner: everything else — why they moved, or that they were out. */
  onRunnerHold?: (base: 1 | 2 | 3) => void;
}) {
  return (
    <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-lg bg-[radial-gradient(ellipse_at_50%_85%,#1d4428_0%,#15311d_60%,#102417_100%)]">
      {/* Mown stripes, faint — enough to read as a field, not a texture. */}
      <div
        className="absolute inset-0 opacity-[0.12]"
        style={{ backgroundImage: "repeating-linear-gradient(90deg, transparent 0 22px, #fff 22px 44px)" }}
      />
      {/* Infield dirt, just enough shape to read as a diamond. */}
      <div className="absolute left-1/2 top-[52%] h-[48%] w-[48%] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-sm bg-[#8a5a36]/75" />

      {SPOTS.filter((s) => positions[s.pos] != null).map((s) => (
        <span
          key={s.pos}
          className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
          style={{ left: `${s.left}%`, top: `${s.top}%` }}
        >
          <span className="block rounded bg-black/55 px-1.5 py-0.5 font-broadcast text-[10px] uppercase tracking-wider text-accent">
            {s.pos}
          </span>
          <span className="mt-0.5 block max-w-[5.5rem] truncate text-[11px] font-medium text-white drop-shadow">
            {nameOf(positions[s.pos]!)}
          </span>
        </span>
      ))}

      {BASE_SPOTS.map((b, i) => {
        const runner = runners[i];
        const occupied = runner !== undefined;
        const base = (i + 1) as 1 | 2 | 3;
        const label = occupied
          ? `${typeof runner === "number" ? nameOf(runner) : "Runner"} on ${b.label} — tap to advance, hold for more`
          : `${b.label} empty`;
        return (
          <BaseSpot
            key={b.label}
            left={b.left}
            top={b.top}
            occupied={occupied}
            interactive={occupied && !!onRunnerTap}
            ariaLabel={label}
            name={occupied ? (typeof runner === "number" ? nameOf(runner) : "Runner") : null}
            onTap={() => onRunnerTap?.(base)}
            onHold={() => onRunnerHold?.(base)}
          />
        );
      })}

      {onRunnerTap && runners.some((r) => r !== undefined) && (
        <span className="absolute left-1/2 top-1.5 -translate-x-1/2 rounded-full bg-black/55 px-2.5 py-0.5 text-[10px] text-white/50">
          Tap a runner to advance · hold for more
        </span>
      )}
      {atBat != null && (
        <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-accent/30 bg-black/65 px-3 py-1 font-broadcast text-[11px] uppercase tracking-wider text-white/70">
          At bat <span className="ml-1 font-bold text-accent">{nameOf(atBat)}</span>
        </span>
      )}
    </div>
  );
}

/**
 * One base. A tap advances that runner a base — the common case, and
 * worth being instant. Press and hold opens the rest (why they moved,
 * scoring from third, thrown out), so the quick action stays quick
 * without hiding the detail.
 */
function BaseSpot({
  left,
  top,
  occupied,
  interactive,
  ariaLabel,
  name,
  onTap,
  onHold,
}: {
  left: number;
  top: number;
  occupied: boolean;
  interactive: boolean;
  ariaLabel: string;
  name: string | null;
  onTap: () => void;
  onHold: () => void;
}) {
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  const startHold = () => {
    held.current = false;
    holdTimer.current = setTimeout(() => {
      held.current = true;
      try {
        navigator.vibrate?.(20);
      } catch {
        // Not supported — the sheet opening is feedback enough.
      }
      onHold();
    }, 450);
  };
  const endHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const content = (
    <>
      <span
        className={`mx-auto block h-4 w-4 rotate-45 rounded-[2px] ${
          occupied ? "bg-accent shadow-[0_0_10px_rgba(251,191,36,0.6)]" : "bg-white/35"
        }`}
      />
      {name && (
        <span className="mt-1 block max-w-[5.5rem] truncate text-[11px] font-semibold text-accent drop-shadow">
          {name}
        </span>
      )}
    </>
  );

  if (!interactive) {
    return (
      <span
        className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
        style={{ left: `${left}%`, top: `${top}%` }}
        aria-label={ariaLabel}
      >
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="absolute -translate-x-1/2 -translate-y-1/2 rounded-lg p-2 text-center transition-transform active:scale-95"
      style={{ left: `${left}%`, top: `${top}%` }}
      aria-label={ariaLabel}
      data-testid={`base-runner-${left}`}
      onPointerDown={startHold}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onClick={() => {
        // A completed hold already acted; don't advance as well.
        if (held.current) {
          held.current = false;
          return;
        }
        try {
          navigator.vibrate?.(12);
        } catch {
          // ignore
        }
        onTap();
      }}
    >
      {content}
    </button>
  );
}
