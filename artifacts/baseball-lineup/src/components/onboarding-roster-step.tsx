import { useRef, useState, type FormEvent } from "react";
import { Check, CornerDownLeft, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { rosterLines } from "@/lib/player-name";

/** A player on the roster, as the setup step lists them. */
export interface RosterStepPlayer {
  id: number;
  firstName: string;
  lastName: string;
  number: number | null;
}

/** The one player being typed, not added yet. */
export interface RosterEntry {
  first: string;
  last: string;
  number: string;
}

export const EMPTY_ROSTER_ENTRY: RosterEntry = { first: "", last: "", number: "" };

/**
 * Setup → Roster. One player at a time: type a first name, press Enter, and
 * that player is saved and joins the list with a running count. A whole list
 * can be pasted instead. Nothing here saves on its own: the page that owns the
 * step does the saving, so Continue and the Skips can't drop what's typed.
 */
export function OnboardingRosterStep({
  sport,
  teamName,
  players,
  removableIds,
  entry,
  setEntry,
  busy,
  adding,
  addError,
  listError,
  listNote,
  onAdd,
  onRemove,
  removingId,
  text,
  setText,
  importing,
  onImport,
  onSkip,
}: {
  sport: "baseball" | "basketball";
  teamName: string;
  /** Everyone on the roster now, oldest first. */
  players: RosterStepPlayer[];
  /** Players added during this setup: only these can be removed here. */
  removableIds: ReadonlySet<number>;
  entry: RosterEntry;
  setEntry: (e: RosterEntry) => void;
  /** A save, a remove or leaving the step is under way: nothing else can start. */
  busy: boolean;
  adding: boolean;
  /** Why the last Add didn't save, if it didn't. What was typed is still in the boxes. */
  addError: string | null;
  /** Why the last paste or remove didn't work, in full sentences. */
  listError: string | null;
  /** What the last paste did, when it needs saying (someone was already on the roster). */
  listNote: string | null;
  /** Saves `entry` as a player. Resolves true if it saved. */
  onAdd: () => Promise<boolean>;
  onRemove: (p: RosterStepPlayer) => void;
  removingId: number | null;
  /** The paste box. */
  text: string;
  setText: (s: string) => void;
  importing: boolean;
  onImport: () => void;
  onSkip: () => void;
}) {
  const [pasting, setPasting] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const count = players.length;
  const newestId = players.reduce((max, p) => (removableIds.has(p.id) && p.id > max ? p.id : max), 0);
  const pasted = rosterLines(text).length;
  const canAdd = entry.first.trim().length > 0 && !adding && !busy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAdd) {
      firstRef.current?.focus();
      return;
    }
    if (await onAdd()) firstRef.current?.focus();
  };

  return (
    <div data-testid="step-onboarding-roster">
      <div className="-mx-6 -mt-6 mb-5 flex items-center gap-4 rounded-t-2xl border-b-[3px] border-accent bg-primary px-6 py-5 text-primary-foreground sm:-mx-10 sm:-mt-10 sm:mb-6 sm:px-10">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl font-bold uppercase leading-tight tracking-wide sm:text-3xl">Build your roster</h2>
          <p className="mt-1 text-sm text-primary-foreground/85">
            {pasting ? "Type or paste one player per line. A first name is all you need." : "Type a name and press Enter. A first name is all you need."}
          </p>
        </div>
        <div
          className="shrink-0 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-center sm:px-4"
          aria-live="polite"
          aria-label={`${count} player${count === 1 ? "" : "s"} on your roster`}
          data-testid="text-onboarding-roster-count"
        >
          <div className="font-display text-3xl font-bold leading-none text-accent tabular-nums">{count}</div>
          <div className="mt-0.5 text-[10.5px] font-semibold uppercase tracking-widest">{count === 1 ? "player" : "players"}</div>
        </div>
      </div>

      <div className="space-y-4">
        {count > 0 && (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3" data-testid="banner-onboarding-roster-saved">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white">
              <Check className="h-5 w-5" strokeWidth={3} />
            </span>
            <div className="min-w-0">
              <div className="font-display text-lg font-bold uppercase leading-tight tracking-wide text-emerald-900">
                {count} player{count === 1 ? "" : "s"} saved
              </div>
              <div className="text-sm text-emerald-900/80">
                {count === 1 ? "They're" : "They're all"} on {teamName.trim() ? `the ${teamName.trim()}` : "your"} roster now. Add more, or continue.
              </div>
            </div>
          </div>
        )}

        {pasting ? (
          <div className="rounded-xl border bg-muted/40 p-3 sm:p-4">
            <Label htmlFor="onboarding-roster-paste" className="text-sm font-semibold">
              Players, one per line
            </Label>
            <Textarea
              id="onboarding-roster-paste"
              rows={7}
              className="mt-1.5 bg-background text-base"
              placeholder={`Sam\nJordan Lee\n12 Alex\n…`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              data-testid="input-onboarding-roster"
              autoFocus
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
                onClick={() => setPasting(false)}
                data-testid="button-onboarding-roster-one"
              >
                Add one at a time instead
              </button>
              <Button type="button" className="h-11" onClick={onImport} disabled={importing || busy || pasted === 0} data-testid="button-onboarding-import-roster">
                {importing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                {pasted > 0 ? `Add ${pasted} player${pasted === 1 ? "" : "s"}` : "Add players"}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="rounded-xl border bg-muted/40 p-3 sm:p-4" noValidate>
            <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1.2fr_1.2fr_5rem_auto]">
              <div>
                <Label htmlFor="onboarding-roster-first" className="text-sm font-semibold">
                  First name <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <Input
                  id="onboarding-roster-first"
                  ref={firstRef}
                  className="mt-1.5 h-11 bg-background text-base"
                  placeholder="e.g. Avery"
                  autoComplete="off"
                  autoCapitalize="words"
                  required
                  maxLength={60}
                  value={entry.first}
                  onChange={(e) => setEntry({ ...entry, first: e.target.value })}
                  data-testid="input-onboarding-roster-first"
                  autoFocus
                />
              </div>
              <div>
                <Label htmlFor="onboarding-roster-last" className="text-sm font-semibold">
                  Last name <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="onboarding-roster-last"
                  className="mt-1.5 h-11 bg-background text-base"
                  placeholder="Optional"
                  autoComplete="off"
                  autoCapitalize="words"
                  maxLength={60}
                  value={entry.last}
                  onChange={(e) => setEntry({ ...entry, last: e.target.value })}
                  data-testid="input-onboarding-roster-last"
                />
              </div>
              <div>
                <Label htmlFor="onboarding-roster-number" className="text-sm font-semibold">
                  # <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="onboarding-roster-number"
                  className="mt-1.5 h-11 bg-background text-base"
                  placeholder="12"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={3}
                  value={entry.number}
                  onChange={(e) => setEntry({ ...entry, number: e.target.value.replace(/\D/g, "").slice(0, 3) })}
                  data-testid="input-onboarding-roster-number"
                />
              </div>
              <Button type="submit" className="h-11 gap-2" disabled={!canAdd} data-testid="button-onboarding-roster-add">
                {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Add player
                <span className="hidden items-center gap-1 rounded border border-white/40 px-1.5 py-0.5 text-[11px] font-medium sm:inline-flex" aria-hidden="true">
                  Enter <CornerDownLeft className="h-3 w-3" />
                </span>
              </Button>
            </div>
            {addError && (
              <p className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive [overflow-wrap:anywhere]" role="alert" data-testid="text-onboarding-roster-error">
                {entry.first.trim() || "That player"} isn't saved yet. {addError} What you typed is still here.
              </p>
            )}
          </form>
        )}

        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <p className="min-w-0 flex-1 basis-64">
            Each player is saved the moment you add them.{" "}
            {sport === "baseball" ? "Positions and pitchers come later, on the Roster page." : "Guards, forwards and bigs come later, on the Bench Sheet."}
          </p>
          {!pasting && (
            <button
              type="button"
              className="inline-flex min-h-11 shrink-0 items-center font-semibold text-primary underline underline-offset-4"
              onClick={() => setPasting(true)}
              data-testid="button-onboarding-roster-paste"
            >
              Paste a whole list instead
            </button>
          )}
        </div>

        {listNote && !listError && (
          <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm font-medium" role="status" data-testid="text-onboarding-roster-list-note">
            {listNote}
          </p>
        )}
        {listError && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive [overflow-wrap:anywhere]" role="alert" data-testid="text-onboarding-roster-list-error">
            {listError}
          </p>
        )}

        <div>
          <div className="mb-2 flex items-center gap-2.5">
            <h3 className="font-display text-sm font-semibold uppercase tracking-widest">On your roster</h3>
            {count > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                <Check className="h-3.5 w-3.5" strokeWidth={3} /> All {count} saved
              </span>
            ) : (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-900">Nobody yet</span>
            )}
          </div>
          {count === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              Players show up here as you add them, each one already saved.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="list-onboarding-roster">
              {players.map((p) => (
                <li
                  key={p.id}
                  className={`flex min-h-12 min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-1.5 ${p.id === newestId ? "border-emerald-300 bg-emerald-50" : "bg-background"}`}
                  data-testid={`row-onboarding-roster-${p.id}`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md font-display text-sm font-semibold ${p.number == null ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground"}`}
                    aria-hidden="true"
                  >
                    {p.number ?? "–"}
                  </span>
                  {/* `relative` keeps the hidden ", number 12" text inside this clipped box; without it a long name pushed the page sideways. */}
                  <span className="relative min-w-0 flex-1 truncate font-semibold">
                    {p.firstName}
                    {p.lastName && <span className="font-medium text-muted-foreground"> {p.lastName}</span>}
                    {p.number != null && <span className="sr-only">, number {p.number}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-emerald-700">
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    <span className="hidden min-[420px]:inline">Saved</span>
                    <span className="sr-only min-[420px]:hidden">Saved</span>
                  </span>
                  {removableIds.has(p.id) && (
                    <button
                      type="button"
                      className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      onClick={() => onRemove(p)}
                      disabled={busy || removingId === p.id}
                      aria-label={`Remove ${[p.firstName, p.lastName].filter(Boolean).join(" ")}`}
                      data-testid={`button-onboarding-roster-remove-${p.id}`}
                    >
                      {removingId === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {count === 0 && (
          <div className="text-center">
            <button
              type="button"
              onClick={onSkip}
              disabled={busy}
              className="text-xs text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
              data-testid="button-onboarding-skip-roster"
            >
              Skip for now — I&apos;ll add players later
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
