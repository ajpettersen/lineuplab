import type { GameEventInput, RunnerAction, ScoringState } from "@workspace/scoring";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * Everything about one runner that isn't "move up a base" — opened by
 * holding them on the diamond. A tap handles the common case instantly;
 * this is where scoring from second, being thrown out, and the reason
 * for the move live.
 */
const WHY: Array<{ action: RunnerAction; label: string }> = [
  { action: "steal", label: "Stole it" },
  { action: "wild_pitch", label: "Wild pitch" },
  { action: "passed_ball", label: "Passed ball" },
  { action: "balk", label: "Balk" },
];

const OUT: Array<{ action: RunnerAction; label: string }> = [
  { action: "caught_stealing", label: "Caught stealing" },
  { action: "pickoff", label: "Picked off" },
];

const BASE_NAMES = ["first", "second", "third", "home"];

export function RunnerSheet({
  base,
  state,
  nameOf,
  record,
  onClose,
}: {
  base: 1 | 2 | 3 | null;
  state: ScoringState;
  nameOf: (playerId: number) => string;
  record: (event: GameEventInput) => void;
  onClose: () => void;
}) {
  if (base == null) return null;
  const runner = state.runners[base - 1];
  const who = typeof runner === "number" ? nameOf(runner) : "The runner";

  const move = (to: 1 | 2 | 3 | 4, action: RunnerAction = "advance") => {
    record({ type: "runner", action, from: base, to });
    onClose();
  };

  // Where this runner could get to, named rather than numbered.
  const destinations = ([base + 1, base + 2, 4] as number[])
    .filter((b, i, all) => b <= 4 && all.indexOf(b) === i)
    .map((b) => b as 1 | 2 | 3 | 4);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto border-white/10 bg-[#0a1424] text-white">
        <SheetHeader>
          <SheetTitle className="font-broadcast text-sm uppercase tracking-[0.18em] text-accent">
            {who} on {BASE_NAMES[base - 1]}
          </SheetTitle>
        </SheetHeader>
        <div className="space-y-4 pt-2">
          <div>
            <Title>Moves to</Title>
            <div className="grid grid-cols-3 gap-2">
              {destinations.map((to) => (
                <Key key={to} label={to === 4 ? "Scores" : BASE_NAMES[to - 1]!} onClick={() => move(to)} testId={`runner-to-${to}`} />
              ))}
            </div>
          </div>
          <div>
            <Title>Because</Title>
            <div className="grid grid-cols-2 gap-2">
              {WHY.map((w) => (
                <Key
                  key={w.action}
                  label={w.label}
                  onClick={() => move((base + 1) as 1 | 2 | 3 | 4, w.action)}
                  testId={`runner-why-${w.action}`}
                />
              ))}
            </div>
          </div>
          <div>
            <Title>Out</Title>
            <div className="grid grid-cols-2 gap-2">
              {OUT.map((o) => (
                <Key
                  key={o.action}
                  label={o.label}
                  tone="border-red-400/40 bg-red-500/15 text-red-200"
                  onClick={() => move((base + 1) as 1 | 2 | 3 | 4, o.action)}
                  testId={`runner-out-${o.action}`}
                />
              ))}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return <div className="mb-1.5 font-broadcast text-[10px] uppercase tracking-[0.2em] text-white/40">{children}</div>;
}

function Key({
  label,
  tone = "border-white/10 bg-[#16294a] text-white",
  onClick,
  testId,
}: {
  label: string;
  tone?: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-14 rounded-lg border px-2 text-sm font-medium capitalize transition-transform active:scale-[0.97] ${tone}`}
      data-testid={testId}
    >
      {label}
    </button>
  );
}
