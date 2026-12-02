import { useState } from "react";
import type { GameEventInput, PitchCall, PlayResult, ScoringState } from "@workspace/scoring";
import { Undo2 } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * The scorekeeper's thumb zone.
 *
 * Shaped around how the job is actually done: one hand, phone low, eyes
 * on the field. One target you can hit without aiming — PITCH — then a
 * menu of what it was, and a second menu only when the ball is put in
 * play. Two deliberate taps beat five adjacent buttons and a mis-tap.
 *
 * Undo sits beside it at the same height rather than hidden in a corner,
 * because a scorekeeper watching the field taps the wrong thing often,
 * and the fix has to be as reachable as the mistake.
 *
 * Every tap buzzes, so it's confirmed without looking down.
 */
const HITS: Array<{ result: PlayResult; label: string }> = [
  { result: "single", label: "Single" },
  { result: "double", label: "Double" },
  { result: "triple", label: "Triple" },
  { result: "home_run", label: "Home Run" },
];

const OUTS: Array<{ result: PlayResult; label: string }> = [
  { result: "field_out", label: "Out" },
  { result: "double_play", label: "Double Play" },
  { result: "sacrifice", label: "Sacrifice" },
  { result: "infield_fly", label: "Infield Fly" },
];

const REACHED: Array<{ result: PlayResult; label: string }> = [
  { result: "error", label: "On Error" },
  { result: "fielders_choice", label: "Fielder's Choice" },
  { result: "interference", label: "Interference" },
];

/** What the pitch was. Ordered by how often it happens. */
const PITCH_OPTIONS: Array<{ call: PitchCall; label: string; sub?: string; tone?: string }> = [
  { call: "ball", label: "Ball", tone: "bg-[#16294a] active:bg-[#1e3762] border-white/15" },
  { call: "called_strike", label: "Strike", sub: "Looking", tone: "bg-accent/90 active:bg-accent border-accent text-black" },
  { call: "swinging_strike", label: "Strike", sub: "Swinging", tone: "bg-accent/70 active:bg-accent/90 border-accent/60 text-black" },
  { call: "foul", label: "Foul", tone: "bg-[#16294a] active:bg-[#1e3762] border-white/15" },
  { call: "in_play", label: "In Play", tone: "bg-emerald-600 active:bg-emerald-500 border-emerald-400/60" },
  { call: "hit_by_pitch", label: "Hit By Pitch", tone: "bg-[#16294a] active:bg-[#1e3762] border-white/15" },
];

const RARE_PITCHES: Array<{ call: PitchCall; label: string }> = [];

const RARE_RESULTS: Array<{ result: PlayResult; label: string }> = [
  { result: "intentional_walk", label: "Intentional Walk" },
  { result: "dropped_third_strike", label: "Dropped 3rd Strike" },
];

/** Outcomes where a fielder was involved, so it's worth asking who. */
const FIELDED = new Set<PlayResult>(["field_out", "double_play", "error", "fielders_choice", "sacrifice"]);

/** Scorebook numbers. 1 is the pitcher, 9 is right field. */
const POSITION_KEYS: Array<{ code: string; label: string }> = [
  { code: "1", label: "P" },
  { code: "2", label: "C" },
  { code: "3", label: "1B" },
  { code: "4", label: "2B" },
  { code: "5", label: "3B" },
  { code: "6", label: "SS" },
  { code: "7", label: "LF" },
  { code: "8", label: "CF" },
  { code: "9", label: "RF" },
];

/** A short buzz confirms the tap so nobody has to look down to check. */
function buzz(ms = 12): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Not supported (iOS Safari) — the visual press state carries it.
  }
}

export function ScoringKeypad({
  state,
  pitcherId,
  record,
  onUndo,
  onMore,
  disabled,
  lastPlay,
}: {
  state: ScoringState;
  pitcherId: number | null;
  record: (event: GameEventInput) => void;
  onUndo: () => void;
  onMore: () => void;
  disabled: boolean;
  /** What Undo would take back, so it can be checked before tapping. */
  lastPlay?: string | null;
}) {
  const [pitchOpen, setPitchOpen] = useState(false);
  const [outcomeOpen, setOutcomeOpen] = useState(false);

  const pitch = (call: PitchCall) => {
    buzz();
    record({ type: "pitch", call, pitcherId });
    setPitchOpen(false);
    // A ball in play has to become something, so the second menu follows
    // straight on rather than leaving the at-bat half-recorded.
    if (call === "in_play") setOutcomeOpen(true);
  };

  const [fieldersFor, setFieldersFor] = useState<PlayResult | null>(null);

  const outcome = (result: PlayResult) => {
    buzz(18);
    setOutcomeOpen(false);
    // Fielded outcomes are worth asking about — it's what turns "is out"
    // into "6-3" and gives errors somewhere to land. Skippable, because
    // a scorekeeper watching the next pitch shouldn't be held up.
    if (FIELDED.has(result)) {
      setFieldersFor(result);
      return;
    }
    record({ type: "play", result, batterId: state.atBat });
  };

  const withFielders = (fielders: string[]) => {
    if (!fieldersFor) return;
    buzz(18);
    record({ type: "play", result: fieldersFor, batterId: state.atBat, ...(fielders.length > 0 ? { fielders } : {}) });
    setFieldersFor(null);
  };

  return (
    <>
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0a1424]/95 backdrop-blur"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto w-full max-w-3xl p-2 sm:p-3">
          {/* What Undo will take back. Worth a line of its own: the tap
              that needs undoing is usually the one you weren't watching. */}
          {lastPlay && (
            <p className="mb-1.5 truncate px-1 text-center text-[11px] text-white/45" data-testid="text-last-play">
              {lastPlay}
            </p>
          )}
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => {
                buzz(8);
                onUndo();
              }}
              className="flex h-[88px] w-[96px] flex-col items-center justify-center rounded-xl border border-red-400/40 bg-red-500/15 font-broadcast uppercase tracking-wider text-red-200 transition-transform active:scale-[0.97] active:bg-red-500/25"
              data-testid="key-undo"
            >
              <Undo2 className="h-6 w-6" />
              <span className="mt-1 text-xs font-bold">Undo</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                buzz();
                setPitchOpen(true);
              }}
              className="flex h-[88px] items-center justify-center rounded-xl border border-accent bg-accent font-broadcast text-3xl font-bold uppercase tracking-wider text-black transition-transform active:scale-[0.98] active:bg-amber-300 disabled:opacity-40"
              data-testid="key-pitch"
            >
              Pitch
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <SmallKey label="Record result" disabled={disabled} onClick={() => setOutcomeOpen(true)} testId="key-result" />
            <SmallKey label="More" disabled={disabled} onClick={onMore} testId="key-more" />
          </div>
        </div>
      </div>

      {/* First menu: what the pitch was. */}
      <Sheet open={pitchOpen} onOpenChange={setPitchOpen}>
        <SheetContent side="bottom" className="border-white/10 bg-[#0a1424] text-white">
          <SheetHeader>
            <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">
              The pitch was…
            </SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-2 pt-2">
            {PITCH_OPTIONS.map((p) => (
              <button
                key={`${p.call}-${p.sub ?? ""}`}
                type="button"
                onClick={() => pitch(p.call)}
                className={`flex h-20 flex-col items-center justify-center rounded-xl border font-broadcast uppercase tracking-wider text-white transition-transform active:scale-[0.97] ${p.tone ?? ""}`}
                data-testid={`pitch-${p.call}${p.sub ? `-${p.sub.toLowerCase()}` : ""}`}
              >
                <span className="text-xl font-bold leading-none">{p.label}</span>
                {p.sub && <span className="mt-1 text-[10px] tracking-[0.18em] opacity-70">{p.sub}</span>}
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      {/* Third menu: who fielded it. Optional — Skip records the play
          without it rather than blocking on detail nobody saw. */}
      {/* Dismissing this sheet must still record the play. The outcome
          was already chosen; who fielded it is optional detail, and
          throwing the whole at-bat away because the sheet was swiped
          shut is how a double play ends up adding no outs. */}
      <Sheet open={fieldersFor != null} onOpenChange={(o) => !o && fieldersFor && withFielders([])}>
        <SheetContent side="bottom" className="border-white/10 bg-[#0a1424] text-white">
          <SheetHeader>
            <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">
              Who fielded it?
            </SheetTitle>
          </SheetHeader>
          <FielderPicker onDone={withFielders} />
        </SheetContent>
      </Sheet>

      {/* Second menu: only when the ball was put in play. */}
      <Sheet open={outcomeOpen} onOpenChange={setOutcomeOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto border-white/10 bg-[#0a1424] text-white">
          <SheetHeader>
            <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">
              How did the at-bat end?
            </SheetTitle>
          </SheetHeader>
          <div className="space-y-4 pt-2">
            <OutcomeGroup title="Hit" items={HITS} onPick={outcome} />
            <OutcomeGroup title="Out" items={OUTS} onPick={outcome} />
            <OutcomeGroup title="Reached" items={REACHED} onPick={outcome} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** The rarer calls, one layer back so they don't crowd the hot path. */
export function MoreSheet({
  open,
  onClose,
  pitcherId,
  state,
  record,
  children,
  weAreHome,
  onToggleHomeAway,
}: {
  open: boolean;
  onClose: () => void;
  pitcherId: number | null;
  state: ScoringState;
  record: (event: GameEventInput) => void;
  children?: React.ReactNode;
  weAreHome?: boolean;
  onToggleHomeAway?: (side: "home" | "away") => void;
}) {
  const pick = (event: GameEventInput) => {
    buzz(18);
    record(event);
    onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto border-white/10 bg-[#0a1424] text-white">
        <SheetHeader>
          <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">More</SheetTitle>
        </SheetHeader>
        <div className="space-y-4 pt-2">
          <div>
            <GroupTitle>Pitch</GroupTitle>
            <div className="grid grid-cols-2 gap-2">
              {RARE_PITCHES.map((p) => (
                <SheetKey key={p.call} label={p.label} onClick={() => pick({ type: "pitch", call: p.call, pitcherId })} />
              ))}
              {RARE_RESULTS.map((r) => (
                <SheetKey key={r.result} label={r.label} onClick={() => pick({ type: "play", result: r.result, batterId: state.atBat })} />
              ))}
            </div>
          </div>
          {children}
          <div>
            <GroupTitle>Inning</GroupTitle>
            <SheetKey label="End half-inning" onClick={() => pick({ type: "inning_end" })} />
          </div>
          {onToggleHomeAway && (
            <div>
              <GroupTitle>We are the…</GroupTitle>
              <div className="grid grid-cols-2 gap-2">
                {(["home", "away"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => {
                      buzz(8);
                      onToggleHomeAway(side);
                      onClose();
                    }}
                    className={`h-14 rounded-lg border px-2 text-sm font-medium capitalize transition-transform active:scale-[0.97] ${
                      (weAreHome ? "home" : "away") === side
                        ? "border-accent bg-accent/20 text-accent"
                        : "border-white/10 bg-[#16294a] text-white"
                    }`}
                    data-testid={`button-side-${side}`}
                  >
                    {side} team
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-white/35">
                Decides who bats in which half. Set from your calendar when the feed says.
              </p>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Tap fielders in the order they touched the ball: 6 then 3 for a
 * grounder to short. Shown as position names, stored as the numbers a
 * scorebook uses.
 */
function FielderPicker({ onDone }: { onDone: (fielders: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div className="pt-2">
      <p className="mb-2 text-[11px] text-white/40">
        {picked.length > 0 ? `Play: ${picked.join("-")}` : "Tap in the order they touched it."}
      </p>
      <div className="grid grid-cols-3 gap-2">
        {POSITION_KEYS.map((p) => (
          <button
            key={p.code}
            type="button"
            onClick={() => {
              buzz(8);
              setPicked((cur) => [...cur, p.code]);
            }}
            className="h-14 rounded-lg border border-white/10 bg-[#16294a] font-broadcast text-sm uppercase tracking-wider transition-transform active:scale-[0.97] active:bg-[#1e3762]"
            data-testid={`fielder-${p.code}`}
          >
            <span className="font-['Roboto_Mono'] text-accent">{p.code}</span> {p.label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onDone([])}
          className="h-12 rounded-lg border border-white/10 text-sm text-white/60 active:bg-white/10"
          data-testid="fielder-skip"
        >
          Skip
        </button>
        <button
          type="button"
          onClick={() => onDone(picked)}
          className="h-12 rounded-lg border border-accent bg-accent font-broadcast text-sm uppercase tracking-wider text-black active:scale-[0.98]"
          data-testid="fielder-done"
        >
          Done
        </button>
      </div>
    </div>
  );
}

function OutcomeGroup({
  title,
  items,
  onPick,
}: {
  title: string;
  items: Array<{ result: PlayResult; label: string }>;
  onPick: (result: PlayResult) => void;
}) {
  return (
    <div>
      <GroupTitle>{title}</GroupTitle>
      <div className="grid grid-cols-2 gap-2">
        {items.map((i) => (
          <SheetKey key={i.result} label={i.label} onClick={() => onPick(i.result)} testId={`outcome-${i.result}`} />
        ))}
      </div>
    </div>
  );
}

function GroupTitle({ children }: { children: React.ReactNode }) {
  return <div className="mb-1.5 font-broadcast text-[10px] uppercase tracking-[0.2em] text-white/40">{children}</div>;
}

function SmallKey({
  label,
  tone = "bg-[#16294a] active:bg-[#1e3762] border-white/15 text-white",
  disabled,
  onClick,
  testId,
}: {
  label: string;
  tone?: string;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`h-14 rounded-lg border px-1 font-broadcast text-[11px] uppercase tracking-wider transition-transform active:scale-[0.97] disabled:opacity-40 ${tone}`}
      data-testid={testId}
    >
      {label}
    </button>
  );
}

function SheetKey({ label, onClick, testId }: { label: string; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-14 rounded-lg border border-white/10 bg-[#16294a] px-2 text-sm font-medium text-white transition-transform active:scale-[0.97] active:bg-[#1e3762]"
      data-testid={testId}
    >
      {label}
    </button>
  );
}
