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
const PITCH_BUTTONS: Array<{ call: PitchCall; label: string; sub?: string; tone: string }> = [
  { call: "ball", label: "Ball", tone: "bg-[#13233f] hover:bg-[#1b3157] border-white/10" },
  { call: "called_strike", label: "Strike", sub: "Looking", tone: "bg-accent/90 hover:bg-accent text-black border-accent" },
  { call: "swinging_strike", label: "Strike", sub: "Swinging", tone: "bg-accent/70 hover:bg-accent/90 text-black border-accent/70" },
  { call: "foul", label: "Foul", tone: "bg-[#13233f] hover:bg-[#1b3157] border-white/10" },
  { call: "in_play", label: "In Play", tone: "bg-emerald-600 hover:bg-emerald-500 border-emerald-400/60" },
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
    <div className="min-h-[100dvh] bg-[#07101f] text-white">
    <div className="mx-auto w-full max-w-3xl p-3 pb-24 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link href={`/games/${gameId}`} className="inline-flex items-center gap-1 text-xs font-broadcast uppercase tracking-wider text-white/50 hover:text-white">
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

      {/* Scoreboard — the broadcast lower-third, same family as the
          Field Display: navy, gold accent stripe, mono numerals. */}
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[linear-gradient(135deg,#0d1c35_0%,#0a1424_60%,#070f1c_100%)] shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
        <div className="absolute inset-x-0 top-0 h-[3px] bg-accent" />
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 pb-3 pt-4 sm:gap-5">
          <TeamScore name={us} runs={state.ourScore} batting={battingNow === us && !state.complete} />
          <div className="text-center">
            <div className="font-broadcast text-[10px] uppercase tracking-[0.2em] text-accent">
              {state.complete ? "Final" : `${state.half === "top" ? "Top" : "Bot"} ${state.inning}`}
            </div>
            {!state.complete && (
              <div className="mt-1 font-['Roboto_Mono'] text-3xl font-bold tabular-nums leading-none">
                {state.balls}<span className="text-white/30">-</span>{state.strikes}
              </div>
            )}
            <div className="mt-1.5 flex items-center justify-center gap-1" aria-label={`${state.outs} out`}>
              {[0, 1, 2].map((i) => (
                <span key={i} className={`h-2 w-2 rounded-full ${i < state.outs ? "bg-red-500" : "bg-white/20"}`} />
              ))}
              <span className="ml-1 font-broadcast text-[10px] uppercase tracking-wider text-white/50">out</span>
            </div>
          </div>
          <TeamScore name={them} runs={state.theirScore} batting={battingNow === them && !state.complete} alignRight />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-4 py-2">
          <span className="truncate font-broadcast text-[11px] uppercase tracking-wider text-white/60">
            P: <span className="text-white">{pitcherName}</span>
            {pitcherId != null && (
              <span className="ml-1.5 font-['Roboto_Mono'] text-accent">{state.pitchesByPlayer[pitcherId] ?? 0}P</span>
            )}
          </span>
          <Bases bases={state.bases} />
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3">
        <ScoringDiamond positions={positions} runners={state.runners} nameOf={nameOf} atBat={state.atBat} />
      </div>

      {!canScore ? (
        <p className="mt-6 rounded-md border border-white/10 bg-white/5 p-4 text-sm text-white/60">
          You have view-only access to this team, so scoring is disabled. The head coach can give you edit access in Team settings.
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PITCH_BUTTONS.map((b) => (
              <button
                key={b.call}
                type="button"
                disabled={state.complete}
                onClick={() => record({ type: "pitch", call: b.call, pitcherId })}
                className={`rounded-lg border px-3 py-5 font-broadcast uppercase tracking-wider text-white transition-colors active:scale-[0.98] disabled:opacity-40 ${b.tone}`}
                data-testid={`button-pitch-${b.call}`}
              >
                <span className="block text-lg font-bold leading-none">{b.label}</span>
                {b.sub && <span className="mt-1 block text-[10px] tracking-[0.18em] opacity-70">{b.sub}</span>}
              </button>
            ))}
          </div>

          <div className="mt-5">
            <div className="mb-2 font-broadcast text-[10px] uppercase tracking-[0.2em] text-accent">How the at-bat ended</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PLAY_BUTTONS.map((b) => (
                <button
                  key={b.result}
                  type="button"
                  disabled={state.complete}
                  onClick={() => record({ type: "play", result: b.result, batterId: state.atBat })}
                  className="rounded-lg border border-white/10 bg-[#101d33] px-3 py-3.5 text-sm font-medium text-white/90 transition-colors hover:border-accent/50 hover:bg-[#16263f] active:scale-[0.98] disabled:opacity-40"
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
            <Button
              variant="outline"
              onClick={undoLast}
              disabled={!loaded}
              className="border-white/15 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              data-testid="button-undo"
            >
              <Undo2 className="mr-2 h-4 w-4" /> Undo last
            </Button>
            <Button
              variant="outline"
              onClick={() => record({ type: "inning_end" })}
              disabled={state.complete}
              className="border-white/15 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              data-testid="button-end-half"
            >
              End half-inning
            </Button>
          </div>

          <p className="mt-4 text-xs text-white/40">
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
    </div>
  );
}

function TeamScore({ name, runs, batting, alignRight }: { name: string; runs: number; batting: boolean; alignRight?: boolean }) {
  return (
    <div className={`min-w-0 ${alignRight ? "text-right" : ""}`}>
      <div className="flex items-center gap-1.5 truncate font-broadcast text-[11px] uppercase tracking-wider text-white/60"
           style={alignRight ? { justifyContent: "flex-end" } : undefined}>
        {/* A gold dot marks who is at the plate — the one thing a glance
            needs to resolve on a busy screen. */}
        {batting && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label="batting" />}
        <span className="truncate">{name}</span>
      </div>
      <div className="font-['Roboto_Mono'] text-4xl font-bold leading-none tabular-nums sm:text-5xl">{runs}</div>
    </div>
  );
}

function Bases({ bases }: { bases: [boolean, boolean, boolean] }) {
  const [first, second, third] = bases;
  const dot = (on: boolean) => `h-2.5 w-2.5 rotate-45 rounded-[1px] ${on ? "bg-accent" : "bg-white/20"}`;
  return (
    <span className="inline-flex items-center gap-1" aria-label="runners on base">
      <span className={dot(third)} />
      <span className={dot(second)} />
      <span className={dot(first)} />
    </span>
  );
}
