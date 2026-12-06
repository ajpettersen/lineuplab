import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { GameLog } from "@/lib/basketball-lineups";
import { FIVE_MIN_GAMES, FIVE_MIN_SEC, suggestClosingFive, type FiveSuggestion, type GroupNumbers, type SuggestInput, type SuggestedFive } from "@/lib/basketball-suggest";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const hideKey = (gameId: number) => `lineuplab:no-closing-suggestion:${gameId}`;

/**
 * The closing five the +/- numbers point to, for the Closing five dialog
 * (coaches only: the lineup stats come from the coaches-only endpoint, and
 * nothing here is saved or shared). Null while loading, for anyone who can't
 * see lineup stats, and after "No thanks" in this game.
 */
export function useClosingFiveSuggestion(gameId: number, input: Omit<SuggestInput, "games"> | null): { suggestion: FiveSuggestion | null; dismiss: () => void } {
  const { data } = useQuery({
    queryKey: ["basketball-lineups"],
    queryFn: async (): Promise<{ games: GameLog[] }> => {
      const r = await fetch(`${BASE}/api/basketball-lineups`);
      if (!r.ok) throw new Error(`GET /api/basketball-lineups failed (${r.status})`);
      const body = (await r.json()) as { games?: GameLog[] };
      return { ...body, games: body.games ?? [] };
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
  const suggestion = useMemo(() => (data && input && !hidden ? suggestClosingFive({ ...input, games: data.games }) : null), [data, hidden, key]);
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(hideKey(gameId), "1");
    } catch {
      // Private mode: hidden until the page reloads.
    }
  };
  return { suggestion, dismiss };
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
const tone = (n: number) => (n > 0 ? "text-emerald-700 dark:text-emerald-400" : n < 0 ? "text-red-600 dark:text-red-400" : "");
const whole = (n: number) => Math.max(1, Math.round(n));

function Numbers({ n }: { n: GroupNumbers }) {
  return (
    <span className="tabular-nums">
      <b className={tone(n.plusMinus)}>{signed(n.plusMinus)}</b> in {clock(n.seconds)} together · {n.games} {n.games === 1 ? "game" : "games"}
    </span>
  );
}

/** One five: names, its numbers, how sure, and the luck line. */
function Five({ five, nameOf, onUse, more, compact = false }: { five: SuggestedFive; nameOf: (id: string) => string; onUse: () => void; more?: React.ReactNode; compact?: boolean }) {
  const names = five.ids.map(nameOf).join(" · ");
  // Another five worth a look (not a runner-up that lost): one line.
  if (compact) {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="closing-suggestion-five">
        <div className="min-w-0 flex-1 basis-64 text-sm">
          <span className="font-semibold">{names}</span>{" "}
          <span className="tabular-nums text-muted-foreground">
            {five.pairs ? <><b className={tone(five.pairs.plusMinus)}>{signed(five.pairs.plusMinus)}</b> across {five.pairs.counted} pairs</> : <Numbers n={five} />}
          </span>
        </div>
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={onUse}>
          Use this five
        </Button>
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="closing-suggestion-five">
      <div className="min-w-0 flex-1 basis-64">
        <div className="font-semibold">
          {names}{" "}
          <span className="ml-1 whitespace-nowrap rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
            {five.confidence === "solid" ? "Solid" : "Early read"}
          </span>
        </div>
        <div className="text-sm">
          {five.basis === "pairs" && five.pairs ? (
            <span className="tabular-nums">
              Built from pairs: <b className={tone(five.pairs.plusMinus)}>{signed(five.pairs.plusMinus)}</b> across {five.pairs.counted} of its 10 pairs.{" "}
              {five.seconds > 0 ? `As a five: ${signed(five.plusMinus)} in ${clock(five.seconds)}.` : "Not played as a five yet."}
            </span>
          ) : (
            <Numbers n={five} />
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          ±{whole(five.luck)} is normal luck over this many points{five.basis === "five" ? (five.clear ? ", so this is more than luck." : ", so this could still be luck.") : "."}
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" className="h-10" onClick={onUse}>
          Use this five
        </Button>
        {more}
      </div>
    </li>
  );
}

/**
 * The suggestion card at the top of the Closing five dialog. "Use this five"
 * only ticks them in the picker; nothing changes until the coach saves.
 */
export function ClosingFiveSuggestion({
  suggestion,
  nameOf,
  pickedIds,
  onUse,
  onDismiss,
}: {
  suggestion: FiveSuggestion;
  nameOf: (id: string) => string;
  /** The five ticked in the picker now. */
  pickedIds: string[];
  onUse: (ids: string[]) => void;
  onDismiss: () => void;
}) {
  const { status, candidates, skipped, current, mixedComparable } = suggestion;
  const minutes = clock(FIVE_MIN_SEC).replace(":00", "");
  const has = status === "ok" || status === "no-clear-best";
  // Fives built from pairs come back "ok" with up to 3: the others are alternatives, all early reads.
  const fromPairs = status === "ok" && candidates[0]?.basis === "pairs";
  const [more, setMore] = useState(false);
  const others = fromPairs ? candidates.length - 1 : 0;
  const shown = status === "ok" && !(fromPairs && more) ? candidates.slice(0, 1) : candidates;
  const same = (ids: string[]) => ids.length === pickedIds.length && ids.every((id) => pickedIds.includes(id));
  const yours = current && current.ids.length === 5 && !shown.some((c) => c.ids.every((id) => current.ids.includes(id))) ? current : null;
  const noThanks = (
    <Button type="button" variant="outline" size="sm" className="h-10" onClick={onDismiss}>
      {has ? "No thanks" : "Hide for this game"}
    </Button>
  );
  return (
    <section
      aria-label="Suggested closing five"
      data-testid="closing-suggestion"
      className={`space-y-2 rounded-md border px-3 py-2.5 ${has ? "border-amber-400/70 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-950/30" : "border-dashed border-border bg-muted/50"}`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
        <span>{status === "no-clear-best" ? "Closing five · no clear best by +/-" : fromPairs ? "Suggested closing five · from pairs' +/-" : has ? "Suggested closing five · best +/- together" : "Suggested closing five"}</span>
        <span className="whitespace-nowrap">Coaches only</span>
      </div>
      {status === "not-enough-games" && (
        <p className="text-sm">
          Not enough scored games yet. After {FIVE_MIN_GAMES} games scored on the court display, the five with the best +/- shows here with its numbers.
        </p>
      )}
      {status === "cannot-compare" && (
        <p className="text-sm">
          No five of the players here has played {minutes} minutes together across {FIVE_MIN_GAMES} games yet.
        </p>
      )}
      {status === "no-clear-best" && <p className="text-sm">These are within normal luck of each other, so it's your call.</p>}
      {has && (
        <ul className="space-y-2">
          {shown.map((c, k) => (
            <Five key={c.ids.join()} five={c} nameOf={nameOf} onUse={() => onUse(c.ids)} more={status === "ok" && k === 0 ? noThanks : undefined} compact={fromPairs && k > 0} />
          ))}
        </ul>
      )}
      {others > 0 && more && <p className="text-xs text-muted-foreground">The others are also worth a look. All of these are early reads.</p>}
      {has && yours && (
        <p className="text-sm text-muted-foreground">
          Your pick now ({yours.ids.map(nameOf).join(" · ")}): {yours.seconds > 0 ? <Numbers n={yours} /> : "hasn't played together yet"}.
        </p>
      )}
      {skipped && (
        <p className="text-sm text-muted-foreground">
          Best on record is {skipped.ids.map(nameOf).join(" · ")} (<Numbers n={skipped} />), but {skipped.missingIds.map(nameOf).join(" and ")} {skipped.missingIds.length === 1 ? "isn't" : "aren't"} here.
        </p>
      )}
      {!mixedComparable && (status === "no-clear-best" || status === "cannot-compare") && (
        <p className="text-xs text-muted-foreground">You mostly play set fives. Mixed fives haven't played together enough to compare.</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {has ? (shown.some((c) => same(c.ids)) ? "Ticked below. Nothing changes until you save." : "Using one only ticks them below. Nothing changes until you save.") : "You decide whether to use it. It never changes the rotation on its own."}
        </p>
        {status !== "ok" && noThanks}
        {others > 0 && !more && (
          <button type="button" className="min-h-9 text-sm text-primary underline" onClick={() => setMore(true)}>
            {others === 1 ? "Show 1 other five worth a look" : `Show ${others} other fives worth a look`}
          </button>
        )}
      </div>
    </section>
  );
}
