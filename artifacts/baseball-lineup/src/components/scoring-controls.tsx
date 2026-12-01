import { useState } from "react";
import type { GameEventInput, RunnerAction, ScoringState } from "@workspace/scoring";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The parts of scoring that aren't the batter: runners moving on their
 * own, substitutions and pitching changes. Split out of the scorekeeper
 * page so the pitch buttons stay the thing your thumb finds without
 * looking.
 */
type Player = { id: number; name: string; number?: number | null };

const RUNNER_ACTIONS: Array<{ action: RunnerAction; label: string; toHome?: boolean }> = [
  { action: "steal", label: "Stole a base" },
  { action: "caught_stealing", label: "Caught stealing" },
  { action: "wild_pitch", label: "Wild pitch" },
  { action: "passed_ball", label: "Passed ball" },
  { action: "pickoff", label: "Picked off" },
  { action: "balk", label: "Balk" },
];

const BASE_LABELS = ["1st", "2nd", "3rd"];

/** Outline buttons need re-tinting to sit on the scorekeeper's dark shell. */
const DARK_BUTTON =
  "h-14 border-white/10 bg-[#16294a] text-white hover:bg-[#1e3762] hover:text-white active:scale-[0.97] font-broadcast uppercase tracking-wider text-[11px] whitespace-normal leading-tight";

export function ScoringControls({
  state,
  players,
  nameOf,
  record,
  disabled,
  onDone,
}: {
  state: ScoringState;
  players: Player[];
  nameOf: (playerId: number) => string;
  record: (event: GameEventInput) => void;
  disabled: boolean;
  /** Close the sheet this sits in once something is recorded. */
  onDone?: () => void;
}) {
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [pitcherOpen, setPitcherOpen] = useState(false);
  const [fromBase, setFromBase] = useState<1 | 2 | 3>(1);

  const occupied = state.runners
    .map((runner, i) => ({ base: (i + 1) as 1 | 2 | 3, runner }))
    .filter((r) => r.runner !== undefined);

  // Anyone not in the batting order is available to come in.
  const onBench = players.filter((p) => !state.order.includes(p.id) && !state.substituted.includes(p.id));

  const doRunner = (action: RunnerAction) => {
    const out = action === "caught_stealing" || action === "pickoff";
    // Advancing one base covers nearly every case; scoring from third is
    // the other, and that's just "to home".
    const to = (out ? fromBase + 1 : fromBase + 1) as 1 | 2 | 3 | 4;
    record({ type: "runner", action, from: fromBase, to: Math.min(to, 4) as 1 | 2 | 3 | 4 });
    setRunnerOpen(false);
    onDone?.();
  };

  return (
    <>
      <div>
      <div className="mb-1.5 font-broadcast text-[10px] uppercase tracking-[0.2em] text-white/40">Runners and lineup</div>
      <div className="grid grid-cols-3 gap-2">
        <Button variant="outline" size="sm" className={DARK_BUTTON} disabled={disabled || occupied.length === 0} onClick={() => setRunnerOpen(true)} data-testid="button-runner-move">
          Runner moved
        </Button>
        <Button variant="outline" size="sm" className={DARK_BUTTON} disabled={disabled} onClick={() => setSubOpen(true)} data-testid="button-substitution">
          Substitution
        </Button>
        <Button variant="outline" size="sm" className={DARK_BUTTON} disabled={disabled} onClick={() => setPitcherOpen(true)} data-testid="button-pitching-change">
          Pitching change
        </Button>
      </div>
      </div>

      <Dialog open={runnerOpen} onOpenChange={(o) => !o && setRunnerOpen(false)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Runner moved</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Which runner</div>
              <div className="grid grid-cols-3 gap-2">
                {occupied.map(({ base, runner }) => (
                  <button
                    key={base}
                    type="button"
                    onClick={() => setFromBase(base)}
                    className={`rounded-md border px-2 py-2 text-sm ${fromBase === base ? "border-primary bg-primary/5 font-medium" : "border-border"}`}
                  >
                    <div className="text-xs text-muted-foreground">{BASE_LABELS[base - 1]}</div>
                    <div className="truncate">{typeof runner === "number" ? nameOf(runner) : "Runner"}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {RUNNER_ACTIONS.map((a) => (
                <Button key={a.action} variant="outline" onClick={() => doRunner(a.action)} data-testid={`button-runner-${a.action}`}>
                  {a.label}
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <PlayerPickDialog
        open={subOpen}
        title="Who's coming in?"
        players={onBench}
        emptyText="Everyone on the roster is already in the game."
        onClose={() => setSubOpen(false)}
        onPick={(playerIn) => {
          // Replaces whoever is due up; the coach can fix the slot after.
          const playerOut = state.atBat;
          record({
            type: "sub",
            playerIn,
            playerOut,
            position: playerOut != null ? state.positions[playerOut] ?? null : null,
            batting: playerOut != null ? state.order.indexOf(playerOut) + 1 || null : null,
          });
          setSubOpen(false);
          onDone?.();
        }}
      />

      <PlayerPickDialog
        open={pitcherOpen}
        title="Who's pitching?"
        players={players.filter((p) => !state.substituted.includes(p.id))}
        emptyText="No players available."
        onClose={() => setPitcherOpen(false)}
        onPick={(playerId) => {
          record({ type: "pitcher_change", playerId });
          setPitcherOpen(false);
          onDone?.();
        }}
      />
    </>
  );
}

function PlayerPickDialog({
  open,
  title,
  players,
  emptyText,
  onClose,
  onPick,
}: {
  open: boolean;
  title: string;
  players: Player[];
  emptyText: string;
  onClose: () => void;
  onPick: (playerId: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {players.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {players.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p.id)}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                  data-testid={`button-pick-player-${p.id}`}
                >
                  {p.number != null && <span className="font-numeric text-xs text-muted-foreground">#{p.number}</span>}
                  <span className="truncate">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
