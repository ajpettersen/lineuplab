import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
import { MoreSheet, ScoringKeypad } from "@/components/scoring-keypad";
import { PlayEditor } from "@/components/play-editor";
import { LiveBoxScore } from "@/components/live-box-score";
import { RunnerSheet } from "@/components/runner-sheet";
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
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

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
  const [moreOpen, setMoreOpen] = useState(false);
  const qc = useQueryClient();
  const [editingPlay, setEditingPlay] = useState<(typeof state.playByPlay)[number] | null>(null);
  /** Base whose runner is being dealt with in detail (press and hold). */
  const [runnerBase, setRunnerBase] = useState<1 | 2 | 3 | null>(null);

  // Which dugout we're in decides who bats in which half. The calendar
  // sync sets it from the feed; "home" is the fallback when nothing says.
  const weAreHome = (game as { homeAway?: string | null } | undefined)?.homeAway !== "away";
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
    <div className="min-h-[100dvh] bg-[#07101f] pb-[260px] text-white">
      <div
        className="mx-auto w-full max-w-3xl px-3 sm:px-4"
        style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
      >
        {/* Status line. Kept to one row so the count below it stays the
            first thing the eye lands on. */}
        <div className="mb-2 flex items-center justify-between gap-2">
          <Link
            href={`/games/${gameId}`}
            className="-ml-2 inline-flex h-11 items-center gap-1.5 rounded-lg px-3 font-broadcast text-xs uppercase tracking-wider text-white/70 hover:bg-white/10 hover:text-white active:bg-white/15"
            data-testid="link-back-to-game"
          >
            <ArrowLeft className="h-5 w-5" /> Game
          </Link>
          <div className="flex items-center gap-2">
            {syncError && (
              <span className="rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-300" data-testid="text-sync-error">
                {syncError}
              </span>
            )}
            {pending > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/70">
                <WifiOff className="h-3.5 w-3.5" />
                {pending}
              </span>
            )}
          </div>
        </div>

        {/* THE COUNT. Biggest thing on the screen because it's the one
            fact the scorekeeper re-reads between every pitch. */}
        <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[linear-gradient(135deg,#0d1c35_0%,#0a1424_60%,#070f1c_100%)] shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
          <div className="absolute inset-x-0 top-0 h-[3px] bg-accent" />
          <div className="flex items-center justify-between gap-3 px-4 pt-4">
            <TeamScore name={us} runs={state.ourScore} batting={battingNow === us && !state.complete} />
            <div className="shrink-0 text-center">
              <div className="font-broadcast text-[10px] uppercase tracking-[0.22em] text-accent">
                {state.complete ? "Final" : `${state.half === "top" ? "Top" : "Bot"} ${state.inning}`}
              </div>
              {!state.complete && (
                <div className="font-['Roboto_Mono'] text-5xl font-bold leading-none tabular-nums sm:text-6xl">
                  {state.balls}<span className="text-white/25">-</span>{state.strikes}
                </div>
              )}
              <div className="mt-1.5 flex items-center justify-center gap-1.5" aria-label={`${state.outs} out`}>
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-2.5 rounded-full transition-colors ${i < state.outs ? "bg-red-500" : "bg-white/15"}`}
                  />
                ))}
              </div>
            </div>
            <TeamScore name={them} runs={state.theirScore} batting={battingNow === them && !state.complete} alignRight />
          </div>

          {/* Who's involved right now — the second question after the
              count, and the one a parent asks first. */}
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-4 py-2.5">
            <span className="min-w-0 truncate">
              <span className="font-broadcast text-[10px] uppercase tracking-wider text-white/40">At bat</span>
              <span className="ml-2 font-semibold">{state.atBat != null ? nameOf(state.atBat) : "—"}</span>
            </span>
            <Bases bases={state.bases} />
            <span className="min-w-0 truncate text-right">
              <span className="font-broadcast text-[10px] uppercase tracking-wider text-white/40">P</span>
              <span className="ml-2 font-semibold">{pitcherName}</span>
              {pitcherId != null && (
                <span className="ml-1.5 font-['Roboto_Mono'] text-accent">{state.pitchesByPlayer[pitcherId] ?? 0}</span>
              )}
            </span>
          </div>
        </div>

        {!canScore && (
          <p className="mt-4 rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-white/60">
            You have view-only access to this team, so scoring is disabled. The head coach can give you edit
            access in Team settings.
          </p>
        )}

        {/* The last few plays, so a scorekeeper can check they recorded
            what they think they did without leaving the screen. */}
        {state.playByPlay.length > 0 && (
          <ol className="mt-3 divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
            {state.playByPlay.slice(-6).reverse().map((line) => (
              <li key={line.seq}>
                <button
                  type="button"
                  onClick={() => canScore && setEditingPlay(line)}
                  disabled={!canScore}
                  className="flex w-full gap-2.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-white/5 active:bg-white/10 disabled:hover:bg-transparent"
                  data-testid={`play-line-${line.seq}`}
                >
                  <span className="w-9 shrink-0 font-['Roboto_Mono'] text-xs tabular-nums text-white/35">
                    {line.half === "top" ? "T" : "B"}{line.inning}
                  </span>
                  <span className="text-white/80">{line.text}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {state.playByPlay.length > 0 && canScore && (
          <p className="mt-1.5 px-1 text-[11px] text-white/30">Tap a play to fix or delete it.</p>
        )}

        <LiveBoxScore state={state} nameOf={nameOf} order={state.order} />

        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3">
          <ScoringDiamond
            positions={positions}
            runners={state.runners}
            nameOf={nameOf}
            atBat={state.atBat}
            onRunnerTap={
              canScore && !state.complete
                ? (base) =>
                    // Tap = up one base. Why they moved can be corrected
                    // later; getting the runner to the right bag now is
                    // what matters mid-inning.
                    record({ type: "runner", action: "advance", from: base, to: (base + 1) as 1 | 2 | 3 | 4 })
                : undefined
            }
            onRunnerHold={canScore && !state.complete ? (base) => setRunnerBase(base) : undefined}
          />
        </div>

        {state.problems.length > 0 && (
          <p className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
            {state.problems.length} event{state.problems.length === 1 ? "" : "s"} couldn't be read
            ({state.problems[0]?.reason}). Tell your developer — scoring may be incomplete.
          </p>
        )}

        {can("full") && (
          <WatchLinkPanel
            gameId={gameId}
            initialToken={(game as { watchToken?: string | null }).watchToken ?? null}
            initialStreamUrl={(game as { streamUrl?: string | null }).streamUrl ?? null}
          />
        )}
      </div>

      <PlayEditor play={editingPlay} onClose={() => setEditingPlay(null)} record={record} />

      <RunnerSheet
        base={runnerBase}
        state={state}
        nameOf={nameOf}
        record={record}
        onClose={() => setRunnerBase(null)}
      />

      {canScore && (
        <>
          <ScoringKeypad
            state={state}
            pitcherId={pitcherId}
            record={record}
            onUndo={undoLast}
            onMore={() => setMoreOpen(true)}
            disabled={state.complete}
            lastPlay={state.playByPlay[state.playByPlay.length - 1]?.text ?? null}
          />
          <MoreSheet
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            pitcherId={pitcherId}
            state={state}
            record={record}
            weAreHome={weAreHome}
            onToggleHomeAway={async (side) => {
              await fetch(`${BASE}/api/games/${gameId}/home-away`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ homeAway: side }),
              }).catch(() => undefined);
              void qc.invalidateQueries({ queryKey: getGetGameQueryKey(gameId) });
            }}
          >
            <ScoringControls
              state={state}
              players={players.map((p) => ({ id: p.id, name: p.name, number: p.number }))}
              nameOf={nameOf}
              record={record}
              disabled={state.complete}
              onDone={() => setMoreOpen(false)}
            />
          </MoreSheet>
        </>
      )}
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
