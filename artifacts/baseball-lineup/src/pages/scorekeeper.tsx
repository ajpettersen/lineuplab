import { useMemo } from "react";
import { Link, useRoute } from "wouter";
import { useGetGame, useGetGameLineup, useListPlayers, getGetGameQueryKey, getGetGameLineupQueryKey } from "@workspace/api-client-react";
import type { PitchCall, PlayResult } from "@workspace/scoring";
import { ArrowLeft, Undo2, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLiveScoring } from "@/lib/use-live-scoring";
import { usePermission } from "@/hooks/use-permission";
import { formatOpponentForMatchup, shortenTeamName } from "@/lib/team-name";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { WatchLinkPanel } from "@/components/watch-link-panel";
import { ScoringDiamond } from "@/components/scoring-diamond";
import { ScoringControls } from "@/components/scoring-controls";
import { formatPlayerNameShort } from "@/lib/player-name";

/**
 * Pitch-by-pitch scorekeeper. Deliberately its own page rather than part
 * of the Field Display: the display is the screen the kids and parents
 * see on the fence, and it stays a lineup board. This is the screen the
 * person keeping the book holds.
 *
 * Every tap is an event appended to the game's log and replayed into the
 * scoreboard (see lib/use-live-scoring.ts), so two devices can score the
 * same game and a tap made with no signal still lands later.
 */
const PITCH_BUTTONS: Array<{ call: PitchCall; label: string; tone: string }> = [
  { call: "ball", label: "Ball", tone: "bg-slate-700 hover:bg-slate-600" },
  { call: "called_strike", label: "Called Strike", tone: "bg-amber-600 hover:bg-amber-500" },
  { call: "swinging_strike", label: "Swinging Strike", tone: "bg-amber-700 hover:bg-amber-600" },
  { call: "foul", label: "Foul", tone: "bg-slate-600 hover:bg-slate-500" },
  { call: "in_play", label: "In Play", tone: "bg-emerald-700 hover:bg-emerald-600" },
];

/**
 * Outcomes after a ball in play. Only the result is recorded — where the
 * runners end up is worked out by the engine (advance()), so a rule we
 * get wrong today can be fixed and old games recomputed.
 */
const PLAY_BUTTONS: Array<{ result: PlayResult; label: string }> = [
  { result: "single", label: "Single" },
  { result: "double", label: "Double" },
  { result: "triple", label: "Triple" },
  { result: "home_run", label: "Home Run" },
  { result: "field_out", label: "Out" },
  { result: "fielders_choice", label: "Fielder's Choice" },
  { result: "sacrifice", label: "Sacrifice" },
  { result: "error", label: "Reached on Error" },
  { result: "walk", label: "Walk" },
  { result: "intentional_walk", label: "Intentional Walk" },
  { result: "strikeout", label: "Strikeout" },
  { result: "dropped_third_strike", label: "Dropped 3rd Strike" },
  { result: "hit_by_pitch", label: "Hit By Pitch" },
  { result: "double_play", label: "Double Play" },
  { result: "infield_fly", label: "Infield Fly" },
];

export default function Scorekeeper() {
  const [, params] = useRoute("/games/:id/score");
  const gameId = Number(params?.id ?? 0);
  const { data: game } = useGetGame(gameId, { query: { enabled: !!gameId, queryKey: getGetGameQueryKey(gameId) } });
  const { data: lineup = [] } = useGetGameLineup(gameId, {
    query: { enabled: !!gameId, queryKey: getGetGameLineupQueryKey(gameId) },
  });
  const { data: players = [] } = useListPlayers();
  const { teamName } = useTeamSettings();
  const { can } = usePermission();
  const canScore = can("partial");

  // Home/away isn't stored yet, so assume we're home when no location
  // says otherwise. Wrong only in the line score's column order.
  const weAreHome = true;
  const innings = game?.innings ?? 6;
  /** Batting order from the saved lineup: first appearance of each slot. */
  const ourOrder = useMemo(() => {
    const bySlot = new Map<number, number>();
    for (const e of lineup) {
      if (e.battingOrder == null) continue;
      if (!bySlot.has(e.battingOrder)) bySlot.set(e.battingOrder, e.playerId);
    }
    return [...bySlot.entries()].sort((a, b) => a[0] - b[0]).map(([, playerId]) => playerId);
  }, [lineup]);

  const { state, pending, loaded, syncError, record, undoLast } = useLiveScoring({ gameId, weAreHome, innings, ourOrder });

  /** Who is where this inning, for the diamond. */
  const positions = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of lineup) {
      if (e.inning === state.inning && e.position !== "Bench") map[e.position] = e.playerId;
    }
    return map;
  }, [lineup, state.inning]);

  const nameOf = (playerId: number) =>
    formatPlayerNameShort(players.find((p) => p.id === playerId)?.name ?? "Player");

  /** Whoever the lineup has at P this inning — their pitches are what Arm Watch counts. */
  const pitcherId = useMemo(() => {
    const entry = lineup.find((e) => e.inning === state.inning && e.position === "P");
    return entry?.playerId ?? null;
  }, [lineup, state.inning]);
  const pitcherName = players.find((p) => p.id === pitcherId)?.name ?? "—";

  if (!gameId || !game) {
    return <div className="p-6 text-muted-foreground">Loading game…</div>;
  }

  const us = shortenTeamName(teamName) || teamName || "Us";
  const them = formatOpponentForMatchup(game.opponent, teamName) || game.opponent;
  const battingNow = (weAreHome && state.half === "bottom") || (!weAreHome && state.half === "top") ? us : them;

  return (
    <div className="mx-auto w-full max-w-3xl p-4 pb-24">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link href={`/games/${gameId}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Game
        </Link>
        {syncError && (
          <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive" data-testid="text-sync-error">
            {syncError}
          </span>
        )}
        {pending > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900">
            <WifiOff className="h-3.5 w-3.5" />
            {pending} tap{pending === 1 ? "" : "s"} waiting to sync
          </span>
        )}
      </div>

      {/* Scoreboard */}
      <div className="rounded-xl bg-[hsl(220,85%,16%)] p-4 text-white">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="truncate text-sm text-white/70">{us}</div>
            <div className="font-numeric text-4xl font-bold tabular-nums">{state.ourScore}</div>
          </div>
          <div className="text-center">
            <div className="text-xs uppercase tracking-widest text-white/60">
              {state.complete ? "Final" : `${state.half === "top" ? "Top" : "Bot"} ${state.inning}`}
            </div>
            <div className="mt-1 font-numeric text-2xl tabular-nums">
              {state.balls}-{state.strikes}
            </div>
            <div className="text-xs text-white/60">{state.outs} out{state.outs === 1 ? "" : "s"}</div>
          </div>
          <div className="min-w-0 text-right">
            <div className="truncate text-sm text-white/70">{them}</div>
            <div className="font-numeric text-4xl font-bold tabular-nums">{state.theirScore}</div>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-center gap-6 text-xs text-white/70">
          <span>{battingNow} batting</span>
          <span>
            P: {pitcherName}
            {pitcherId != null && ` · ${state.pitchesByPlayer[pitcherId] ?? 0}p`}
          </span>
          <Bases bases={state.bases} />
        </div>
      </div>

      <div className="mt-4">
        <ScoringDiamond positions={positions} runners={state.runners} nameOf={nameOf} atBat={state.atBat} />
      </div>

      {!canScore ? (
        <p className="mt-6 rounded-md border bg-muted/40 p-4 text-sm text-muted-foreground">
          You have view-only access to this team, so scoring is disabled. The head coach can give you edit access in Team settings.
        </p>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PITCH_BUTTONS.map((b) => (
              <button
                key={b.call}
                type="button"
                disabled={state.complete}
                onClick={() => record({ type: "pitch", call: b.call, pitcherId })}
                className={`rounded-lg px-4 py-6 text-base font-semibold text-white transition-colors disabled:opacity-40 ${b.tone}`}
                data-testid={`button-pitch-${b.call}`}
              >
                {b.label}
              </button>
            ))}
          </div>

          <div className="mt-5">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">How the at-bat ended</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PLAY_BUTTONS.map((b) => (
                <button
                  key={b.result}
                  type="button"
                  disabled={state.complete}
                  onClick={() => record({ type: "play", result: b.result, batterId: state.atBat })}
                  className="rounded-lg border border-border bg-card px-4 py-4 text-sm font-medium hover:border-primary/40 hover:bg-primary/5 disabled:opacity-40"
                  data-testid={`button-play-${b.result}`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <ScoringControls
            state={state}
            players={players.map((p) => ({ id: p.id, name: p.name, number: p.number }))}
            nameOf={nameOf}
            record={record}
            disabled={state.complete}
          />

          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="outline" onClick={undoLast} disabled={!loaded} data-testid="button-undo">
              <Undo2 className="mr-2 h-4 w-4" /> Undo last
            </Button>
            <Button
              variant="outline"
              onClick={() => record({ type: "inning_end" })}
              disabled={state.complete}
              data-testid="button-end-half"
            >
              End half-inning
            </Button>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            Runners advance the usual way for each result. Anything unusual — first to third on a single, a
            runner thrown out stretching, two runs on an error — needs correcting afterwards; per-play
            corrections are coming.
          </p>
        </>
      )}

      {can("full") && (
        <WatchLinkPanel
          gameId={gameId}
          initialToken={(game as { watchToken?: string | null }).watchToken ?? null}
          initialStreamUrl={(game as { streamUrl?: string | null }).streamUrl ?? null}
        />
      )}
    </div>
  );
}

function Bases({ bases }: { bases: [boolean, boolean, boolean] }) {
  const [first, second, third] = bases;
  const dot = (on: boolean) => `h-2.5 w-2.5 rotate-45 ${on ? "bg-broadcast-gold" : "bg-white/25"}`;
  return (
    <span className="inline-flex items-center gap-1" aria-label="runners on base">
      <span className={dot(third)} />
      <span className={dot(second)} />
      <span className={dot(first)} />
    </span>
  );
}
