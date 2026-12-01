import { useState } from "react";
import type { GameEventInput, PitchCall, PlayResult, ScoringState } from "@workspace/scoring";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * The scorekeeper's thumb zone.
 *
 * Shaped around how the job is actually done: one hand, phone low, eyes
 * on the field, roughly seven taps in ten being ball or strike. So those
 * two own the bottom of the screen at full width, where a thumb lands
 * without aiming, and everything rarer is one layer back.
 *
 * Three rules this layout is built on:
 *   - the hot path never scrolls and never confirms;
 *   - a wall of fifteen equal buttons is slower than four big ones plus a
 *     sheet, because reading is slower than reaching;
 *   - every tap buzzes, so the scorekeeper knows it registered without
 *     looking down.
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

const RARE_PITCHES: Array<{ call: PitchCall; label: string }> = [
  { call: "hit_by_pitch", label: "Hit By Pitch" },
];

const RARE_RESULTS: Array<{ result: PlayResult; label: string }> = [
  { result: "intentional_walk", label: "Intentional Walk" },
  { result: "dropped_third_strike", label: "Dropped 3rd Strike" },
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
}: {
  state: ScoringState;
  pitcherId: number | null;
  record: (event: GameEventInput) => void;
  onUndo: () => void;
  onMore: () => void;
  disabled: boolean;
}) {
  const [outcomeOpen, setOutcomeOpen] = useState(false);

  const pitch = (call: PitchCall) => {
    buzz();
    record({ type: "pitch", call, pitcherId });
    // A ball in play has to resolve into something, so ask straight away
    // rather than leaving the at-bat half-finished.
    if (call === "in_play") setOutcomeOpen(true);
  };

  const outcome = (result: PlayResult) => {
    buzz(18);
    record({ type: "play", result, batterId: state.atBat });
    setOutcomeOpen(false);
  };

  return (
    <>
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0a1424]/95 backdrop-blur"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto w-full max-w-3xl p-2 sm:p-3">
          {/* Ball and strike: the two taps that dominate a game, at full
              width and 88px tall — comfortably past the 44px minimum and
              hittable without looking. */}
          <div className="grid grid-cols-2 gap-2">
            <KeypadButton
              label="Ball"
              hint={`${state.balls}`}
              tone="bg-[#16294a] active:bg-[#1e3762] border-white/15 text-white"
              disabled={disabled}
              onClick={() => pitch("ball")}
              testId="key-ball"
            />
            <KeypadButton
              label="Strike"
              hint={`${state.strikes}`}
              tone="bg-accent active:bg-amber-300 border-accent text-black"
              disabled={disabled}
              onClick={() => pitch("called_strike")}
              testId="key-strike"
            />
          </div>
          <div className="mt-2 grid grid-cols-4 gap-2">
            <SmallKey label="Swinging" disabled={disabled} onClick={() => pitch("swinging_strike")} testId="key-swinging" />
            <SmallKey label="Foul" disabled={disabled} onClick={() => pitch("foul")} testId="key-foul" />
            <SmallKey
              label="In Play"
              tone="bg-emerald-600 active:bg-emerald-500 border-emerald-400/60 text-white"
              disabled={disabled}
              onClick={() => pitch("in_play")}
              testId="key-in-play"
            />
            <SmallKey label="More" disabled={disabled} onClick={onMore} testId="key-more" />
          </div>
          <div className="mt-2 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => {
                buzz(8);
                onUndo();
              }}
              className="font-broadcast text-[11px] uppercase tracking-wider text-white/50 underline-offset-4 hover:text-white hover:underline"
              data-testid="key-undo"
            >
              Undo last
            </button>
            <button
              type="button"
              onClick={() => setOutcomeOpen(true)}
              disabled={disabled}
              className="font-broadcast text-[11px] uppercase tracking-wider text-accent underline-offset-4 hover:underline disabled:opacity-40"
              data-testid="key-result"
            >
              Record result
            </button>
          </div>
        </div>
      </div>

      <Sheet open={outcomeOpen} onOpenChange={setOutcomeOpen}>
        <SheetContent side="bottom" className="border-white/10 bg-[#0a1424] text-white">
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
}: {
  open: boolean;
  onClose: () => void;
  pitcherId: number | null;
  state: ScoringState;
  record: (event: GameEventInput) => void;
  children?: React.ReactNode;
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
        </div>
      </SheetContent>
    </Sheet>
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

function KeypadButton({
  label,
  hint,
  tone,
  disabled,
  onClick,
  testId,
}: {
  label: string;
  hint: string;
  tone: string;
  disabled: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex h-[88px] flex-col items-center justify-center rounded-xl border font-broadcast uppercase tracking-wider transition-transform active:scale-[0.97] disabled:opacity-40 ${tone}`}
      data-testid={testId}
    >
      <span className="text-2xl font-bold leading-none">{label}</span>
      <span className="mt-1 font-['Roboto_Mono'] text-xs opacity-60">{hint}</span>
    </button>
  );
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
