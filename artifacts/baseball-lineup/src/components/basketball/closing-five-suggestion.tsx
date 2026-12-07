import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { GameLog } from "@/lib/basketball-lineups";
import { earlierGames } from "@/lib/basketball-suggest-games";
import { shortNames } from "@/lib/short-names";
import { FIVE_MIN_GAMES, FIVE_MIN_SEC, suggestClosingFive, type FiveSuggestion, type GroupNumbers, type SuggestInput, type SuggestedFive } from "@/lib/basketball-suggest";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const hideKey = (gameId: number) => `lineuplab:no-closing-suggestion:${gameId}`;

export interface ClosingSuggestion {
  /** "off": nothing to show (not asked for, can't see lineup stats, or "No thanks" in this game). */
  state: "off" | "loading" | "ready";
  suggestion: FiveSuggestion | null;
  /** First names for the whole roster, so a player who isn't here still has a name. */
  nameOf: (id: string) => string;
  dismiss: () => void;
}

/**
 * The closing five the +/- numbers point to, for the Closing five dialog
 * (coaches only: the lineup stats come from the coaches-only endpoint, and
 * nothing here is saved or shared). From earlier games only: the game in
 * progress is left out.
 */
export function useClosingFiveSuggestion(
  gameId: number,
  input: Omit<SuggestInput, "games"> | null,
  /** The players the dialog lists, in case the stats' roster is missing one of them. */
  known: { id: string; name: string }[] = [],
): ClosingSuggestion {
  const { data, isError } = useQuery({
    queryKey: ["basketball-lineups"],
    queryFn: async (): Promise<{ games: GameLog[]; players?: { id: string; name: string }[] }> => {
      const r = await fetch(`${BASE}/api/basketball-lineups`);
      if (!r.ok) throw new Error(`GET /api/basketball-lineups failed (${r.status})`);
      const body = (await r.json()) as { games?: GameLog[]; players?: { id: string | number; name: string }[] };
      return { ...body, games: body.games ?? [], players: (body.players ?? []).map((p) => ({ id: String(p.id), name: p.name })) };
    },
    retry: false,
    enabled: !!input,
  });
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(hideKey(gameId)) === "1";
    } catch {
      return false;
    }
  });
  const key = JSON.stringify(input);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const suggestion = useMemo(() => (data && input && !hidden ? suggestClosingFive({ ...input, games: earlierGames(data.games, gameId) }) : null), [data, hidden, key, gameId]);
  const knownKey = known.map((p) => `${p.id}:${p.name}`).join("|");
  const short = useMemo(() => {
    const roster = data?.players ?? [];
    const listed = new Set(roster.map((p) => p.id));
    return shortNames([...roster, ...known.filter((p) => !listed.has(p.id)).map((p) => ({ id: p.id, name: p.name }))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, knownKey]);
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(hideKey(gameId), "1");
    } catch {
      // Private mode: hidden until the page reloads.
    }
  };
  return { state: !input || hidden || isError ? "off" : suggestion ? "ready" : "loading", suggestion, nameOf: (id) => short.get(id) ?? "", dismiss };
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
const tone = (n: number) => (n > 0 ? "text-emerald-700 dark:text-emerald-400" : n < 0 ? "text-red-600 dark:text-red-400" : "");
const whole = (n: number) => Math.max(1, Math.round(n));
const gamesText = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;

function Numbers({ n }: { n: GroupNumbers }) {
  return (
    <span className="tabular-nums">
      <b className={tone(n.plusMinus)}>{signed(n.plusMinus)}</b> in {clock(n.seconds)} · {gamesText(n.games)}
    </span>
  );
}

/** One five on one line: names, its numbers, how sure, and a small Use button. */
function Five({ five, names, onUse }: { five: SuggestedFive; names: string; onUse: () => void }) {
  return (
    <li className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-0.5" data-testid="closing-suggestion-five">
      <span className="min-w-0 flex-1 basis-56 text-sm">
        <span className="font-semibold">{names}</span>{" "}
        <span className="whitespace-nowrap">
          {five.basis === "pairs" && five.pairs ? (
            <span className="tabular-nums">
              <b className={tone(five.pairs.plusMinus)}>{signed(five.pairs.plusMinus)}</b> from {five.pairs.counted} pairs
            </span>
          ) : (
            <Numbers n={five} />
          )}
        </span>{" "}
        <span className="whitespace-nowrap rounded-full border border-border bg-background px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
          {five.confidence === "solid" ? "Solid" : "Early read"}
        </span>
      </span>
      <Button type="button" size="sm" className="h-9 px-3" aria-label={`Use this five: ${names}`} onClick={onUse}>
        Use
      </Button>
    </li>
  );
}

/** What the luck figure means for one five, in a sentence. */
function luckLine(five: SuggestedFive): string {
  const base = `±${whole(five.luck)} is normal luck over this many points`;
  if (five.basis === "pairs") return `${base}. Built from pairs who've played together${five.seconds > 0 ? `; as a five, ${signed(five.plusMinus)} in ${clock(five.seconds)}` : "; not played as a five yet"}.`;
  return `${base}, so this ${five.clear ? "is more than luck" : "could still be luck"}.`;
}

/**
 * The suggestion card at the top of the Closing five dialog. "Use" only ticks
 * that five in the picker; nothing changes until the coach saves. Its height
 * is the same while the numbers load and once they're in (two rows), so the
 * picker under it doesn't move; more only opens on a tap.
 */
export function ClosingFiveSuggestion({
  suggestion,
  nameOf,
  pickedIds,
  onUse,
  onDismiss,
}: {
  /** Null while the numbers load. */
  suggestion: FiveSuggestion | null;
  nameOf: (id: string) => string;
  /** The five ticked in the picker now. */
  pickedIds: string[];
  onUse: (ids: string[]) => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const status = suggestion?.status;
  const candidates = suggestion?.candidates ?? [];
  const has = status === "ok" || status === "no-clear-best";
  // Fives built from pairs come back "ok" with up to 3: the others are alternatives, all early reads.
  const fromPairs = status === "ok" && candidates[0]?.basis === "pairs";
  // Two rows at most until the coach asks for more.
  const listed = status === "no-clear-best" ? candidates : candidates.slice(0, 1);
  const shown = open ? candidates : listed.slice(0, 2);
  const hiddenFives = candidates.length - shown.length;
  const names = (ids: string[]) => ids.map((id) => nameOf(id) || "a player").join(" · ");
  const same = (ids: string[]) => ids.length === pickedIds.length && ids.every((id) => pickedIds.includes(id));
  const ticked = shown.some((c) => same(c.ids));
  const minutes = clock(FIVE_MIN_SEC).replace(":00", "");
  const current = suggestion?.current;
  const yours = current && current.ids.length === 5 && !candidates.some((c) => c.ids.every((id) => current.ids.includes(id))) ? current : null;
  const skipped = suggestion?.skipped;
  const title = !suggestion ? "Suggested closing five" : status === "no-clear-best" ? "Closing five · no clear best by +/-" : fromPairs ? "Suggested closing five · from pairs' +/-" : has ? "Suggested closing five · best +/-" : "Suggested closing five";
  const hasMore = has && (hiddenFives > 0 || open || !!yours || !!skipped || shown.length > 1 || fromPairs || !suggestion?.mixedComparable);
  return (
    <section
      aria-label="Suggested closing five"
      data-testid="closing-suggestion"
      className={`min-h-[11.5rem] rounded-md border px-3 py-2 pad:min-h-[10.5rem] ${has ? "border-amber-400/70 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-950/30" : "border-dashed border-border bg-muted/50"}`}
    >
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
        <span>{title}</span>
        <span className="flex items-center gap-1">
          <span className="whitespace-nowrap">Coaches only</span>
          {suggestion && (
            <button type="button" className="min-h-8 px-1.5 text-xs font-semibold normal-case tracking-normal text-primary underline" onClick={onDismiss}>
              {has ? "No thanks" : "Hide"}
            </button>
          )}
        </span>
      </div>
      {!suggestion && <p className="text-sm text-muted-foreground">Checking earlier games…</p>}
      {status === "not-enough-games" && (
        <p className="text-sm">
          Not enough earlier games yet. After {FIVE_MIN_GAMES} games scored on the court display, the five with the best +/- shows here with its numbers. You decide whether to use it.
        </p>
      )}
      {status === "cannot-compare" && (
        <p className="text-sm">
          No five of the players here has played {minutes} minutes together across {FIVE_MIN_GAMES} earlier games yet.
          {!suggestion?.mixedComparable ? " You mostly play set fives. Mixed fives haven't played together enough to compare." : ""}
        </p>
      )}
      {has && (
        <>
          <ul>
            {shown.map((c) => (
              <Five key={c.ids.join()} five={c} names={names(c.ids)} onUse={() => onUse(c.ids)} />
            ))}
          </ul>
          <p className="flex min-h-9 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 basis-56">
              {ticked ? "Ticked below. Nothing changes until you save." : shown.length === 1 ? `From earlier games. ${luckLine(shown[0])}` : "From earlier games. These are within normal luck of each other, so it's your call."}
            </span>
            {hasMore && (
              <button type="button" className="min-h-9 whitespace-nowrap text-xs font-semibold text-primary underline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? "Less" : hiddenFives > 0 ? `${hiddenFives} more ${hiddenFives === 1 ? "five" : "fives"} and details` : "Details"}
              </button>
            )}
          </p>
          {open && (
            <div className="space-y-1 border-t border-border/60 pt-1.5 text-xs text-muted-foreground" data-testid="closing-suggestion-details">
              {fromPairs && candidates.length > 1 && <p>The others are also worth a look. All of these are early reads.</p>}
              {shown.length > 1 && shown.map((c) => <p key={c.ids.join()}>{names(c.ids)}: {luckLine(c)}</p>)}
              {yours && (
                <p>
                  Your pick now ({names(yours.ids)}): {yours.seconds > 0 ? <Numbers n={yours} /> : "hasn't played together yet"}.
                </p>
              )}
              {skipped && (
                <p>
                  Best on record is {names(skipped.ids)} (<Numbers n={skipped} />), but {skipped.missingIds.map((id) => nameOf(id) || "a player").join(" and ")} {skipped.missingIds.length === 1 ? "isn't" : "aren't"} here.
                </p>
              )}
              {!suggestion?.mixedComparable && <p>You mostly play set fives. Mixed fives haven't played together enough to compare.</p>}
              <p>Using one only ticks them below. Nothing changes until you save.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
