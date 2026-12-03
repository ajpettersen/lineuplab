import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Hand, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { timeoutsLeft, timeoutsOf, type LiveState, type TimeoutRule } from "@/lib/basketball-live";
import { BASKETBALL_SETUP_KEY, fetchBasketballSetup, normalizeSetup, saveTimeoutRule, timeoutRuleFor } from "@/lib/basketball-setup";

type Team = "us" | "them";
const ruleText = (r: TimeoutRule) => `${r.count} per ${r.per}`;
const same = (a: TimeoutRule | null, b: TimeoutRule | null) => a?.count === b?.count && a?.per === b?.per;

/**
 * The timeout rule while a game is being added or edited: starts from this
 * game's rule (or the team's usual one) and saves only if it was changed.
 */
export function useTimeoutRule(gameId: number | null, enabled: boolean) {
  const qc = useQueryClient();
  const { data: setup, isLoading } = useQuery({ queryKey: BASKETBALL_SETUP_KEY, queryFn: fetchBasketballSetup, select: normalizeSetup, enabled });
  const saved = timeoutRuleFor(setup?.rules, gameId);
  const usual = setup?.rules.timeouts ?? null;
  const [draft, setDraft] = useState<TimeoutRule | null | undefined>(undefined);
  const [everyGame, setEveryGame] = useState<boolean | undefined>(undefined);
  const rule = draft === undefined ? saved : draft;
  // The first time, the rule is most likely the league's: use it for every game.
  const makeUsual = everyGame ?? !usual;
  const changed = !same(rule, saved) || (everyGame === true && !same(rule, usual));
  return {
    rule,
    setRule: setDraft,
    usual,
    makeUsual,
    setMakeUsual: setEveryGame,
    changed,
    ready: !enabled || !isLoading,
    save: async (id: number) => {
      if (!enabled || !changed) return;
      await saveTimeoutRule(id, rule, makeUsual);
      await qc.invalidateQueries({ queryKey: BASKETBALL_SETUP_KEY });
    },
  };
}

const chip = (on: boolean) =>
  `h-11 min-w-0 flex-1 rounded-md border text-sm font-semibold transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary/40"}`;

/** Timeouts per team: how many, per half or per game, for this game or every game. */
export function TimeoutRuleField({ form }: { form: ReturnType<typeof useTimeoutRule> }) {
  const { rule, setRule, usual, makeUsual, setMakeUsual } = form;
  const per = rule?.per ?? "half";
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="timeout-rule">
      <Label>Timeouts for each team</Label>
      <div className="flex gap-1.5" role="group" aria-label="How many timeouts">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <button key={n} type="button" aria-pressed={rule?.count === n} className={chip(rule?.count === n)} onClick={() => setRule(rule?.count === n ? null : { count: n, per })}>
            {n}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5" role="group" aria-label="Per half or per game">
        {(["half", "game"] as const).map((p) => (
          <button key={p} type="button" disabled={!rule} aria-pressed={!!rule && per === p} className={`${chip(!!rule && per === p)} disabled:opacity-50`} onClick={() => rule && setRule({ ...rule, per: p })}>
            Per {p}
          </button>
        ))}
      </div>
      {rule ? (
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <Checkbox checked={makeUsual} onCheckedChange={(v) => setMakeUsual(v === true)} />
          Use this for all our games
        </label>
      ) : (
        <p className="text-xs text-muted-foreground">
          {usual ? `Not set for this game: it uses your usual ${ruleText(usual)}.` : "Not set. The court display counts timeouts used, but can't say how many are left."}
        </p>
      )}
    </div>
  );
}

/** Under each team on the scoreboard: one piece per timeout, lit while it's left. */
export function TimeoutBar({ state, team, rule, label, onClick }: { state: LiveState; team: Team; rule: TimeoutRule | null; label: string; onClick: () => void }) {
  const used = timeoutsOf(state, team, rule?.per ?? "game");
  const left = rule ? timeoutsLeft(state, team, rule) : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={rule ? `${label}: ${left} of ${rule.count} timeouts left this ${rule.per}` : `${label}: ${used} timeouts used. Set how many each team gets`}
      className="flex min-h-7 w-full flex-col items-stretch justify-center gap-1 rounded px-1 hover:bg-white/10 pad:w-[13.5rem]"
    >
      {rule && (
        <span className="flex gap-1">
          {Array.from({ length: rule.count }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < left ? "bg-[var(--board-highlight,#fcd34d)]" : "bg-white/20"}`} />
          ))}
        </span>
      )}
      <span className={`whitespace-nowrap text-center text-xs font-semibold leading-none ${rule && left === 0 ? "text-red-300" : "text-white/80"}`}>
        {rule ? (
          <>
            {left === 0 ? "No" : left} <span className="pad:hidden">TO</span>
            <span className="hidden pad:inline">timeout{left === 1 ? "" : "s"}</span> left
          </>
        ) : (
          <>
            <span className="pad:hidden">TO</span>
            <span className="hidden pad:inline">Timeouts</span> used: {used}
          </>
        )}
      </span>
    </button>
  );
}

const leftText = (state: LiveState, team: Team, rule: TimeoutRule | null) => {
  if (!rule) return `${timeoutsOf(state, team, "game")} used so far`;
  const left = timeoutsLeft(state, team, rule);
  return left === 0 ? `None left this ${rule.per}` : `${left} left this ${rule.per}`;
};

/** After tapping Timeout (the clock is already stopped): who called it? */
export function WhoCalledDialog({
  state,
  rule,
  names,
  clock,
  onPick,
  onNone,
}: {
  state: LiveState;
  rule: TimeoutRule | null;
  names: Record<Team, string>;
  clock: string;
  onPick: (team: Team) => void;
  /** Not a timeout: the clock just stays stopped. */
  onNone: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onNone()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-2xl">Who called timeout?</DialogTitle>
          <DialogDescription>The clock is stopped at {clock}.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {(["us", "them"] as const).map((team) => {
            const none = !!rule && timeoutsLeft(state, team, rule) === 0;
            return (
              <button
                key={team}
                type="button"
                onClick={() => onPick(team)}
                className={`flex min-h-32 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border-2 px-2 py-4 ${
                  team === "us" ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90" : "border-foreground/30 hover:bg-muted"
                }`}
              >
                <span className="line-clamp-2 max-w-full break-words text-center font-display text-2xl font-bold uppercase leading-tight">{names[team]}</span>
                <span className={`text-sm font-semibold ${none ? "rounded bg-red-600 px-2 py-0.5 text-white" : "opacity-80"}`}>{leftText(state, team, rule)}</span>
              </button>
            );
          })}
        </div>
        <Button variant="outline" className="h-12 w-full text-base" onClick={onNone}>Not a timeout, just stop the clock</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Fix the count for either team, and set how many each gets. */
export function TimeoutsDialog({
  gameId,
  state,
  names,
  canWrite,
  onAdd,
  onTakeBack,
  onError,
  onClose,
}: {
  gameId: number;
  state: LiveState;
  names: Record<Team, string>;
  canWrite: boolean;
  onAdd: (team: Team) => void;
  onTakeBack: (team: Team, per: TimeoutRule["per"]) => void;
  onError: (err: unknown) => void;
  onClose: () => void;
}) {
  const form = useTimeoutRule(gameId, true);
  const [saving, setSaving] = useState(false);
  const per = form.rule?.per ?? "game";
  const started = state.phase !== "pregame";
  const done = async () => {
    setSaving(true);
    try {
      await form.save(gameId);
      onClose();
    } catch (err) {
      onError(err);
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Hand className="h-5 w-5" /> Timeouts</DialogTitle>
          <DialogDescription>{started ? "Fix the count, or change how many each team gets." : "Set how many timeouts each team gets."}</DialogDescription>
        </DialogHeader>
        {started && (
          <ul className="flex min-w-0 flex-col gap-2">
            {(["us", "them"] as const).map((team) => {
              const used = timeoutsOf(state, team, per);
              return (
                <li key={team} className="flex items-center gap-2 rounded-md border px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{names[team]}</span>
                    <span className="block text-sm text-muted-foreground">{leftText(state, team, form.rule)}</span>
                  </span>
                  <Button variant="outline" size="icon" className="h-11 w-11" disabled={!canWrite || used === 0} aria-label={`Take back a timeout from ${names[team]}`} onClick={() => onTakeBack(team, per)}><Minus className="h-4 w-4" /></Button>
                  <span className="w-14 text-center text-sm font-semibold tabular-nums">{used} used</span>
                  <Button variant="outline" size="icon" className="h-11 w-11" disabled={!canWrite} aria-label={`Count a timeout for ${names[team]}`} onClick={() => onAdd(team)}><Plus className="h-4 w-4" /></Button>
                </li>
              );
            })}
          </ul>
        )}
        {canWrite && <TimeoutRuleField form={form} />}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>{form.changed ? "Cancel" : "Close"}</Button>
          {form.changed && <Button disabled={saving} onClick={() => void done()}>{saving ? "Saving..." : "Save"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
