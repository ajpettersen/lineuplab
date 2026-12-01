import type { GameEventInput, PlayLine, PlayResult } from "@workspace/scoring";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * Fixing a play after the fact — the thing that decides whether a
 * scorekeeper trusts the app. One wrong tap in the third inning
 * shouldn't mean living with a wrong scoreboard all game.
 *
 * A correction is a new event carrying `replaceSeq`, so the original
 * stays in the log and the fix is applied where the play happened rather
 * than where it was noticed. Deleting works the same way, via undo.
 */
const CORRECTIONS: Array<{ result: PlayResult; label: string }> = [
  { result: "single", label: "Single" },
  { result: "double", label: "Double" },
  { result: "triple", label: "Triple" },
  { result: "home_run", label: "Home Run" },
  { result: "field_out", label: "Out" },
  { result: "strikeout", label: "Strikeout" },
  { result: "walk", label: "Walk" },
  { result: "error", label: "On Error" },
  { result: "fielders_choice", label: "Fielder's Choice" },
  { result: "sacrifice", label: "Sacrifice" },
  { result: "double_play", label: "Double Play" },
  { result: "hit_by_pitch", label: "Hit By Pitch" },
];

export function PlayEditor({
  play,
  onClose,
  record,
}: {
  play: PlayLine | null;
  onClose: () => void;
  record: (event: GameEventInput) => void;
}) {
  if (!play) return null;

  const correct = (result: PlayResult) => {
    record({ type: "play", result, batterId: null, replaceSeq: play.seq });
    onClose();
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto border-white/10 bg-[#0a1424] text-white">
        <SheetHeader>
          <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">
            Fix this play
          </SheetTitle>
        </SheetHeader>
        <p className="pt-1 text-sm text-white/60">
          <span className="font-['Roboto_Mono'] text-xs text-white/40">
            {play.half === "top" ? "Top" : "Bot"} {play.inning}
          </span>{" "}
          — {play.text}
        </p>
        <div className="pt-3">
          <div className="mb-1.5 font-broadcast text-[10px] uppercase tracking-[0.2em] text-white/40">
            It should have been
          </div>
          <div className="grid grid-cols-2 gap-2">
            {CORRECTIONS.map((c) => (
              <button
                key={c.result}
                type="button"
                onClick={() => correct(c.result)}
                className="h-14 rounded-lg border border-white/10 bg-[#16294a] px-2 text-sm font-medium transition-transform active:scale-[0.97] active:bg-[#1e3762]"
                data-testid={`correct-${c.result}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            record({ type: "undo", targetSeq: play.seq });
            onClose();
          }}
          className="mt-4 h-14 w-full rounded-lg border border-red-400/40 bg-red-500/15 font-broadcast text-sm uppercase tracking-wider text-red-200 transition-transform active:scale-[0.98]"
          data-testid="button-delete-play"
        >
          Delete this play
        </button>
        <p className="mt-2 text-[11px] text-white/35">
          Later innings are recalculated from the fix — the original stays in the log.
        </p>
      </SheetContent>
    </Sheet>
  );
}
