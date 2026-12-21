import { AddPlayerDialog, OvertimeDialog } from "@/components/basketball/overtime-dialogs";
import { SpotSelect } from "@/components/basketball/spot-select";
import { CourtAlerts, useSteadyScroll, type CourtAlert } from "@/components/basketball/court-alerts";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TileTaps, useTileTap } from "@/components/basketball/use-tile-tap";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { underFinger } from "@/components/basketball/drag-copy";
import { DRAG_COPY_BOX } from "@/lib/drag-under-finger";
import { Link, useLocation, useRoute } from "wouter";
import { rememberReturnUrl } from "@/lib/return-url";
import { BASKETBALL_SEASON_KEY, fetchBasketballSeason, normalizeSeason } from "@/lib/basketball-season";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { minuteTargets, paceOf, seasonBeforeGame } from "@/lib/basketball-targets";
import { useLiveSync } from "@/lib/use-live-sync";
import { gameLabel, takenOverNote } from "@/lib/basketball-unsent";
import { clearPendingStats, gameStatsPayload, hasPendingStats, holdStats, queueStats, sendPendingStats } from "@/lib/basketball-stats-outbox";
import { resetNote } from "@/lib/live-reset-note";
import { periodEndStep } from "@/lib/period-end";
import { describeChange } from "@/lib/basketball-live-sync";
import { putBackReplaced } from "@/lib/basketball-live-edit";
import { teamContextQueryKey, useSwitchTeam, useTeamContext, type TeamContext } from "@/hooks/use-team-context";
import { gameTeamKey, useGameTeam } from "@/hooks/use-game-team";
import { headerNames, teamStanding, type GameTeam, type TeamStanding } from "@/lib/game-team";
import { usePermission } from "@/hooks/use-permission";
import { useAuth } from "@/lib/auth";
import { refusedNote } from "@/lib/court-cant-save";
import { SAVE_REFUSED_EVENT } from "@/lib/save-refused";
import { teamContextQueryKey as TEAM_KEY } from "@/hooks/use-team-context";
import { CANT_SAVE_NOTE, CANT_SAVE_RECHECK_MS, CHECKING_NOTE, CHECKING_NOTE_AFTER_MS, ROLE_ASK_MS, ROLE_ASK_STUCK_MS, SIGNED_OUT_NOTE, accessUnknown, signedOutHere, statusOf, cantSaveHere, shouldAskAgain } from "@/lib/court-cant-save";
import { getGetGameQueryKey, useGetGame } from "@workspace/api-client-react";
import { ArrowLeft, Bell, BellOff, Check, Hand, Moon, Sun, Tablet, ArrowLeftRight, CalendarDays, ClipboardList, Scale, Timer, ChevronsRight, GripVertical, Pause, Play, RotateCcw, Undo2, UserMinus, UserPlus, Trophy, ChevronLeft, ChevronRight, ChevronsLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/hooks/use-toast";
import { toastError } from "@/lib/toast-error";
import { FlexFiveDialog, FlexLengthField, type FlexChoice } from "@/components/basketball/flex-controls";
import { TimeoutBar, TimeoutsDialog, WhoCalledDialog } from "@/components/basketball/timeouts";
import { CourtNav, type CourtPage } from "@/components/basketball/court-nav";
import { AllSubs } from "@/components/basketball/all-subs";
import { CourtStats } from "@/components/basketball/court-stats";
import type { GameLog } from "@/lib/basketball-lineups";
import { FitPages, type PageItem } from "@/components/basketball/fit-pages";
import { FLAT, PAD, PHONE, useMedia } from "@/hooks/use-media";
import { NAME_PX, PAGER_PX, PAGER_ROW_PX, phoneLists } from "@/lib/court-lists";
import { fitName, type FitNameResult } from "@/lib/fit-name";
import type { BasketballPlayer } from "@/lib/basketball-rotation";
import { useCourtDark } from "@/lib/use-court-dark";
import { ManualSubDialog } from "@/components/basketball/manual-sub-dialog";
import { RebalanceDialog } from "@/components/basketball/rebalance-dialog";
import { useHeartbeat } from "@/hooks/use-heartbeat";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { formatClock, gameLength, groupsFor, overtimeName, periodName, periodsOf, withLayoutRoles } from "@/lib/basketball-rotation";
import { PlaysViewer } from "@/components/basketball/plays-viewer";
import {
  BASKETBALL_SETUP_KEY,
  fetchBasketballSetup,
  fetchGameLineup,
  saveGameLineup,
  LineupChanged,
  LINEUP_CHANGED,
  timeoutRuleFor,
  type GameLineup,
  normalizeLineup,
  gameLineupKey,
  gameRotationInput,
  normalizeSetup,
  rebalanceRules,
  rotationPlayers,
} from "@/lib/basketball-setup";
import { shortNames } from "@/lib/short-names";
import { pairingProblems } from "@/lib/basketball-pairing";
import { drawnSpots, spotsById, type DrawnSpot } from "@/lib/basketball-court-drawing";
import {
  bench,
  groupOf,
  onCourtIds,
  currentShift,
  isFlexShift,
  makeSub,
  nextSub,
  nextSubPairs,
  onCourt,
  putBack,
  secondsToNextSub,
  nudgeClock,
  setClock,
  withLatestLineup,
  newLineupOffer,
  startedWithoutPlay,
  settle,
  skipSub,
  startClock,
  startState,
  stopClock,
  subDue,
  swapPlayers,
  addOvertime,
  addToCourt,
  cancelOvertime,
  openSpots,
  overtimeIsNext,
  moveOnCourt,
  spotsNow,
  takeOut,
  addFoul,
  foulsOf,
  FOUL_OUT,
  addPoints,
  baskets,
  lastBasket,
  playerPlusMinus,
  playerPoints,
  setScorer,
  undoLastBasket,
  addOppFoul,
  addTimeout,
  callTimeout,
  takeBackTimeout,
  timeoutsLeft,
  trackStints,
  applyRebalance,
  applyFlex,
  manualSub,
  nextFiveIds,
  pairsForFive,
  setNextFive,
  benchSideNow,
  canSetFlexMinutes,
  firstFlexShift,
  flexDone,
  flexIsNext,
  secondsToFlex,
  setFlexIds,
  setFlexMinutes,
  elapsedGameSec,
  teamFoulsOf,
  bonusOf,
  undoLast,
  type CourtSpot,
  type LiveState,
} from "@/lib/basketball-live";

/**
 * Basketball game display (/games/:id/display on a basketball team): a half
 * court with the five on the floor at the 1–5 spots, a running game clock,
 * sub alerts from the Bench Sheet rotation, and playing time counted from the
 * clock. Changes on the fly (swap, take out, put back, jump ahead, undo) keep
 * the rotation going from where the game actually is; see lib/basketball-live.ts.
 *
 * One screen on an iPad (`pad:`): the scoreboard on top, a bottom bar with the
 * pages (court, players and fouls, plays, more), and nothing scrolls.
 *
 * The live game is kept on this device (localStorage), so it survives a
 * reload or a dropped gym connection, and shared with other coaches' devices
 * (lib/use-live-sync.ts).
 */

const SPOT_LABEL: Record<CourtSpot, string> = { 1: "PG", 2: "SG", 3: "SF", 4: "PF", 5: "C" };
// Where each spot sits on the half-court drawing (viewBox 0 0 500 470, basket at the bottom).
const SPOT_XY: Record<CourtSpot, [number, number]> = {
  1: [250, 95],
  2: [405, 165],
  3: [95, 165],
  4: [355, 300],
  5: [170, 330],
};
const HEADS_UP_SEC = 30;
const SYNC_EVERY_MS = 30_000;
/** While a coach without access is asked which game to keep: how often their role is read again. */
const ACCESS_RECHECK_MS = 15_000;
/** When "Choose which game to keep first" was last said (not on every tap). */
let saidChooseFirst = 0;
const NO_SPOTS: DrawnSpot[] = [];
const RETRY_STATS_MS = 10_000;
/** After a refused save: how often the coach's role is read again. */
const ROLE_RECHECK_MS = 15_000;
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
/** Team data read after this came from the server, not from the copy the device kept. */
const APP_LOADED_AT = Date.now();

/**
 * Save this game's starters and playing time for the season stats. They're
 * kept on this device until the server has them (lib/basketball-stats-outbox.ts).
 */
function syncGameStats(gameId: number, s: LiveState) {
  const payload = gameStatsPayload(s);
  if (payload) void queueStats(gameId, payload);
}

/** Owed / on track / over, with how far off pace. */
function PaceChip({ pace }: { pace: { owedSec: number; status: "owed" | "on-track" | "over" } }) {
  const off = fmt(Math.abs(pace.owedSec));
  if (pace.status === "owed") {
    return <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">Owed {off}</span>;
  }
  if (pace.status === "over") {
    return <span className="whitespace-nowrap rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-900 dark:bg-sky-900/50 dark:text-sky-100">Over {off}</span>;
  }
  return <span className="whitespace-nowrap rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-900 dark:bg-green-900/50 dark:text-green-100">On track</span>;
}

function storageKey(gameId: number) {
  return `lineuplab:basketball-live:${gameId}`;
}
function loadState(gameId: number): LiveState | null {
  try {
    const raw = localStorage.getItem(storageKey(gameId));
    const parsed = raw ? (JSON.parse(raw) as LiveState) : null;
    // Games saved before position groups (version 1) can't be resumed.
    return parsed?.version === 2 ? parsed : null;
  } catch {
    return null;
  }
}
function saveState(gameId: number, state: LiveState | null) {
  try {
    if (state) localStorage.setItem(storageKey(gameId), JSON.stringify(state));
    else localStorage.removeItem(storageKey(gameId));
  } catch {
    // Private mode or storage full: the game still runs, it just won't survive a reload.
  }
}

/** A name's width, bold at the phone lists' size, in the page's own font (lib/court-lists). */
let measureCanvas: CanvasRenderingContext2D | null = null;
function nameWidth(name: string): number {
  if (typeof document === "undefined") return name.length * NAME_PX * 0.62;
  measureCanvas ??= document.createElement("canvas").getContext("2d");
  if (!measureCanvas) return name.length * NAME_PX * 0.62;
  measureCanvas.font = `700 ${NAME_PX}px ${getComputedStyle(document.body).fontFamily}`;
  return measureCanvas.measureText(name).width;
}

/** A short two-tone chime, no audio files needed. */
function chime(ctx: AudioContext | null, urgent: boolean) {
  if (!ctx) return;
  const notes = urgent ? [880, 660, 880] : [660];
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = "sine";
    const t = ctx.currentTime + i * 0.22;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  });
}

const fmt = (sec: number) => formatClock(Math.max(0, sec) / 60);
const joinNames = (names: string[]) => (names.length ? names.join(", ") : "—");

/** Drag handle + drop target for one player (court token or bench row). */
function usePlayerDnd(id: string) {
  const drag = useDraggable({ id: `player:${id}` });
  const drop = useDroppable({ id: `player:${id}` });
  const ref = (node: HTMLElement | null) => {
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  };
  // One press is one tap, however long the finger stays down (see useTileTap).
  const taps = useContext(TileTaps);
  const listeners = taps ? { ...drag.listeners, ...taps.touch(id, drag.listeners?.onTouchStart) } : drag.listeners;
  return { ref, attributes: drag.attributes, listeners, tap: (fallback: (id: string) => void) => (taps ? taps.click(id) : fallback(id)), isDragging: drag.isDragging, isOver: drop.isOver && !drag.isDragging };
}

/** A foul button gets louder as the player nears fouling out. */
const foulTone = (fouls: number) =>
  fouls >= FOUL_OUT
    ? "border-red-600 bg-red-600 text-white"
    : fouls === FOUL_OUT - 1
      ? "border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-200"
      : fouls === 3
        ? "border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200"
        : "hover:bg-muted";

function CourtToken({
  spot,
  id,
  name,
  selected,
  fouls = 0,
  minutes,
  onTap,
}: {
  spot: CourtSpot;
  id: string;
  name: string;
  selected: boolean;
  fouls?: number;
  minutes: string;
  onTap: (id: string) => void;
}) {
  const { ref, attributes, listeners, tap, isDragging, isOver } = usePlayerDnd(id);
  const [x, y] = SPOT_XY[spot];
  return (
    <button
      ref={ref}
      type="button"
      {...attributes}
      {...listeners}
      onClick={() => tap(onTap)}
      aria-label={`${spot} ${SPOT_LABEL[spot]}: ${name}. Drag onto a bench player to sub, or tap.`}
      className={`absolute flex -translate-x-1/2 -translate-y-1/2 touch-none select-none flex-col items-center ${isDragging ? "opacity-30" : ""}`}
      style={{ left: `${(x / 500) * 100}%`, top: `${((y + 14) / 470) * 100}%` }}
    >
      <span
        className={`flex h-[clamp(2.75rem,13.5cqw,5.5rem)] w-[clamp(2.75rem,13.5cqw,5.5rem)] flex-col items-center justify-center rounded-full border-4 leading-none shadow-md transition-transform ${
          selected ? "border-amber-700 bg-amber-400 text-black" : isOver ? "scale-110 border-amber-400 bg-primary text-primary-foreground" : "border-background bg-primary text-primary-foreground"
        }`}
      >
        <span className="font-display text-[clamp(1.1rem,5.4cqw,2.2rem)] font-bold">{spot}</span>
        <span className="text-[10px] font-semibold opacity-85">{SPOT_LABEL[spot]}</span>
      </span>
      {fouls >= 3 && (
        <span
          className={`absolute -right-2 -top-1 rounded-full px-1.5 py-0.5 text-xs font-bold shadow ${fouls >= FOUL_OUT - 1 ? "bg-red-600 text-white" : "bg-amber-400 text-black"}`}
          aria-label={`${fouls} fouls`}
        >
          {fouls}F
        </span>
      )}
      <span className="mt-1 max-w-[14rem] truncate rounded-md side:max-w-[7.5rem] border bg-background/95 px-2 py-0.5 text-[clamp(0.8rem,3.6cqw,1.4rem)] font-bold text-foreground shadow-sm">
        {name}
        <span className="ml-1.5 hidden font-mono text-[0.7em] font-normal tabular-nums text-muted-foreground pad:inline">{minutes}</span>
      </span>
    </button>
  );
}

function HalfCourt({
  spots,
  nameOf,
  selected,
  foulCount,
  minutesOf,
  onTap,
}: {
  spots: { spot: CourtSpot | null; id: string }[];
  nameOf: (id: string) => string;
  selected: string | null;
  foulCount: (id: string) => number;
  minutesOf: (id: string) => string;
  onTap: (id: string) => void;
}) {
  const placed = spots.filter((s): s is { spot: CourtSpot; id: string } => s.spot !== null);
  return (
    <div className="relative h-full w-full [container-type:inline-size]">
      <svg viewBox="0 0 500 470" className="h-full w-full" role="img" aria-label="Half court">
        <rect x="2" y="2" width="496" height="466" rx="6" className="fill-amber-100 stroke-amber-900/60 dark:fill-amber-950/40 dark:stroke-amber-200/40" strokeWidth="3" />
        {/* Paint, free-throw circle, three-point arc, hoop. Basket at the bottom. */}
        <g className="fill-none stroke-amber-900/60 dark:stroke-amber-200/40" strokeWidth="3">
          <rect x="190" y="280" width="120" height="188" />
          <circle cx="250" cy="280" r="60" />
          <path d="M 35 468 L 35 400 A 215 215 0 0 1 465 400 L 465 468" />
          <line x1="220" y1="430" x2="280" y2="430" />
          <circle cx="250" cy="415" r="11" />
          <path d="M 2 2 L 498 2" />
          <circle cx="250" cy="2" r="60" />
        </g>
      </svg>
      {placed.map(({ spot, id }) => (
        <CourtToken key={id} spot={spot} id={id} name={nameOf(id)} selected={selected === id} fouls={foulCount(id)} minutes={minutesOf(id)} onTap={onTap} />
      ))}
    </div>
  );
}

/**
 * Phones: one player in the game, as a row instead of a spot on a drawn court (AJ: "just a clickable who is in
 * the game"). Tap or drag it the same as the court's tokens.
 */
/**
 * A name in a small box on a phone: whole words on at most `lines` lines, never "…" (lib/fit-name). It steps
 * down through `sizes`; a team's name (`shorten`) then drops words from the end, with the whole name as a
 * tooltip and for screen readers. The element's width must come from the layout (flex-1 or w-full), not
 * from its text.
 */
function FitName({ text, sizes, className, lines = 2, shorten = true }: { text: string; sizes: number[]; className: string; lines?: number; shorten?: boolean }) {
  const [el, setEl] = useState<HTMLSpanElement | null>(null);
  const [fit, setFit] = useState<FitNameResult>({ px: sizes[0], shown: text, short: false });
  useLayoutEffect(() => {
    if (!el) return;
    const ctx = document.createElement("canvas").getContext("2d");
    const pick = () => {
      const width = el.getBoundingClientRect().width;
      if (!ctx) return;
      const cs = getComputedStyle(el);
      const upper = cs.textTransform === "uppercase";
      const measure = (t: string, px: number) => {
        ctx.font = `${cs.fontWeight} ${px}px ${cs.fontFamily}`;
        return ctx.measureText(upper ? t.toUpperCase() : t).width * 1.04;
      };
      const r = fitName({ text, width, sizes, lines, measure });
      const next = shorten || !r.short ? r : { px: sizes[sizes.length - 1], shown: text, short: false };
      setFit((f) => (f.px === next.px && f.shown === next.shown ? f : next));
    };
    pick();
    const ro = new ResizeObserver(pick);
    ro.observe(el);
    // Measured again once the display font is in: a first open measures with the stand-in font, which is wider.
    let gone = false;
    void document.fonts?.ready.then(() => { if (!gone) pick(); });
    document.fonts?.addEventListener("loadingdone", pick);
    return () => {
      gone = true;
      ro.disconnect();
      document.fonts?.removeEventListener("loadingdone", pick);
    };
  }, [el, text, sizes.join(","), lines, shorten]);
  return (
    <span ref={setEl} className={className} style={{ fontSize: fit.px }} title={fit.short ? text : undefined}>
      {fit.short ? (
        <>
          <span aria-hidden="true">{fit.shown}</span>
          <span className="sr-only">{text}</span>
        </>
      ) : (
        fit.shown
      )}
    </span>
  );
}

function InGameRow({
  id,
  spot,
  name,
  selected,
  fouls,
  minutes,
  onTap,
  labels = true,
  goingOut = false,
}: {
  /** Comes off at the next sub (the sub line may only give counts on a phone on its side). */
  goingOut?: boolean;
  id: string;
  spot: CourtSpot | null;
  /** "PG", "SG"… under the number, when the row is wide enough. */
  labels?: boolean;
  name: string;
  selected: boolean;
  fouls: number;
  minutes: string;
  onTap: (id: string) => void;
}) {
  const { ref, attributes, listeners, tap, isDragging, isOver } = usePlayerDnd(id);
  return (
    <li
      // The outline is a ring drawn inside, so the button fills the whole row (every pixel of it is the target).
      className={`flex min-h-0 overflow-hidden rounded-md ring-2 ring-inset ${isDragging ? "opacity-30" : ""} ${
        selected ? "bg-amber-300 text-black ring-amber-600" : isOver ? "bg-amber-50 ring-amber-400 dark:bg-amber-900/30" : "bg-primary/10 ring-primary/60"
      }`}
    >
      <button
        ref={ref}
        type="button"
        {...attributes}
        {...listeners}
        onClick={() => tap(onTap)}
        aria-label={`${spot ? `${spot} ${SPOT_LABEL[spot]}: ` : ""}${name}, in the game${goingOut ? ", next out" : ""}${fouls ? `, ${fouls} foul${fouls === 1 ? "" : "s"}` : ""}. Drag onto a bench player to sub, or tap.`}
        className="flex h-full min-w-0 flex-1 touch-none select-none items-center gap-1.5 px-1.5 text-left"
      >
        <span className={`flex shrink-0 ${labels ? "w-7" : "w-4"} flex-col items-center leading-none ${selected ? "" : "text-primary"}`}>
          <span className="font-display text-base font-bold">{spot ?? "–"}</span>
          {spot && labels && <span className="text-[0.6rem] font-semibold">{SPOT_LABEL[spot]}</span>}
        </span>
        {/* The whole name, never cut: the column is as wide as its longest name (lib/court-lists). */}
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="break-words text-[15px] font-bold">{name}</span>
          <span className={`flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${selected ? "" : "text-muted-foreground"}`}>
            {minutes}
            {goingOut && <ChevronsLeft className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />}
            {fouls > 0 && (
              <span
                className={`rounded px-1 font-sans text-[10px] font-bold leading-4 ${fouls >= FOUL_OUT - 1 ? "bg-red-600 text-white" : fouls >= 3 ? "bg-amber-400 text-black" : "bg-muted text-foreground"}`}
                aria-hidden="true"
              >
                {fouls}F
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function BenchRow({
  id,
  name,
  role,
  comingIn,
  selected,
  onTap,
  compact = false,
  minutes,
  status,
  pace,
}: {
  id: string;
  name: string;
  role: string;
  comingIn: boolean;
  selected: boolean;
  onTap: (id: string) => void;
  /** Phones: a small chip with minutes instead of a full row. */
  compact?: boolean;
  minutes?: string;
  status?: "owed" | "on-track" | "over";
  pace?: Parameters<typeof PaceChip>[0]["pace"];
}) {
  const { ref, attributes, listeners, tap, isDragging, isOver } = usePlayerDnd(id);
  return (
    <li
      // Phones: the outline is drawn inside (a ring), so the button is the row's full height.
      className={`flex min-h-0 items-center gap-2 overflow-hidden rounded-md ${compact ? "h-full px-2 ring-1 ring-inset" : "border px-2 py-0.5"} ${isDragging ? "opacity-30" : ""} ${
        selected
          ? "border-amber-500 bg-amber-100 ring-amber-500 dark:bg-amber-900/40"
          : isOver
            ? "border-amber-400 bg-amber-50 ring-amber-400 dark:bg-amber-900/30"
            : comingIn
              ? "border-primary/50 bg-primary/5 ring-primary/50"
              : "ring-border"
      }`}
    >
      <button
        ref={ref}
        type="button"
        {...attributes}
        {...listeners}
        onClick={() => tap(onTap)}
        aria-label={`${name} on the bench${comingIn ? ", next in" : ""}. Drag onto a player on the court to sub, or tap.`}
        className={`flex min-w-0 flex-1 touch-none select-none items-center gap-1 text-left ${compact ? "h-full" : "h-full min-h-9 gap-2"}`}
      >
        {!compact && <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        {!compact && <span className="w-5 text-xs font-bold text-muted-foreground">{role}</span>}
        {compact ? (
          // Phones: the whole name over the minutes; the column is as wide as its longest name (lib/court-lists).
          <span className="flex min-w-0 flex-1 flex-col items-start leading-tight">
            <span className="break-words text-[15px] font-bold">{name}</span>
            {/* Minutes, then » for whoever comes in next (on this line, so the name keeps the row's width). */}
            <span className="flex items-center gap-1">
              {minutes && (
                <span
                  className={`rounded px-0.5 font-mono text-[11px] tabular-nums ${
                    status === "owed" ? "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100" : status === "over" ? "text-sky-700 dark:text-sky-300" : "text-muted-foreground"
                  }`}
                >
                  {minutes}
                </span>
              )}
              {comingIn && <ChevronsRight className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Next in" />}
            </span>
          </span>
        ) : (
          <span className="flex-1 truncate text-lg font-semibold">{name}</span>
        )}
        {comingIn && !compact && <span className="whitespace-nowrap text-xs font-bold uppercase text-primary">Next in</span>}
        {!compact && minutes && <span className="font-mono text-sm tabular-nums">{minutes}</span>}
        {!compact && pace && <PaceChip pace={pace} />}
      </button>
    </li>
  );
}

/**
 * While dragging: drop a player here to take them out of the game. Otherwise a
 * one-line hint at the same height, so nothing moves when a drag starts.
 * `bar` (buttons for the player you tapped) takes its place; on phones it sits
 * just above the bottom bar, so it's on screen however far you've scrolled.
 */
function OutZone({ active, hint, bar }: { active: boolean; hint: React.ReactNode; bar?: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "out" });
  return (
    <div
      ref={setNodeRef}
      className={`flex h-10 pad:h-12 low:h-9 shrink-0 items-center justify-center gap-2 rounded-md px-2 text-center text-sm leading-tight ${
        active
          ? `border-2 border-dashed font-bold ${isOver ? "border-destructive bg-destructive/10 text-destructive" : "border-muted-foreground/40 text-muted-foreground"}`
          : "text-muted-foreground"
      }`}
    >
      {active ? <><UserMinus className="h-5 w-5" /> Drop here to take out of the game</> : bar ? (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+var(--court-nav-pad,env(safe-area-inset-bottom)))] phone:bottom-[calc(3.5rem+var(--court-nav-pad,env(safe-area-inset-bottom))+var(--court-alerts-h,0px))] z-20 flex h-14 items-center gap-2 border-t bg-background px-2 pad:static pad:h-full pad:w-full pad:border-0 pad:bg-transparent pad:px-0">{bar}</div>
      ) : hint}
    </div>
  );
}

/**
 * Phones: while a player is dragged, a "take out of the game" drop zone over the scoreboard; while a player in
 * the game is tapped, their buttons in the same place. It covers the scoreboard for that moment only and never
 * takes room from the lists, so nothing under the finger moves when a drag or a tap starts.
 */
function PhoneOutZone({ active, bar }: { active: boolean; bar: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "out", disabled: !active });
  if (!active && !bar) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-30 border-b bg-background px-2 pb-2 shadow-md" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.5rem)" }}>
      {active ? (
        <div
          ref={setNodeRef}
          className={`flex h-14 items-center justify-center gap-2 rounded-md border-2 border-dashed text-sm font-bold ${
            isOver ? "border-destructive bg-destructive/10 text-destructive" : "border-muted-foreground/40 text-muted-foreground"
          }`}
        >
          <UserMinus className="h-5 w-5" /> Drop here to take out of the game
        </div>
      ) : (
        <div className="flex h-14 items-center gap-2">{bar}</div>
      )}
    </div>
  );
}

/** A big button on the More page. */
function MoreTile({ icon, title, text, onClick, state, danger }: { icon: React.ReactNode; title: string; text: string; onClick?: () => void; state?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={state}
      className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-lg border-2 px-3 py-2 text-left hover:bg-muted pad:h-full pad:min-h-0 pad:px-4"
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${danger ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-tight pad:text-lg">{title}</span>
        <span className="block text-sm leading-snug text-muted-foreground">{text}</span>
      </span>
      {state !== undefined && (
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${state ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{state ? "On" : "Off"}</span>
      )}
    </button>
  );
}

export default function BasketballCourtDisplay({ framed = false }: { /** Already in the iPad view. */ framed?: boolean }) {
  const [, params] = useRoute("/games/:id/display");
  const gameId = parseInt(params?.id ?? "0");
  useHeartbeat();
  const confirm = useConfirm();
  // The game's own team, and whether it's the one active on this coach's account (lib/game-team). The active
  // team is one setting for every device: switched on a phone, it changes under this page. Off the game's team,
  // the team's data isn't read again (it would be the other team's: its roster, its name), saves are refused
  // here and kept on the device, and the bar says why.
  const { data: gameTeam } = useGameTeam(gameId);
  const { data: activeNow } = useTeamContext();
  const standing: TeamStanding = teamStanding(gameTeam, activeNow?.activeOwnerUserId);
  const offTeam = standing === "other-team" || standing === "left-team";
  const settingsNow = useTeamSettings();
  // Off the game's team, the active team's settings are another team's: the header uses the game's team's names.
  const { teamShortName, teamName } = headerNames({
    gameId,
    gameTeam,
    offTeam,
    settings: { teamShortName: settingsNow.teamShortName ?? "", teamName: settingsNow.teamName ?? "" },
    store: typeof localStorage === "undefined" ? null : localStorage,
  });
  const { data: game } = useGetGame(gameId, { query: { enabled: !!gameId && !offTeam, queryKey: getGetGameQueryKey(gameId) } });
  const { data: setup, isLoading: setupLoading } = useQuery({ queryKey: BASKETBALL_SETUP_KEY, queryFn: fetchBasketballSetup, select: normalizeSetup, enabled: !offTeam });
  // Season minutes (before this game) nudge each player's target for today.
  const { data: season } = useQuery({
    queryKey: BASKETBALL_SEASON_KEY,
    queryFn: fetchBasketballSeason,
    select: normalizeSeason,
    staleTime: 5 * 60_000,
    enabled: !offTeam,
  });
  const { data: savedStats } = useQuery({
    queryKey: ["basketball-game-stats", gameId],
    enabled: !!gameId && !offTeam,
    queryFn: async (): Promise<{ players: { playerId: number; seconds: number }[] }> => {
      const r = await fetch(`${BASE}/api/basketball-games/${gameId}/stats`);
      if (!r.ok) throw new Error(`GET /api/basketball-games/${gameId}/stats failed (${r.status})`);
      return r.json();
    },
    staleTime: Infinity,
  });
  const [saved, setStateRaw] = useState<LiveState | null>(() => (gameId ? loadState(gameId) : null));
  const { data: gameLineup, isLoading: lineupLoading } = useQuery({
    queryKey: gameLineupKey(gameId),
    enabled: !!gameId && !offTeam,
    queryFn: () => fetchGameLineup(gameId),
    select: normalizeLineup,
    staleTime: 0, // it may have just been changed on another device
    // Left open before the game, keep up with Set Lineup.
    refetchInterval: !saved || saved.phase === "pregame" || startedWithoutPlay(saved) ? 15_000 : false,
  });
  const isLoading = setupLoading || lineupLoading;


  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // The foul just given (or taken back) on Court, shown until the next tap.
  const [foulNote, setFoulNote] = useState<{ id: string; by: 1 | -1; at: number; cameIn: string[] } | null>(null);
  // Our basket just scored: ask who made it, for a little while. `at` and `half` make sure it's still that basket.
  const [scoreNote, setScoreNote] = useState<{ id: number; at: number; half: number; shownAt: number; picked: boolean } | null>(null);
  // When Undo was last tapped, and a scorer last picked: a second tap that soon is the same tap (see `soon`).
  const lastUndo = useRef(0);
  const lastPick = useRef(0);
  // Shows the Undo tap counted while further taps are ignored.
  const [undoFlash, setUndoFlash] = useState(false);
  // The pop-up starts below the scoreboard, so the score, clock and Undo stay usable.
  const headerRef = useRef<HTMLElement | null>(null);
  const [popupTop, setPopupTop] = useState(0);
  useEffect(() => {
    if (!scoreNote || scoreNote.picked) return;
    // Again on any scroll or header change, so the dimmed area always starts right under it.
    // A phone on its side has almost no room under the scoreboard: then it covers the whole screen.
    const measure = () => {
      const bottom = Math.max(0, headerRef.current?.getBoundingClientRect().bottom ?? 0);
      setPopupTop(window.innerHeight - bottom < 200 ? 0 : bottom);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (headerRef.current) ro.observe(headerRef.current);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, { capture: true });
    };
  }, [scoreNote]);
  // With the clock stopped nothing else redraws, so wake up to clear it.
  useEffect(() => {
    if (!scoreNote) return;
    const t = setTimeout(() => setNow(Date.now()), (scoreNote.picked ? 8_000 : 20_000) + 100);
    return () => clearTimeout(t);
  }, [scoreNote]);
  // The bottom bar: which page is open under the score, clock and sub alert.
  const [page, setPageRaw] = useState<CourtPage>("court");
  const setPage = (next: CourtPage) => {
    setPageRaw(next);
    setSelected(null);
    setFoulNote(null);
    if (!toTop()) window.scrollTo(0, 0);
  };
  const pad = useMedia(PAD);
  // A phone on its side: the scoreboard is one short row, so the court keeps most of the screen.
  const flat = useMedia(FLAT) && !pad;
  // Phones on their side at least this wide have room for the words "Fouls" and "+ Foul" beside a team's name.
  const wideFlat = useMedia("(min-width: 760px)");
  // An upright phone with a short screen (360x640 and the like): a tighter scoreboard, so the lists keep their room.
  const shortScreen = useMedia("(max-height: 700px)");
  const tight = shortScreen && !pad && !flat;
  // Phones: the Court page's box, to choose one or two bench columns.
  const [courtMain, setCourtMain] = useState<HTMLElement | null>(null);
  const [courtBox, setCourtBox] = useState({ w: 0, h: 0 });
  // Phones: which page of the bench is showing (lib/court-lists pages it rather than shrinking it).
  const [benchPage, setBenchPage] = useState(0);
  useLayoutEffect(() => {
    if (!courtMain || pad) return;
    const ro = new ResizeObserver(() => {
      const r = courtMain.getBoundingClientRect();
      setCourtBox((b) => (b.w === Math.round(r.width) && b.h === Math.round(r.height) ? b : { w: Math.round(r.width), h: Math.round(r.height) }));
    });
    ro.observe(courtMain);
    return () => ro.disconnect();
  }, [courtMain, pad]);
  // Phones: the page scrolls in its own box under the alerts slot (components/basketball/court-alerts.tsx), so a
  // message is never over anything at any scroll position.
  const [alertsSlot, setAlertsSlot] = useState<HTMLDivElement | null>(null);
  const [scrollBox, setScrollBox] = useState<HTMLDivElement | null>(null);
  const [scrollGap, setScrollGap] = useState<HTMLDivElement | null>(null);
  // A phone (either way up): the slot goes under the scroll box, above the tabs. At the top, a message would have to
  // either push the team names out of sight or move the page under the coach's finger.
  const phone = useMedia(PHONE);
  const toTop = useSteadyScroll(alertsSlot, scrollBox, scrollGap, !pad, phone);
  // There the selected player's bar and the other coach's notice sit above the message row, not over it
  // (--court-alerts-h).
  useLayoutEffect(() => {
    const root = alertsSlot?.parentElement;
    if (!phone || !alertsSlot || !root) return;
    // How far they rise: the row, which sits right on the tabs. Nothing without a message.
    const ro = new ResizeObserver(() => {
      const h = alertsSlot.getBoundingClientRect().height;
      root.style.setProperty("--court-alerts-h", h > 0 ? `${h}px` : "0px");
    });
    ro.observe(alertsSlot);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--court-alerts-h");
    };
  }, [phone, alertsSlot]);
  const [pillsHost, setPillsHost] = useState<HTMLDivElement | null>(null);
  // Arrow keys and Page Down scroll the focused element's scroll box: with nothing focused, that's this one.
  useEffect(() => {
    if (!pad && document.activeElement === document.body) scrollBox?.focus({ preventScroll: true });
  });
  const landscape = useMedia("(orientation: landscape)");
  // An iPad showing the phone layout: Safari zoomed in, or sharing the screen.
  const [tooSmallHidden, setTooSmallHidden] = useState(false);
  const squeezedPad = !pad && !tooSmallHidden && navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) >= 700;
  useWakeLock();
  const [rebalanceOpen, setRebalanceOpen] = useState(false);
  // Picking who finishes the game (the flex at the end).
  const [flexOpen, setFlexOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [overtimeOpen, setOvertimeOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // Timeouts: asking who called it, or fixing the count and the rule.
  const [timeoutOpen, setTimeoutOpen] = useState<"who" | "edit" | null>(null);
  // Which side our bench is on (Plays). Kept here too so it can be set before tip-off.
  const [benchLocal, setBenchLocal] = useState<"left" | "right" | null>(() => {
    try {
      const v = localStorage.getItem(`lineuplab:bench-side:${gameId}`);
      return v === "left" || v === "right" ? v : null;
    } catch {
      return null;
    }
  });
  const qc = useQueryClient();
  const { toast } = useToast();
  // This page sits outside the app frame, so it names the browser tab itself.
  useEffect(() => {
    document.title = game?.opponent ? `Court Display · vs ${game.opponent} · Lineup Lab` : "Court Display · Lineup Lab";
  }, [game?.opponent]);
  // Same feel as the baseball lineup grid: a mouse drag starts after 5px; on
  // touch, press and hold briefly so normal scrolling still works.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );
  const [editingClock, setEditingClock] = useState(false);
  // Another device pressed Reset game while this one had the game open.
  const [resetElsewhere, setResetElsewhere] = useState<{ unsent: boolean; started?: boolean } | null>(null);
  // How far the clock buttons move it: 1 second, or bigger chunks.
  const [clockStep, setClockStep] = useState<1 | 10 | 60>(1);
  const [clockInput, setClockInput] = useState("");
  const [alertsOn, setAlertsOn] = useState(true);
  const [dark, setDark] = useCourtDark();
  const audio = useRef<AudioContext | null>(null);

  // Second-coach mode: the live game is shared with other coaches' devices.
  const { data: teamCtx, isLoading: teamLoading, dataUpdatedAt: teamReadAt, refetch: refetchTeam, fetchStatus: teamFetch, error: teamError, failureReason: teamFailure } = useTeamContext();
  // The role is the active team's. Off the game's team it says nothing about this game: keep the one it had.
  const roleCanWrite = usePermission().can("partial");
  const canWriteOnTeam = useRef(roleCanWrite);
  if (!offTeam) canWriteOnTeam.current = roleCanWrite;
  const canWrite = offTeam ? canWriteOnTeam.current : roleCanWrite;
  const { userId: signedInAs, refresh: refreshSignIn } = useAuth();
  // Read when a change is made, not when setState was created (permissions load after the first render).
  const canWriteRef = useRef(canWrite);
  canWriteRef.current = canWrite;
  const stateRef = useRef<LiveState | null>(saved);
  const namesRef = useRef<(id: string) => string>((id) => id);
  const sync = useLiveSync({
    gameId,
    myName: teamCtx?.currentUser?.displayName ?? null,
    canWrite,
    applyRemote: (remote) => {
      stateRef.current = remote;
      setStateRaw(remote);
      saveState(gameId, remote);
    },
    // A sub change from the game page: put back only that change, on top of the game here (lib/basketball-live-edit.ts).
    putBack: (replaced, by) => putBackReplaced(stateRef.current, replaced, by, Date.now()),
    // After a reload: a change kept here that never reached the server (offline, or the game was deleted) is sent.
    localState: () => stateRef.current,
    // Reset on another device: this screen goes back to before the start too (and takes the new game, if any).
    onReset: (info) => {
      stateRef.current = null;
      setStateRaw(null);
      saveState(gameId, null);
      clearPendingStats(gameId);
      setResetElsewhere(info);
    },
    standing,
    // "Not found" may be the active team changing, not the game being deleted: read both again and say.
    recheckTeam: async () => {
      await qc.refetchQueries({ queryKey: gameTeamKey(gameId) });
      await qc.refetchQueries({ queryKey: teamContextQueryKey });
      return teamStanding(qc.getQueryData<GameTeam>(gameTeamKey(gameId)), qc.getQueryData<TeamContext>(teamContextQueryKey)?.activeOwnerUserId);
    },
  });
  // Off the game's team: look now and then whether it's active again (switched back on another device), or
  // whether the coach was taken off it meanwhile.
  useEffect(() => {
    if (!offTeam) return;
    const again = setInterval(() => {
      void qc.refetchQueries({ queryKey: gameTeamKey(gameId) });
      void qc.refetchQueries({ queryKey: teamContextQueryKey });
    }, ROLE_RECHECK_MS);
    return () => clearInterval(again);
  }, [offTeam, qc, gameId]);
  const switchTeam = useSwitchTeam();

  // A coach who can't save here (read-only, or uploads only) watches the game another device runs: the bar says
  // so, and nothing they press changes the game on their own screen (lib/court-cant-save.ts). Before, their taps
  // ran a whole game that was never sent anywhere, with nothing saying so.
  // The first 401 counts (failureReason is set as soon as a try fails; error only after the last try), and it
  // is kept: replacing a stuck request, or a cancelled retry, must not forget it. Only the role arriving ends it.
  const saw401 = useRef(false);
  if (statusOf(teamFailure) === 401 || statusOf(teamError) === 401) saw401.current = true;
  if (teamCtx && !teamFailure && !teamError) saw401.current = false;
  const saveFacts = {
    canWrite,
    loading: teamLoading || !teamCtx,
    ownData: !!teamCtx && !!signedInAs && teamCtx.userId === signedInAs,
    signedOut: saw401.current,
  };
  const cantSave = cantSaveHere(saveFacts);
  // The role may be the copy this device kept from last time: ask the server once, in case they've been raised since.
  const askAgain = shouldAskAgain({ ...saveFacts, fresh: teamReadAt >= APP_LOADED_AT });
  const askedAgain = useRef(false);
  useEffect(() => {
    if (!askAgain || askedAgain.current) return;
    askedAgain.current = true;
    void refetchTeam();
  }, [askAgain, refetchTeam]);
  // The server refused a save (the game or its playing time): the role this page holds is out of date, so read it again.
  const refusedWhy = sync.refused?.why;
  // ...and keep asking while the refusal shows: the head coach may give the role back, and the app otherwise
  // re-reads it only when the tab is hidden and shown again.
  useEffect(() => {
    if (refusedWhy !== "no-access") return;
    void refetchTeam();
    const again = setInterval(() => void refetchTeam(), ROLE_RECHECK_MS);
    return () => clearInterval(again);
  }, [refusedWhy, refetchTeam]);
  useEffect(() => {
    const again = () => void refetchTeam();
    window.addEventListener(SAVE_REFUSED_EVENT, again);
    return () => window.removeEventListener(SAVE_REFUSED_EVENT, again);
  }, [refetchTeam]);
  // Not known yet whether this coach can save (nothing kept on the device, and the server hasn't answered):
  // Start is off meanwhile. The team request gives up after a few tries, so keep asking for as long as the
  // page is open, and say so once it has lasted a moment.
  // A request that failed is tried again by the app only while the window has focus; without it the request
  // sits "paused" for good (until the tab is left and shown again), which is what left Start dead. So: leave a
  // request that is really out alone, and replace a paused or finished one with a new one.
  const teamFetchRef = useRef({ status: teamFetch, since: Date.now() });
  if (teamFetchRef.current.status !== teamFetch) teamFetchRef.current = { status: teamFetch, since: Date.now() };
  const askRole = useCallback(
    (force = false) => {
      // The server said nobody is signed in: asking again can't help (and replacing the request would discard
      // that answer). The sign-in page is next.
      if (saw401.current) return;
      const { status, since } = teamFetchRef.current;
      // A request that has been "out" longer than any real one is not trusted either.
      if (status === "fetching" && !force && Date.now() - since < ROLE_ASK_STUCK_MS) return;
      if (status === "idle") return void refetchTeam();
      // A paused (or stuck) request with nothing loaded yet is not replaced by asking again: drop it first.
      void qc.cancelQueries({ queryKey: TEAM_KEY }).then(() => refetchTeam());
    },
    [refetchTeam, qc],
  );
  const checkingAccess = accessUnknown(saveFacts);
  // The sign-in ended before the role was known: stop asking, and have the app look at the sign-in once. When the
  // server says nobody is signed in, the app's own sign-in page opens and brings the coach back here after.
  const signedOut = signedOutHere(saveFacts);
  // "Sign in" does what the app's own signed-out redirect does: save this court display to come back to, look at
  // the sign-in again, then open the sign-in page. Before, it was a plain link: the app still thought the coach
  // was signed in, so the sign-in page sent them on to "/", with no way back.
  const [here, goTo] = useLocation();
  const goSignIn = useCallback(async () => {
    rememberReturnUrl(here);
    await refreshSignIn().catch(() => undefined);
    goTo("/sign-in");
  }, [here, goTo, refreshSignIn]);
  const lookedAtSignIn = useRef(false);
  useEffect(() => {
    if (!signedOut || lookedAtSignIn.current) return;
    lookedAtSignIn.current = true;
    void refreshSignIn();
  }, [signedOut, refreshSignIn]);
  const [saysChecking, setSaysChecking] = useState(false);
  useEffect(() => {
    if (!checkingAccess) return void setSaysChecking(false);
    const say = setTimeout(() => setSaysChecking(true), CHECKING_NOTE_AFTER_MS);
    const again = setInterval(() => askRole(), ROLE_ASK_MS);
    return () => {
      clearTimeout(say);
      clearInterval(again);
    };
  }, [checkingAccess, askRole]);
  // The "can't save" bar clears by itself when the head coach gives access: the app otherwise reads the role
  // again only when the tab is hidden and shown, so the bar stayed and presses were refused until a reload.
  useEffect(() => {
    if (!cantSave) return;
    const again = setInterval(() => askRole(), CANT_SAVE_RECHECK_MS);
    return () => clearInterval(again);
  }, [cantSave, askRole]);
  const cantSaveRef = useRef(cantSave);
  cantSaveRef.current = cantSave;
  // "Which game?" is open: until the coach answers, nothing of this device's goes up, playing time included
  // (it belongs to the game the coach hasn't chosen yet).
  const lateAskRef = useRef(false);
  lateAskRef.current = !!sync.choice;
  // The same hold for the app's own sends (the one on reconnect), set while asked.
  // Lifted when the coach answers, or once the page has looked and nothing is asked (so a reload with the
  // question still due doesn't let them go first).
  const asked = !!sync.choice;
  const wasAsked = useRef(false);
  useEffect(() => {
    if (asked) holdStats(gameId, true);
    else if (wasAsked.current || sync.ready) holdStats(gameId, false);
    wasAsked.current = asked;
  }, [asked, sync.ready, gameId]);
  const saidCantSave = useRef(0);

  const setState = useCallback(
    (raw: LiveState | null) => {
      if (cantSaveRef.current) {
        // Say why the tap did nothing, but not on every tap.
        if (Date.now() - saidCantSave.current > 4000) {
          saidCantSave.current = Date.now();
          toast({ title: "Not changed", description: CANT_SAVE_NOTE });
        }
        return;
      }
      // Note who went on or off (for the rebalance limits).
      const next = raw ? trackStints(raw) : raw;
      // "Which game to keep" is unanswered: a tap must not answer it. Before, any change made with the question
      // up counted as "Keep this one", so one stray +1 put this device's game over the other devices'.
      if (raw && sync.asking()) {
        if (Date.now() - saidChooseFirst > 4000) {
          saidChooseFirst = Date.now();
          toast({ title: "Not changed", description: "Choose which game to keep first." });
        }
        return;
      }
      const prev = stateRef.current;
      stateRef.current = next;
      setStateRaw(next);
      saveState(gameId, next);
      if (next) {
        // View-only coaches follow along; a game already waiting here was recorded by someone who can save.
        if (canWriteRef.current || hasPendingStats(gameId)) syncGameStats(gameId, next);
        // Starting the clock here makes this the clock device.
        const startedClock = !!prev && prev.runningSince === null && next.runningSince !== null;
        sync.push(next, describeChange(prev, next, namesRef.current, game?.opponent ?? "them"), { takeClock: startedClock || !prev });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameId, sync.push, game?.opponent],
  );

  // A coach who can't save was asked which game to keep, or kept theirs "here": once the head coach gives them
  // access the question must come back (so the game can be sent) without the page being reopened. The app
  // re-reads a coach's role only when the tab is hidden and shown, so ask every 15 seconds while this lasts.
  const [keptHere, setKeptHere] = useState(false);
  const waitingForAccess = !canWrite && (!!sync.choice || keptHere);
  useEffect(() => {
    if (!waitingForAccess) return;
    const again = setInterval(() => void qc.invalidateQueries({ queryKey: teamContextQueryKey }), ACCESS_RECHECK_MS);
    return () => clearInterval(again);
  }, [waitingForAccess, qc]);
  useEffect(() => {
    if (canWrite) setKeptHere(false);
  }, [canWrite]);

  // Until the game starts, the plan follows this game's lineup (game page →
  // Set Lineup), or the Bench Sheet if it doesn't have one.
  // Subs at a time comes from the game's lineup (or the team default). When
  // the team asks each game and this game has no lineup yet, send the coach
  // to Set Lineup first.
  const needsLineup = !!setup && gameLineup === null && setup.defaultSubSize === null;
  const pregame = useMemo(() => {
    if (!setup || gameLineup === undefined) return null;
    return { ...startState(gameRotationInput(setup, gameLineup)), ...(benchLocal ? { benchSide: benchLocal } : {}) };
  }, [setup, gameLineup, benchLocal]);
  const state = useMemo(() => withLatestLineup(saved, pregame), [saved, pregame]);
  const newLineup = useMemo(() => newLineupOffer(saved, pregame), [saved, pregame]);
  const base = state ?? pregame;
  const view = base ? settle(base, now) : null;

  // Tick twice a second while the clock runs; save progress every few seconds.
  useEffect(() => {
    if (!state?.runningSince) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    const persist = setInterval(() => saveState(gameId, settle(state, Date.now())), 5000);
    const sync = setInterval(() => {
      if (lateAskRef.current) return;
      if (canWrite || hasPendingStats(gameId)) syncGameStats(gameId, settle(state, Date.now()));
    }, SYNC_EVERY_MS);
    return () => {
      clearInterval(tick);
      clearInterval(persist);
      clearInterval(sync);
    };
  }, [state, gameId, canWrite]);
  // Keep trying to send totals that didn't go through, even with the clock stopped.
  useEffect(() => {
    const retry = setInterval(() => {
      // Not while the coach is being asked whose game stands: this device's playing time goes with its game.
      if (lateAskRef.current) return;
      if (hasPendingStats(gameId)) void sendPendingStats(gameId).catch(() => undefined);
    }, RETRY_STATS_MS);
    return () => clearInterval(retry);
  }, [gameId]);
  // When the clock hits zero (halftime / final), store the settled state.
  const endSavedFor = useRef<LiveState | null>(null);
  useEffect(() => {
    if (!state || !view) return;
    // Waits for the first read of the server, an open "which game?", and a coach who can save (lib/period-end).
    const step = periodEndStep({
      ready: sync.ready,
      asked: !!sync.choice,
      cantSave,
      clockOwner: sync.clockOwner,
      maySaveStats: canWrite || hasPendingStats(gameId),
      statePhase: state.phase,
      viewPhase: view.phase,
      finalStatsSaved: endSavedFor.current === state,
    });
    if (step === "record") return setState(view);
    // Another display: at the final, save the minutes now (once), not at the next 30-second save, or never if the clock device has gone.
    if (step === "save-final-stats") {
      endSavedFor.current = state;
      syncGameStats(gameId, view);
    }
  }, [state, view, setState, sync.ready, sync.clockOwner, sync.choice, canWrite, gameId, cantSave]);

  // The five at their spots: what the game says right now, every time the page draws (lib/basketball-court-drawing).
  // It must not wait for "who's on court" or "the coach moved someone" to change: a device opening late draws the
  // lineup from before tip-off first, and the game that then arrives can have the same five standing elsewhere.
  const previousSpots = useRef<Map<string, CourtSpot> | null>(null);
  const lastDrawn = useRef<DrawnSpot[] | null>(null);
  const spots = view ? drawnSpots(view, previousSpots.current, lastDrawn.current) : NO_SPOTS;
  if (view && spots !== lastDrawn.current) {
    lastDrawn.current = spots;
    previousSpots.current = spotsById(spots);
  }

  // First names (plus an initial when two match): quick to read and fits a phone.
  const roster = view?.players;
  const jerseyOf = useCallback((id: string) => setup?.players.find((x) => String(x.id) === id)?.number ?? null, [setup]);
  const shortName = useMemo(() => shortNames(roster ?? [], jerseyOf), [roster, jerseyOf]);
  const nameOf = useCallback((id: string) => shortName.get(id) ?? id, [shortName]);
  namesRef.current = nameOf;
  // Another device runs the clock: its controls are read-only here. Before the
  // game nobody does (setting up on a computer mustn't lock the iPad): whoever starts it.
  const clockLocked = !sync.clockOwner && view?.phase !== "pregame";
  const sortNames = (ids: string[]) => ids.map(nameOf).sort((a, b) => a.localeCompare(b));

  const due = view ? subDue(view) : false;
  const upcoming = view ? nextSub(view) : { in: [], out: [] };
  // The coach's own five for the next sub, if they set one.
  const mine = view ? nextFiveIds(view) : null;
  // 1–2 at a time, or the coach paired them: say who goes in for whom. 3–5: lead with who comes out.
  const pairs = view ? nextSubPairs(view) : [];
  const paired = upcoming.in.length > 0 && (upcoming.in.length <= 2 || mine !== null);
  const subWhat = () =>
    paired ? (
      <span className="font-semibold">
        {pairs.map((p, i) => (
          <span key={p.in}>
            {i > 0 && <span className="mx-2 font-normal">·</span>}
            {nameOf(p.in)} <span className="font-normal">in for</span> {nameOf(p.out)}
          </span>
        ))}
      </span>
    ) : upcoming.in.length >= 5 ? (
      <span className="font-semibold">All five change. In: {joinNames(sortNames(upcoming.in))}</span>
    ) : (
      <>
        <span className="font-semibold">Stays on: {joinNames(sortNames(onCourtIds(view!).filter((id) => !upcoming.out.includes(id)))) || "nobody"}</span>
        <span className="mx-2 font-normal">·</span>
        <span>Out: {joinNames(sortNames(upcoming.out))}</span>
        <span className="ml-2 text-sm opacity-80">(in: {joinNames(sortNames(upcoming.in))})</span>
      </>
    );
  // A phone on its side has room for one line here: the names when they fit, else how many go in and out
  // (the Court tab's lists mark who: » coming in, « going out).
  const subWords = () =>
    paired
      ? pairs.map((p) => `${nameOf(p.in)} in for ${nameOf(p.out)}`).join(" · ")
      : upcoming.in.length >= 5
        ? `All five change. In: ${joinNames(sortNames(upcoming.in))}`
        : `Stays on: ${joinNames(sortNames(onCourtIds(view!).filter((id) => !upcoming.out.includes(id))))} · Out: ${joinNames(sortNames(upcoming.out))} (in: ${joinNames(sortNames(upcoming.in))})`;
  const subLine = (lead: string) => {
    if (pad || typeof window === "undefined") return subWhat();
    // Sideways: one line beside the buttons. Upright: two lines beside "Sub now" and Undo.
    // Upright with "changed from the plan": the words get a line of their own, the buttons the next.
    const room = flat
      ? window.innerWidth - 230 - (view?.offPlan && !due ? (window.innerWidth >= 760 ? 150 : 90) : 0)
      : view?.offPlan && !due
        ? window.innerWidth - 34
        : 2 * (window.innerWidth - 24 - (due ? 190 : 150)) - 40;
    if (nameWidth(`${lead} ${subWords()}`) * (14 / NAME_PX) <= room) return subWhat();
    return <span className="font-semibold">{upcoming.in.length} in, {upcoming.out.length} out</span>;
  };
  const toNext = view ? secondsToNextSub(view) : null;
  const shift = view ? currentShift(view) : 0;
  const flex = view ? view.phase === "live" && isFlexShift(view, shift) : false;
  // The flex at the end: how long until it, and whether the coach still has to pick who's in.
  const toFlex = view ? secondsToFlex(view) : null;
  const hasFlex = view ? firstFlexShift(view) !== null : false;
  const flexIn = view ? flexDone(view) : false;
  const flexPicked = !!view?.flexIds?.length;
  const flexNext = view ? flexIsNext(view) : false;
  const pickFlexSoon = hasFlex && !flexIn && !flexPicked && toFlex !== null && toFlex <= 120 && view?.runningSince != null;
  const headsUp = !due && toNext !== null && toNext <= HEADS_UP_SEC && view?.runningSince != null && upcoming.in.length > 0;

  // Alerts: a chime + vibration (and a system notification if the screen is
  // hidden) once when a sub comes due, and a softer one 30 seconds before.
  const alerted = useRef<string>("");
  useEffect(() => {
    if (!view || !alertsOn) return;
    const key = due ? `due:${view.half}:${shift}:${view.subsMade}` : headsUp ? `soon:${view.half}:${shift}` : pickFlexSoon ? "pick-flex" : "";
    if (!key || alerted.current === key) return;
    alerted.current = key;
    chime(audio.current, due);
    try {
      navigator.vibrate?.(due ? [300, 150, 300] : 150);
    } catch {
      // not supported
    }
    if (due && typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
      try {
        new Notification("Sub now", {
          body: paired
            ? pairs.map((p) => `${nameOf(p.in)} in for ${nameOf(p.out)}`).join("\n")
            : `Out: ${sortNames(upcoming.out).join(", ")}\nIn: ${sortNames(upcoming.in).join(", ")}`,
        });
      } catch {
        // some browsers only allow notifications from a service worker
      }
    }
  });

  const enableAlerts = async () => {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
    } catch {
      audio.current = null;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    }
    setAlertsOn(true);
  };

  const act = (fn: (s: LiveState, t: number) => LiveState) => {
    if (!view) return;
    const t = Date.now();
    setNow(t);
    setState(fn(state ?? view, t));
    setSelected(null);
    setFoulNote(null);
  };

  // Whoever goes in gets the spot on the drawing of the player they go in for.
  const takeSpots = (chosen: { in: string; out: string }[]) => {
    const map = previousSpots.current;
    // Not while "which game?" is open: the change itself will be refused, so the drawing mustn't move either.
    if (!map || sync.asking()) return;
    for (const p of chosen) {
      const [a, b] = [map.get(p.in), map.get(p.out)];
      map.delete(p.in);
      map.delete(p.out);
      if (b) map.set(p.in, b);
      if (a) map.set(p.out, a);
    }
  };
  const subMade = () => {
    // Also once the coach has moved someone: the plan's usual spots don't fit anymore.
    if (mine || (view && spotsNow(view))) takeSpots(pairs);
    act(makeSub);
  };
  // Both on court: they trade spots on the floor and the subs stay the same.
  const moveTo = (id: string, spot: CourtSpot) => act((s, t) => moveOnCourt(s, t, spots, id, spot));
  const swap = (a: string, b: string) => {
    const spotOf = (id: string) => spots.find((x) => x.id === id)?.spot;
    const to = spotOf(b);
    if (spotOf(a) && to) return moveTo(a, to);
    takeSpots([{ in: a, out: b }]);
    act((s, t) => swapPlayers(s, t, a, b));
  };

  // Drop a player on another to swap them (bench ↔ court, or across groups),
  // or on the out-of-game area to take them out.
  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    setDragging(null);
    const from = String(active.id).replace(/^player:/, "");
    // A finger that rested on a player and lifted without going anywhere: a tap, not a drag.
    if (taps.dragEndWasTap(from, delta)) return;
    setSelected(null);
    if (!over) return;
    if (over.id === "out") return act((s, t) => takeOut(s, t, from));
    const to = String(over.id).replace(/^player:/, "");
    if (to !== from) swap(from, to);
  };

  const tapPlayer = (id: string) => {
    setFoulNote(null);
    if (!selected) return setSelected(id);
    if (selected === id) return setSelected(null);
    swap(selected, id);
  };
  const taps = useTileTap(tapPlayer);

  if (isLoading || !view) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 p-6 text-center">
        {isLoading ? (
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
        ) : (
          <>
            <p className="font-semibold">Set up your rotation first.</p>
            <Link href="/bench-sheet" className="text-primary underline">Open the Bench Sheet</Link>
          </>
        )}
      </div>
    );
  }

  if (view.players.length === 0) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-semibold">Nobody is marked here for this game.</p>
        <Link href="/bench-sheet" className="text-primary underline">Set who's here on the Bench Sheet</Link>
      </div>
    );
  }

  const onIds = new Set(onCourtIds(view));
  // Minutes vs. target: an even share of the game among available players,
  // nudged by season minutes; "owed" = behind where they should be by now.
  const periodCount = periodsOf(view.settings);
  const gameSec = gameLength(view.settings) * 60;
  const otNext = overtimeIsNext(view);
  const inOvertime = view.half > periodCount;
  const short = view.phase === "final" ? 0 : openSpots(view);
  const benchByOwed = (ids: string[]) => [...ids].sort((a, b) => owed(b) - owed(a) || nameOf(a).localeCompare(nameOf(b)));
  const elapsedSec =
    view.phase === "pregame" ? 0
    : view.phase === "final" ? gameSec
    : view.phase === "halftime" ? elapsedGameSec(view)
    : elapsedGameSec(view);
  const availableIds = view.players.filter((p) => !view.outIds.includes(p.id)).map((p) => p.id);
  const seasonLines = season && season.gamesTracked > 0
    ? seasonBeforeGame(season.players, new Map((savedStats?.players ?? []).map((p) => [p.playerId, p.seconds])))
    : null;
  const targets = minuteTargets(availableIds, gameSec, seasonLines);
  const pace = new Map(
    availableIds.map((id) => [id, paceOf(view.playedSec[id] ?? 0, targets.get(id)?.targetSec ?? 0, elapsedSec / gameSec)]),
  );
  const owed = (id: string) => pace.get(id)?.owedSec ?? -Infinity;
  // Most-owed first on the bench (ties keep the rotation's order).
  const benchIds = bench(view)
    .map((id, i) => ({ id, i }))
    .sort((a, b) => owed(b.id) - owed(a.id) || a.i - b.i)
    .map((x) => x.id);
  // Phones: both lists fit without scrolling, at finger size, names whole; the bench pages (lib/court-lists).
  // Nothing here depends on a tap or a drag, so a row never moves or resizes under a finger.
  // Phones: whoever comes in next first, so they're on the bench's first page.
  const phoneBench = pad ? benchIds : [...benchIds.filter((id) => upcoming.in.includes(id)), ...benchIds.filter((id) => !upcoming.in.includes(id))];
  const lists = phoneLists({
    w: courtBox.w - 16,
    h: courtBox.h - 16,
    inNames: [...onIds].map(nameOf),
    benchNames: phoneBench.map(nameOf),
    measure: nameWidth,
  });
  const benchPageNow = Math.min(benchPage, lists.pages - 1);
  const benchShown = lists.pages > 1 ? phoneBench.slice(benchPageNow * lists.perPage, (benchPageNow + 1) * lists.perPage) : phoneBench;
  // Back / Next for the bench's pages: each button at least 40 px each way.
  const benchPager = () => (
    <>
      <button
        type="button"
        className="flex min-h-10 min-w-10 flex-1 items-center justify-center rounded-md border hover:bg-muted disabled:opacity-40"
        onClick={() => setBenchPage(Math.max(0, benchPageNow - 1))}
        disabled={benchPageNow === 0}
        aria-label={`Bench: previous page (showing page ${benchPageNow + 1} of ${lists.pages})`}
      >
        <ChevronLeft className="h-5 w-5" />
      </button>
      <button
        type="button"
        className="flex min-h-10 min-w-10 flex-1 items-center justify-center rounded-md border hover:bg-muted disabled:opacity-40"
        onClick={() => setBenchPage(Math.min(lists.pages - 1, benchPageNow + 1))}
        disabled={benchPageNow >= lists.pages - 1}
        aria-label={`Bench: next page (showing page ${benchPageNow + 1} of ${lists.pages})`}
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </>
  );
  // Under a plan (custom or rebalanced) there's one group; show their own role instead.
  const layoutGroups = groupsFor(view.settings);
  const groupFor = (id: string) => {
    const g = groupOf(view, id);
    if (g && g.key !== "all") return g;
    const role = view.players.find((p) => p.id === id)?.role;
    return layoutGroups.find((x) => x.key === role) ?? null;
  };
  // With the coach's own fives, the spot they'll play; else their group's letter.
  const fivesOn = !view.script && view.groups.length === 1 && Object.keys(view.homes ?? {}).length > 5;
  const roleOf = (id: string) => (fivesOn && view.homes?.[id] ? SPOT_LABEL[view.homes[id]] : groupFor(id)?.short ?? "");
  const minutes = [...view.players]
    .filter((p) => view.playedSec[p.id] !== undefined)
    .sort((a, b) => owed(b.id) - owed(a.id) || a.name.localeCompare(b.name));
  const outPlayers = view.players.filter((p) => view.outIds.includes(p.id));
  const fewest = minutes.length ? Math.min(...minutes.filter((p) => !view.outIds.includes(p.id)).map((p) => view.playedSec[p.id] ?? 0)) : 0;
  const halfLabel = otNext ? `${overtimeName(view.half + 1, periodCount)} next` : view.phase === "halftime" ? "Halftime" : view.phase === "final" ? "Final" : periodName(view.half, periodCount);

  const saveClock = () => {
    // "17:30", "17", or digits only like "1730" / "730".
    const text = clockInput.trim();
    const m = /^(\d{1,2}):(\d{1,2})$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text) ?? /^(\d{1,2})()$/.exec(text);
    if (m) act((s, t) => setClock(s, t, Number(m[1]) * 60 + Number(m[2] || 0)));
    setEditingClock(false);
  };

  // The scoreboard is in the team's colors (lib/team-theme.ts), dark in both modes, so its buttons are light on dark.
  const onBoard = "border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white";
  const stepName = clockStep === 60 ? "1 minute" : `${clockStep} second${clockStep === 1 ? "" : "s"}`;
  const nudge = (way: 1 | -1, className = "") => (
    <Button
      variant="outline"
      className={`min-w-[3.75rem] px-2 font-bold tabular-nums ${className}`}
      aria-label={way === 1 ? `Add ${stepName} to the clock` : `Take ${stepName} off the clock`}
      title={way === 1 ? "Add time to the clock (takes it off the players on the floor)" : "Run the clock down (counts as time played for the players on the floor)"}
      onClick={() => act((s, t) => nudgeClock(s, t, way * clockStep))}
      disabled={clockLocked || (way === -1 && (view.phase === "final" || view.phase === "halftime"))}
    >
      {way === 1 ? "+" : "−"}{clockStep === 60 ? "1m" : `${clockStep}s`}
    </Button>
  );
  const stepPicker = (board: boolean, height = "h-8") => (
    <div className={`flex overflow-hidden rounded-md border text-sm font-bold ${board ? "border-white/25" : ""}`} role="radiogroup" aria-label="Clock button step">
      {([1, 10, 60] as const).map((step) => (
        <button
          key={step}
          type="button"
          role="radio"
          aria-checked={clockStep === step}
          onClick={() => setClockStep(step)}
          className={board
            ? `${height} w-11 ${clockStep === step ? "bg-white text-black" : "text-white/80 hover:bg-white/20"}`
            : `h-10 px-3 ${clockStep === step ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
        >
          {step === 60 ? "1m" : `${step}s`}
        </button>
      ))}
    </div>
  );
  const timeoutRule = timeoutRuleFor(setup?.rules, gameId);
  const teamNames = { us: teamShortName || teamName || "Us", them: game?.opponent || "Them" };
  /** The points count right away. Who made one of our baskets can be said after, or never. */
  const score = (team: "us" | "them", pts: number) => {
    const t = Date.now();
    const before = state ?? view;
    const after = addPoints(before, team, pts, t);
    setState(after);
    const id = (after.scoreLog?.length ?? 0) - 1;
    if (team !== "us" || pts < 1 || id < (before.scoreLog?.length ?? 0)) return;
    setScoreNote({ id, at: after.scoreLog![id].at, half: after.scoreLog![id].half, shownAt: t, picked: false });
    setFoulNote(null);
  };
  // A double tap is one tap: a second Undo, or a tap on Change right after a name, does nothing.
  const soon = (ref: { current: number }) => Date.now() - ref.current < 700;
  const credit = (playerId: string | null) => {
    // A double tap on a name would land its second tap on Change, which takes the credit back.
    if (!scoreNote || (playerId === null && soon(lastPick))) return;
    // A double tap on +2 mustn't pick someone the moment the question opens.
    if (playerId !== null && !scoreNote.picked && Date.now() - scoreNote.shownAt < 300) return;
    if (playerId) lastPick.current = Date.now();
    const s = stateRef.current ?? view;
    const same = s.scoreLog?.[scoreNote.id];
    if (!same || same.at !== scoreNote.at || same.half !== scoreNote.half) return setScoreNote(null); // another coach changed it
    const after = setScorer(s, scoreNote.id, playerId);
    if (after !== s) setState(after);
    setScoreNote({ ...scoreNote, shownAt: Date.now(), picked: playerId !== null });
  };
  /** Under the scoreboard, all game: take back the last basket, or say who made our last one. */
  const basketRow = () => {
    const last = lastBasket(view);
    if (view.phase === "pregame" && !last) return null;
    const ours = baskets(view).filter((b) => b.team === "us").at(-1);
    const button = `min-w-0 gap-1.5 border px-3 font-bold ${flat ? "h-8 text-sm" : tight ? "h-9 text-sm" : "h-11 text-base low:h-9"} ${onBoard}`;
    return (
      <div className={`flex items-center justify-center gap-3 ${flat || tight ? "mt-1" : "mt-2 low:mt-1"}`} role="group" aria-label="Last basket">
        <Button
          className={`${button} flex-1 pad:w-80 pad:flex-none ${flat ? "max-w-80" : ""} ${undoFlash ? "ring-2 ring-[var(--board-highlight,#fcd34d)]" : ""}`}
          disabled={!last}
          onClick={() => {
            if (!last || soon(lastUndo)) return;
            lastUndo.current = Date.now();
            setUndoFlash(true);
            setTimeout(() => setUndoFlash(false), 700);
            setState(undoLastBasket(state ?? view, last));
            setScoreNote(null);
          }}
        >
          <Undo2 className="h-5 w-5 shrink-0" />
          <span className="truncate">{last ? `Undo +${last.pts} ${last.by ? nameOf(last.by) : teamNames[last.team]}` : "No baskets yet"}</span>
        </Button>
        {/* Both stay the same size and place whatever they say. */}
        <Button
          className={`${button} shrink-0 pad:w-48 ${flat ? "w-48" : "w-[38%]"}`}
          disabled={!ours}
          aria-label={ours?.by ? `Change who scored our last basket (${nameOf(ours.by)})` : "Who scored our last basket?"}
          onClick={() => {
            if (!ours) return;
            setScoreNote({ id: ours.id, at: ours.at, half: ours.half, shownAt: Date.now(), picked: false });
          }}
        >
          <span className="truncate">{ours?.by ? `Change ${nameOf(ours.by)}` : "Who scored?"}</span>
        </Button>
      </div>
    );
  };
  /** One team's half of the scoreboard: name and buttons outside, the big score next to the clock. */
  /** The clock itself: tap to set it. `flat`: a phone on its side, where the scoreboard is one short row. */
  const clockFace = (flat: boolean) => (
    <>
      {editingClock ? (
        <form onSubmit={(e) => { e.preventDefault(); saveClock(); }}>
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={clockInput}
            onChange={(e) => setClockInput(e.target.value)}
            onBlur={saveClock}
            inputMode="numeric"
            aria-label="Set the clock (minutes:seconds)"
            className={`rounded-md border border-white/40 bg-white/10 text-center font-display leading-none tabular-nums ${flat ? "w-24 text-3xl" : "w-28 text-4xl pad:w-40 pad:text-6xl"}`}
          />
        </form>
      ) : (
        <button
          type="button"
          onClick={() => { if (clockLocked) return; setClockInput(fmt(view.clockSec)); setEditingClock(true); }}
          title="Tap to set the clock"
          className={`rounded-md text-center font-display font-bold leading-none tabular-nums text-[var(--board-highlight,#fcd34d)] ${flat ? "min-w-24 text-3xl" : "min-w-28 text-4xl pad:min-w-40 pad:text-6xl low:text-5xl"}`}
        >
          {fmt(view.clockSec)}
        </button>
      )}
    </>
  );
  /** Start, Pause, Run clock here, Log the score, and Timeout. */
  const runButtons = (flat: boolean) => (
    <>
      {clockLocked && view.phase !== "final" ? (
        <Button
          className="h-auto min-h-11 flex-1 whitespace-normal bg-amber-400 px-2 py-1 text-base font-bold leading-tight text-black hover:bg-amber-300 pad:h-11 pad:whitespace-nowrap pad:px-4"
          disabled={!canWrite || !!sync.choice}
          title={sync.clockName ? `The clock is on ${sync.clockName}'s device` : "The clock is on another device"}
          onClick={() => sync.push(state ?? view, "took over the clock", { takeClock: true })}
        >
          Run clock here
        </Button>
      ) : (
        <>
          {view.runningSince ? (
            <Button onClick={() => act(stopClock)} className={`h-11 flex-1 gap-1.5 border px-4 text-base font-bold ${onBoard}`}><Pause className="h-5 w-5" /> Pause</Button>
          ) : view.phase === "final" ? (
            <Link href={`/games/${gameId}?complete=1${view.score ? `&us=${view.score.us}&them=${view.score.them}` : ""}`} className="flex-1">
              <Button className="h-auto min-h-11 w-full gap-1.5 whitespace-normal bg-white px-2 py-1 text-base font-bold leading-tight text-black hover:bg-white/90 pad:h-11 pad:whitespace-nowrap pad:px-3"><Trophy className="h-5 w-5" /> Log the score</Button>
            </Link>
          ) : (
            <Button
              onClick={() => { void enableAlerts(); act(startClock); }}
              // Not until the coach's role is known: a tap in that moment would start a game that's never saved.
              disabled={cantSave || saveFacts.loading || (view.phase === "pregame" && needsLineup)}
              title={cantSave ? CANT_SAVE_NOTE : view.phase === "pregame" && needsLineup ? "Set this game's lineup first" : undefined}
              className="h-auto min-h-11 flex-1 gap-1.5 whitespace-normal bg-white px-2 py-1 text-base font-bold leading-tight text-black hover:bg-white/90 pad:h-11 pad:whitespace-nowrap pad:px-4"
            >
              <Play className="h-5 w-5" /> {view.phase === "pregame" ? "Start game" : otNext ? "Start overtime" : view.phase === "halftime" ? (periodCount === 4 ? `Start Q${view.half + 1}` : "Start 2nd half") : view.clockSec <= 0 ? (inOvertime ? "End overtime" : view.half >= periodCount ? "End game" : periodCount === 4 ? `End Q${view.half}` : "End half") : "Resume"}
            </Button>
          )}
          {view.phase === "live" && (
            <Button
              className={`h-9 gap-1 border px-3 font-bold pad:h-11 pad:text-base ${onBoard}`}
              onClick={() => {
                // Stop the clock first, then ask who called it.
                if (view.runningSince) act(stopClock);
                setTimeoutOpen("who");
              }}
            >
              <Hand className="h-5 w-5" /> {flat ? <span className="sr-only">Timeout</span> : "Timeout"}
            </Button>
          )}
        </>
      )}
    </>
  );
  const scoreSide = (team: "us" | "them") => {
    const pts = view.score?.[team] ?? 0;
    const label = teamNames[team];
    const timeoutBar = <TimeoutBar state={view} team={team} rule={timeoutRule} label={label} onClick={() => setTimeoutOpen("edit")} />;
    const flip = team === "them";
    return (
      <div className={`flex min-w-0 flex-col items-center gap-1 pad:gap-2 pad:landscape:gap-3 pad:landscape:justify-end ${flip ? "pad:landscape:flex-row-reverse" : "pad:landscape:flex-row"}`}>
        {/* Name, buttons and timeouts share one center line; the −1 and − hang beside it. */}
        <div className="contents min-w-0 flex-col items-center gap-2 pad:landscape:flex pad:landscape:w-[13.5rem] low:gap-1">
          {pad ? (
            <div className={`order-1 max-w-full truncate text-center font-display text-sm font-bold uppercase tracking-wide pad:text-xl ${team === "us" ? "text-[var(--board-highlight,#fcd34d)]" : "text-white/80"}`}>{label}</div>
          ) : (
            // Phones: the whole name, on two lines at most, a size or two smaller if it has to be.
            <div className="order-1 flex w-full min-w-0 justify-center">
              <FitName
                text={label}
                sizes={[14, 13, 12]}
                className={`w-full min-w-0 break-words text-center font-display font-bold uppercase leading-none ${team === "us" ? "text-[var(--board-highlight,#fcd34d)]" : "text-white/80"}`}
              />
            </div>
          )}
          <div className="relative order-3 hidden gap-1 pad:flex">
            {[1, 2, 3].map((n) => (
              <Button key={n} variant="outline" className={`h-12 w-10 px-0 text-lg font-bold landscape:w-12 low:h-10 ${onBoard}`} onClick={() => score(team, n)} aria-label={`${label} plus ${n}`}>+{n}</Button>
            ))}
            <span className="absolute left-full ml-1">
              <Button variant="ghost" className="h-12 w-8 px-0 low:h-10 text-white/60 hover:bg-white/10 hover:text-white" aria-label={`Take a point off ${label}`} disabled={pts === 0} onClick={() => score(team, -1)}>−1</Button>
            </span>
          </div>
          <div className="order-4 hidden w-[13.5rem] max-w-full pad:block">{timeoutBar}</div>
        </div>
        <div className="relative order-2 flex items-center justify-center pad:min-w-[6.5rem]">
          <span className={`min-w-12 text-center font-display font-bold leading-none tabular-nums low:text-7xl ${pts > 99 ? "text-4xl min-[380px]:text-5xl pad:text-7xl" : tight ? "text-5xl" : "text-6xl pad:text-8xl"}`} aria-label={`${label} ${pts}`}>{pts}</span>
          <button type="button" className="absolute left-full flex h-11 w-7 items-center justify-center disabled:opacity-40 pad:hidden" aria-label={`Take a point off ${label}`} disabled={pts === 0} onClick={() => score(team, -1)}>
            <span className="flex h-7 w-6 items-center justify-center rounded border border-white/40 bg-white/10 text-xs font-bold text-white">−1</span>
          </button>
        </div>
        <div className="order-3 grid w-full grid-cols-3 gap-1 pad:hidden">
          {[1, 2, 3].map((n) => (
            <Button key={n} variant="outline" className={`min-w-0 px-0 text-base font-bold ${tight ? "h-10" : "h-11"} ${onBoard}`} onClick={() => score(team, n)} aria-label={`${label} plus ${n}`}>+{n}</Button>
          ))}
        </div>
        <div className="order-4 w-full pad:hidden">{timeoutBar}</div>
      </div>
    );
  };
  const teamFouls = (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span>
            <span className="text-muted-foreground">Our team fouls: </span>
            <span className="font-bold tabular-nums">{teamFoulsOf(view)}</span>
            {bonusOf(view, "them") && (
              <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-800 dark:bg-red-900/50 dark:text-red-100">They're in the {bonusOf(view, "them")!.toLowerCase()}</span>
            )}
          </span>
          <span className="flex items-center gap-1">
            <span className="text-muted-foreground">Their fouls: </span>
            <span className="font-bold tabular-nums">{teamFoulsOf(view, "them")}</span>
            <Button size="sm" variant="outline" className="ml-1 h-8 px-2" onClick={() => setState(addOppFoul(state ?? view, 1))}>F +</Button>
            <Button size="sm" variant="ghost" className="h-8 px-2 text-muted-foreground" disabled={teamFoulsOf(view, "them") === 0} onClick={() => setState(addOppFoul(state ?? view, -1))}>−</Button>
            {bonusOf(view, "us") && (
              <span className="ml-1 rounded bg-green-100 px-1.5 py-0.5 text-xs font-bold text-green-800 dark:bg-green-900/50 dark:text-green-100">We're in the {bonusOf(view, "us")!.toLowerCase()}</span>
            )}
          </span>
          <span className="hidden text-xs text-muted-foreground sm:inline">Team fouls reset each {periodCount === 4 ? "quarter" : "half"}</span>
        </div>
  );
  /**
   * Phones, under the scores: each team's fouls this half (or quarter), and the bonus on the side of the team
   * shooting it, as on a gym scoreboard. Their fouls are one tap; ours come from the players' fouls.
   */
  const foulsRow = () => {
    const per = periodCount === 4 ? "quarter" : "half";
    const side = (team: "us" | "them") => {
      const fouls = teamFoulsOf(view, team);
      const bonus = bonusOf(view, team);
      const tag = (
        // Always there (empty when not in the bonus), so nothing moves when it comes on.
        <span
          className={`flex h-4 items-center whitespace-nowrap rounded px-1 text-[0.65rem] font-bold uppercase leading-none tracking-wide ${
            bonus ? (bonus === "Double bonus" ? "bg-[var(--board-highlight,#fcd34d)] text-black" : "bg-white text-black") : ""
          }`}
          data-testid={`bonus-${team}`}
        >
          {bonus === "Double bonus" ? <>2x<span className="hidden min-[360px]:inline">&nbsp;bonus</span></> : bonus ?? ""}
        </span>
      );
      const count = (
        <span className="flex min-w-0 flex-col items-center" aria-label={`${teamNames[team]}: ${fouls} team foul${fouls === 1 ? "" : "s"} this ${per}${bonus ? `. ${teamNames[team]} are in the ${bonus.toLowerCase()}` : ""}`}>
          {tag}
          <span className="whitespace-nowrap text-sm leading-tight text-white/80"><span className="min-[360px]:hidden">F</span><span className="hidden min-[360px]:inline">Fouls</span> <span className="font-bold tabular-nums text-white">{fouls}</span></span>
        </span>
      );
      if (team === "us") return <div className="flex min-w-0 items-center justify-center">{count}</div>;
      return (
        <div className="flex min-w-0 items-center justify-center gap-1.5">
          <button
            type="button"
            className="flex h-9 w-7 shrink-0 items-center justify-center disabled:opacity-40"
            aria-label={`Take back a foul on ${teamNames.them}`}
            disabled={fouls === 0}
            onClick={() => setState(addOppFoul(state ?? view, -1))}
          >
            <span className="flex h-7 w-6 items-center justify-center rounded border border-white/40 bg-white/10 text-xs font-bold text-white">−1</span>
          </button>
          {count}
          <Button
            variant="outline"
            className={`h-9 shrink-0 px-2.5 text-sm font-bold ${onBoard}`}
            aria-label={`Foul on ${teamNames.them}`}
            onClick={() => setState(addOppFoul(state ?? view, 1))}
          >
            + Foul
          </Button>
        </div>
      );
    };
    return (
      <div className={`grid grid-cols-2 gap-3 pad:hidden ${tight ? "mt-1" : "mt-1.5"}`} role="group" aria-label={`Team fouls this ${per}`}>
        {side("us")}
        {side("them")}
      </div>
    );
  };
  /**
   * A phone on its side: each team in two short lines (name, fouls and timeouts; then the score and its
   * buttons), the score next to the clock, so the scoreboard takes about a fifth of the screen.
   */
  const flatSide = (team: "us" | "them") => {
    const pts = view.score?.[team] ?? 0;
    const label = teamNames[team];
    const fouls = teamFoulsOf(view, team);
    const bonus = bonusOf(view, team);
    const per = periodCount === 4 ? "quarter" : "half";
    const flip = team === "them";
    const bonusTag = (
      <span
        className={`flex h-3.5 items-center justify-center rounded px-1 text-[0.6rem] font-bold uppercase leading-none tracking-wide ${bonus ? `text-black ${bonus === "Double bonus" ? "bg-[var(--board-highlight,#fcd34d)]" : "bg-white"}` : ""}`}
        data-testid={`bonus-${team}`}
      >
        {bonus === "Double bonus" ? (wideFlat ? "2x bonus" : "2x") : bonus ?? ""}
      </span>
    );
    const scoreButtons = (
      <div className="flex gap-1">
        {[1, 2, 3].map((n) => (
          <Button key={n} variant="outline" className={`h-10 w-9 px-0 text-base font-bold min-[720px]:w-11 ${onBoard}`} onClick={() => score(team, n)} aria-label={`${label} plus ${n}`}>+{n}</Button>
        ))}
      </div>
    );
    const big = (
      <div className={`flex items-center gap-1 ${flip ? "flex-row" : "flex-row-reverse"}`}>
        <span className="min-w-12 text-center font-display text-5xl font-bold leading-none tabular-nums" aria-label={`${label} ${pts}`}>{pts}</span>
        <button type="button" className="flex h-10 w-7 items-center justify-center disabled:opacity-40" aria-label={`Take a point off ${label}`} disabled={pts === 0} onClick={() => score(team, -1)}>
          <span className="flex h-7 w-6 items-center justify-center rounded border border-white/40 bg-white/10 text-xs font-bold text-white">−1</span>
        </button>
      </div>
    );
    return (
      <div className={`flex min-w-0 flex-col gap-1 ${flip ? "items-start" : "items-end"}`}>
        <div className={`flex w-full min-w-0 items-center gap-2 ${flip ? "" : "flex-row-reverse"}`}>
          {/* The name has a box of its own two lines tall and never narrower than a word: whatever the fouls and the
              bonus say, it can't push the row taller. */}
          <div className="flex h-8 min-w-16 flex-1 items-center overflow-hidden">
            <FitName
              text={label}
              sizes={wideFlat ? [14, 13, 12] : [13, 12]}
              className={`w-full min-w-0 break-words font-display font-bold uppercase leading-none ${flip ? "text-left" : "text-right"} ${team === "us" ? "text-[var(--board-highlight,#fcd34d)]" : "text-white/80"}`}
            />
          </div>
          {/* The bonus sits over the fouls, in a place kept for it, so the name's room is the same with and without it.
              Narrow: the other team's count and bonus are on its "+" button. */}
          {(wideFlat || team === "us") && (
            <span
              className={`flex h-8 shrink-0 flex-col items-center justify-center whitespace-nowrap text-sm leading-4 text-white/80 ${wideFlat ? "w-14" : "w-9"}`}
              aria-label={`${label}: ${fouls} team foul${fouls === 1 ? "" : "s"} this ${per}${bonus ? `. ${label} are in the ${bonus.toLowerCase()}` : ""}`}
            >
              {bonusTag}
              <span>{wideFlat ? "Fouls" : "F"} <span className="font-bold tabular-nums text-white">{fouls}</span></span>
            </span>
          )}
          {team === "them" && (
            <>
              <button
                type="button"
                className="flex h-8 w-7 shrink-0 items-center justify-center disabled:opacity-40"
                aria-label={`Take back a foul on ${label}`}
                disabled={fouls === 0}
                onClick={() => setState(addOppFoul(state ?? view, -1))}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded border border-white/40 bg-white/10 text-xs font-bold text-white">−1</span>
              </button>
              <Button variant="outline" className={`h-8 shrink-0 text-sm font-bold tabular-nums ${wideFlat ? "px-2" : "w-14 flex-col gap-0 px-0 leading-4"} ${onBoard}`} aria-label={`Foul on ${label}${wideFlat ? "" : ` (${fouls} this ${per}${bonus ? `, ${label} are in the ${bonus.toLowerCase()}` : ""})`}`} onClick={() => setState(addOppFoul(state ?? view, 1))}>
                {wideFlat ? "+ Foul" : <>{bonus && bonusTag}<span>{fouls}F +</span></>}
              </Button>
            </>
          )}
          {/* Narrow phones on their side have no room for it (the team's name comes first); Timeout is still a tap away. */}
          <span className={`hidden w-16 shrink-0 min-[900px]:block`}>
            <TimeoutBar state={view} team={team} rule={timeoutRule} label={label} onClick={() => setTimeoutOpen("edit")} />
          </span>
        </div>
        <div className={`flex items-center gap-2 ${flip ? "flex-row" : "flex-row-reverse"}`}>
          {big}
          {scoreButtons}
        </div>
      </div>
    );
  };
  // Drop here to take a player out; the tapped player's buttons take its place.
  const outZone = () => (
    <OutZone
      active={dragging !== null}
      bar={courtBar()}
      hint={
        selected ? (
          `Tap who ${nameOf(selected)} goes in for.`
        ) : view.phase === "final" ? null : (
          "Tap two players to sub or trade spots (or drag)."
        )
      }
    />
  );
  /**
   * Short upright phones, on every tab but Court: the scoreboard as one line (score, fouls, clock, start and
   * pause), so the page under it has room. Tapping a score goes back to Court, where the score buttons are.
   */
  const stripSide = (team: "us" | "them") => {
    const pts = view.score?.[team] ?? 0;
    const label = teamNames[team];
    const fouls = teamFoulsOf(view, team);
    const bonus = bonusOf(view, team);
    return (
      <button
        type="button"
        onClick={() => setPage("court")}
        aria-label={`${label} ${pts}, ${fouls} team foul${fouls === 1 ? "" : "s"}${bonus ? `, in the ${bonus.toLowerCase()}` : ""}. Go to Court to score.`}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 hover:bg-white/10 ${team === "them" ? "flex-row-reverse" : ""}`}
      >
        <span className="font-display text-3xl font-bold leading-none tabular-nums">{pts}</span>
        <span className={`flex min-w-0 flex-1 flex-col leading-tight ${team === "them" ? "items-end" : "items-start"}`}>
          <FitName
            text={label}
            sizes={[13, 12]}
            className={`w-full break-words font-display font-bold uppercase leading-none ${team === "them" ? "text-right" : ""} ${team === "us" ? "text-[var(--board-highlight,#fcd34d)]" : "text-white/80"}`}
          />
          <span className="whitespace-nowrap text-xs text-white/80">
            F <span className="font-bold text-white">{fouls}</span>
            {bonus && <span className={`ml-1 rounded px-0.5 text-[0.6rem] font-bold uppercase text-black ${bonus === "Double bonus" ? "bg-[var(--board-highlight,#fcd34d)]" : "bg-white"}`}>{bonus === "Double bonus" ? "2x" : "Bonus"}</span>}
          </span>
        </span>
      </button>
    );
  };
  const giveFoul = (p: BasketballPlayer, by: 1 | -1) => setState(addFoul(state ?? view, p.id, by, Date.now()));
  // On Court: tap a player, then Foul +. Letting go of the player afterward
  // means the next tap picks someone new instead of swapping the two.
  const cameIn = (before: LiveState, after: LiveState) => {
    const had = new Set(onCourtIds(before));
    return onCourtIds(after).filter((x) => !had.has(x));
  };
  const courtFoul = async (id: string, by: 1 | -1) => {
    const p = view.players.find((x) => x.id === id);
    if (!p) return;
    if (by === 1 && foulsOf(view, id) === FOUL_OUT - 1) {
      const covers = cameIn(view, addFoul(view, id, 1, Date.now()));
      const ok = await confirm({
        title: `Foul number ${FOUL_OUT} on ${nameOf(id)}?`,
        description: `${nameOf(id)} fouls out and leaves the game. ${covers.length ? `${joinNames(covers.map(nameOf))} goes in now.` : "Nobody on the bench is set to cover, so you'll have an open spot to fill."}`,
        confirmText: `${nameOf(id)} fouled out`,
        cancelText: "No foul",
        variant: "destructive",
      });
      if (!ok) return setSelected(null);
    }
    // The clock and other coaches keep going while that question is open.
    const before = stateRef.current ?? view;
    const t = Date.now();
    const after = addFoul(before, id, by, t);
    setSelected(null);
    if (after === before) return;
    setState(after);
    setFoulNote({ id, by, at: t, cameIn: cameIn(before, after) });
  };
  const points = playerPoints(view);
  const plusMinus = playerPlusMinus(view);
  // The Stats tab: this game as this device has it, up to the second (only worked out while the tab is open).
  const statsPayload = roleCanWrite && page === "stats" ? gameStatsPayload(view) : null;
  const statsLog: GameLog | null = statsPayload ? { gameId, gameSec: Math.round(elapsedGameSec(view)), events: statsPayload.log as unknown as GameLog["events"] } : null;
  /** "Who scored?" under the bench, then who got it. It goes away by itself. */
  const scorerBar = () => {
    const e = scoreNote && view.scoreLog?.[scoreNote.id];
    const basket = scoreNote && baskets(view).find((b) => b.id === scoreNote.id);
    if (!scoreNote || !e || !basket || e.at !== scoreNote.at || e.half !== scoreNote.half) return null;
    if (now - scoreNote.shownAt > (scoreNote.picked ? 8_000 : 20_000)) return null;
    if (scoreNote.picked && basket.by) {
      return (
        <div className="flex min-h-11 w-full items-center gap-2 rounded-md bg-muted px-3 text-left text-foreground low:min-h-9" role="status">
          <span className="min-w-0 flex-1 truncate text-base font-bold">+{basket.pts} {nameOf(basket.by)} ({points[basket.by]} pts)</span>
          <Button variant="outline" size="sm" className="h-9 shrink-0 bg-background text-foreground" onClick={() => credit(null)}>Change</Button>
        </div>
      );
    }
    return null;
  };
  /** "Who scored the +2?" in front of the court, on every page. The scoreboard above it still works. */
  const scorerPopup = () => {
    const e = scoreNote && !scoreNote.picked && view.scoreLog?.[scoreNote.id];
    const basket = scoreNote && baskets(view).find((b) => b.id === scoreNote.id);
    if (!scoreNote || !e || !basket || e.at !== scoreNote.at || e.half !== scoreNote.half || now - scoreNote.shownAt > 20_000) return null;
    // Whoever was on the floor for it, even if they've just been subbed out.
    const spotOf = (id: string) => spots.find((x) => x.id === id)?.spot ?? 9;
    const five = [...e.on].sort((a, b) => spotOf(a) - spotOf(b));
    const numberOf = (id: string) => setup?.players.find((x) => String(x.id) === id)?.number ?? null;
    return (
      // The dimmed area catches every tap, so nothing behind it can be hit by accident.
      <div className="fixed inset-x-0 bottom-0 z-50 flex items-center justify-center bg-black/60 p-3" style={{ top: popupTop }}>
        <div role="dialog" aria-label={`Who scored the +${basket.pts}?`} className="max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border-4 border-primary bg-background p-4 text-foreground shadow-2xl pad:max-w-2xl pad:p-6 [@media(max-height:600px)]:max-w-2xl [@media(max-height:600px)]:p-2">
          <h2 className="pb-3 text-center font-display text-3xl font-bold uppercase pad:text-4xl [@media(max-height:600px)]:pb-1 [@media(max-height:600px)]:text-xl">Who scored the +{basket.pts}?</h2>
          <div className="grid grid-cols-2 gap-2 pad:grid-cols-3 pad:gap-3 [@media(max-height:600px)]:grid-cols-3 [@media(max-height:600px)]:gap-1.5">
            {five.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => credit(id)}
                className={`flex min-h-16 min-w-0 flex-col items-center justify-center rounded-xl border-2 px-2 py-1 hover:bg-muted pad:min-h-24 [@media(max-height:600px)]:min-h-11 ${basket.by === id ? "border-amber-500 bg-amber-100 dark:bg-amber-900/40" : "border-primary/60"}`}
              >
                <span className="max-w-full text-xl font-bold leading-tight [overflow-wrap:anywhere] pad:text-3xl [@media(max-height:600px)]:text-base">{nameOf(id)}</span>
                {/* Two players with the same name already carry their number in the name ("Avery 4"). */}
                {numberOf(id) !== null && !nameOf(id).endsWith(` ${numberOf(id)}`) && <span className="text-base font-semibold text-muted-foreground pad:text-xl [@media(max-height:600px)]:text-xs">#{numberOf(id)}</span>}
              </button>
            ))}
            <button type="button" onClick={() => setScoreNote(null)} className="min-h-16 rounded-xl border-2 border-dashed text-xl font-semibold text-muted-foreground hover:bg-muted pad:min-h-24 pad:text-2xl [@media(max-height:600px)]:min-h-11 [@media(max-height:600px)]:text-base">Skip</button>
          </div>
        </div>
      </div>
    );
  };
  const courtBar = () => {
    if (selected && onIds.has(selected)) {
      const fouls = foulsOf(view, selected);
      const name = nameOf(selected);
      return (
        <>
          <button
            type="button"
            onClick={() => void courtFoul(selected, 1)}
            disabled={fouls >= FOUL_OUT}
            aria-label={`Foul on ${name} (${fouls} so far)`}
            className={`h-11 shrink-0 whitespace-nowrap rounded-md border-2 px-3 text-base font-bold tabular-nums low:h-9 ${fouls < 3 ? "text-foreground" : ""} ${foulTone(fouls)}`}
          >
            Foul + <span className="ml-1">{fouls}F</span>
          </button>
          <button
            type="button"
            onClick={() => void courtFoul(selected, -1)}
            disabled={fouls === 0}
            aria-label={`Take back a foul from ${name}`}
            className="h-11 w-11 shrink-0 rounded-md border text-lg text-foreground hover:bg-muted disabled:hidden low:h-9"
          >
            −
          </button>
          <span className="min-w-0 flex-1 text-left leading-tight">
            <span className="block truncate text-base font-bold text-foreground">{name}</span>
            <span className="block truncate text-xs">Or tap to swap</span>
          </span>
          <Button variant="outline" className="h-11 shrink-0 gap-1 px-3 low:h-9" aria-label={`Take ${name} out of the game`} onClick={() => act((s, t) => takeOut(s, t, selected))}>
            <UserMinus className="h-4 w-4" /> Out<span className="hidden pad:inline"> of the game</span>
          </Button>
        </>
      );
    }
    if (selected) return null;
    if (scoreNote && (!foulNote || foulNote.at < scoreNote.shownAt)) {
      const bar = scorerBar();
      if (bar) return bar;
    }
    if (!foulNote) return null;
    const fouls = foulsOf(view, foulNote.id);
    const name = nameOf(foulNote.id);
    const fouledOut = foulNote.by === 1 && fouls >= FOUL_OUT;
    // A foul-out stays up until the next tap. The rest clear themselves.
    if (!fouledOut && now - foulNote.at > 10_000) return null;
    const count = `${fouls} foul${fouls === 1 ? "" : "s"}`;
    return (
      <div className={`flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left low:min-h-9 ${fouledOut ? "bg-red-600 text-white" : "bg-muted text-foreground"}`} role="status">
        <span className="min-w-0 flex-1 text-base font-bold leading-tight line-clamp-2">
          {fouledOut
            ? `${name} fouled out. ${foulNote.cameIn.length ? `${joinNames(foulNote.cameIn.map(nameOf))} is in.` : "Nobody came in."}`
            : foulNote.by === 1
              ? `Foul on ${name}: ${count}`
              : `Foul taken back: ${name} has ${count}${onIds.has(foulNote.id) ? "" : " and is on the bench"}`}
        </span>
        {foulNote.by === 1 && fouls > 0 && (
          <Button variant="outline" size="sm" className="h-9 shrink-0 bg-background text-foreground" onClick={() => void courtFoul(foulNote.id, -1)}>Take back</Button>
        )}
      </div>
    );
  };
  /** One player on the Players & fouls page. */
  const playerCard = (p: BasketballPlayer, tight: boolean) => {
    const fouls = foulsOf(view, p.id);
    const out = view.outIds.includes(p.id);
    const target = targets.get(p.id);
    const spot = spots.find((x) => x.id === p.id)?.spot;
    return (
      <li key={p.id} className={`flex min-h-14 items-center gap-2 overflow-hidden rounded-md border px-2 pad:min-h-0 pad:px-3 ${spot ? "pad:portrait:flex-wrap pad:portrait:content-center pad:portrait:gap-y-1" : ""} ${out ? "border-dashed bg-muted/50" : ""}`}>
        {spot && view.phase !== "final" && <SpotSelect spot={spot} name={p.name} onChange={(to) => moveTo(p.id, to)} className="max-h-full max-w-16 pad:max-w-none" />}
        {/* iPad portrait: a player on the floor has too many buttons for one line, so the name goes above them. */}
        <div className={`min-w-0 flex-1 ${spot ? "pad:portrait:order-first pad:portrait:flex pad:portrait:basis-full pad:portrait:items-center pad:portrait:justify-between pad:portrait:gap-2" : ""}`}>
          <div className={`flex min-w-0 items-baseline gap-2 ${tight ? "" : "pad:text-xl low:text-base"}`}>
            {pad ? (
              <span className={`truncate font-bold leading-tight ${out ? "text-muted-foreground" : ""}`}>{nameOf(p.id)}</span>
            ) : (
              // Phones: the whole name, a size or two smaller if it has to be; never cut.
              <FitName text={nameOf(p.id)} sizes={[16, 15, 14, 13]} lines={1} shorten={false} className={`min-w-0 flex-1 break-words font-bold leading-tight ${out ? "text-muted-foreground" : ""}`} />
            )}
            <span className={`truncate text-xs text-muted-foreground ${spot ? "hidden pad:inline" : "max-w-[45%] shrink-0"}`}>{out ? "Out of the game" : `${groupFor(p.id)?.one ?? ""}${p.big ? " · Big" : ""}`}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 whitespace-nowrap text-sm leading-tight pad:shrink-0 pad:flex-nowrap">
            <span className="font-mono tabular-nums">{fmt(view.playedSec[p.id] ?? 0)}</span>
            {target && <span className="hidden text-muted-foreground landscape:inline">of {fmt(target.targetSec)}</span>}
            <span className="font-bold tabular-nums">{points[p.id] ?? 0} pts</span>
            {canWrite && <span className={`tabular-nums ${(plusMinus[p.id] ?? 0) < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`} aria-label={`plus/minus ${plusMinus[p.id] ?? 0}`}>{(plusMinus[p.id] ?? 0) > 0 ? "+" : (plusMinus[p.id] ?? 0) < 0 ? "−" : "±"}{Math.abs(plusMinus[p.id] ?? 0)}</span>}
            {pace.get(p.id) && <PaceChip pace={pace.get(p.id)!} />}
          </div>
        </div>
        <button type="button" onClick={() => giveFoul(p, -1)} disabled={fouls === 0} aria-label={`Take back a foul from ${p.name}`} className={`h-full max-h-11 min-h-9 w-9 shrink-0 rounded-md border text-lg text-muted-foreground hover:bg-muted disabled:invisible ${spot ? "pad:portrait:ml-auto" : ""}`}>−</button>
        <button
          type="button"
          onClick={() => giveFoul(p, 1)}
          disabled={fouls >= FOUL_OUT || out}
          aria-label={`Foul on ${p.name} (${fouls} so far)`}
          className={`h-full max-h-11 min-h-9 w-14 pad:w-[4.5rem] shrink-0 whitespace-nowrap rounded-md border-2 text-base font-bold tabular-nums disabled:opacity-70 ${foulTone(fouls)}`}
        >
          {fouls}F +
        </button>
        {out ? (
          <Button variant="outline" size="icon" className="shrink-0 text-primary pad:ml-3" aria-label={`Put ${p.name} back in the game`} title="Back in the game" onClick={() => act((s, t) => putBack(s, t, p))}><UserPlus className="h-5 w-5" /></Button>
        ) : (
          <Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground pad:ml-3" aria-label={`Take ${p.name} out of the game`} title="Take out of the game" onClick={() => act((s, t) => takeOut(s, t, p.id))}><UserMinus className="h-5 w-5" /></Button>
        )}
      </li>
    );
  };
  const byId = new Map(view.players.map((p) => [p.id, p]));
  // On the roster but not in this game: marked absent, or added to the team since.
  const inGame = new Set([...view.queues.flat(), ...view.outIds]);
  const notHere = setup ? withLayoutRoles(rotationPlayers(setup), view.settings).filter((p) => p.name.trim() && !inGame.has(p.id)) : [];
  const notHereNames = shortNames([...view.players.filter((p) => inGame.has(p.id)), ...notHere], jerseyOf);
  const lateArrivals = notHere.length > 0 && view.phase !== "final" && (
    <section className="flex flex-wrap items-center gap-2" aria-label="Not here">
      <h2 className="font-display text-lg font-bold uppercase low:text-base">Not here</h2>
      {state ? (
        notHere.map((p) => (
          <Button
            key={p.id}
            variant="outline"
            className="h-11 gap-1.5"
            disabled={!canWrite}
            aria-label={`${p.name} is here: add to the game`}
            onClick={() => {
              // A group that's short a player puts them straight on court.
              const straightOn = onCourtIds(putBack(state, Date.now(), p)).includes(p.id);
              act((s, t) => putBack(s, t, p));
              toast({
                title: `${notHereNames.get(p.id) ?? p.name} is in the game`,
                description: straightOn
                  ? "On the court now, in the open spot."
                  : view.script ? "On the bench. Your plan doesn't include them, so sub them in or use Rebalance." : "On the bench, next to go in.",
              });
            }}
          >
            <UserPlus className="h-4 w-4" /> {notHereNames.get(p.id) ?? p.name}
          </Button>
        ))
      ) : (
        <span className="text-sm text-muted-foreground">
          {notHere.map((p) => notHereNames.get(p.id) ?? p.name).join(", ")}. Before the game starts, change who's here in{" "}
          <Link href={`/games/${gameId}`} className="font-semibold text-primary underline">Set Lineup</Link>.
        </span>
      )}
    </section>
  );
  const playersPage = () => {
    const on = spots.flatMap((x) => byId.get(x.id) ?? []);
    const off = [...benchIds.flatMap((id) => byId.get(id) ?? []), ...outPlayers];
    const rows = Math.max(5, on.length, off.length);
    const list = (title: string, who: BasketballPlayer[]) => (
      <section className="flex min-h-0 flex-col" aria-label={title}>
        <h2 className="mb-1 font-display text-lg font-bold uppercase pad:text-xl low:mb-0 low:text-base">{title}</h2>
        <ul className="grid gap-1.5 low:gap-1 pad:min-h-0 pad:flex-1 pad:[grid-template-rows:repeat(var(--rows),minmax(0,5.5rem))] pad:portrait:[grid-template-rows:repeat(var(--own),minmax(0,5.5rem))]" style={{ "--rows": rows, "--own": Math.max(5, who.length) } as React.CSSProperties}>
          {who.map((p) => playerCard(p, rows > 6))}
        </ul>
      </section>
    );
    if (!pad) {
      // Phones: the team fouls are on the scoreboard; the players page, so nothing scrolls.
      const head = (title: string): PageItem => ({ key: `h:${title}`, heading: true, node: <h2 className="pt-1 font-display text-lg font-bold uppercase leading-tight">{title}</h2> });
      const card = (p: BasketballPlayer): PageItem => ({ key: p.id, node: <ul>{playerCard(p, false)}</ul> });
      return (
        <main className="flex min-h-0 flex-1 flex-col gap-2 p-2">
          <FitPages
            items={[
              head("On court"),
              ...on.map(card),
              ...(off.length ? [head("Bench"), ...off.map(card)] : []),
              ...(lateArrivals ? [{ key: "not-here", node: lateArrivals }] : []),
            ]}
            label="players"
            minColWidth={340}
            maxCols={2}
            resetKey="players"
          />
        </main>
      );
    }
    return (
      <main className="flex flex-1 flex-col gap-2 p-3 pad:min-h-0 pad:px-5 pad:py-3 low:gap-1 low:py-1">
        {teamFouls}
        <div className="grid gap-4 pad:min-h-0 pad:flex-1 pad:grid-cols-2 pad:portrait:flex-initial">
          {list("On court", on)}
          {list("Bench", off)}
        </div>
        {lateArrivals}
        <p className="text-xs text-muted-foreground low:hidden">
          Owed and over compare each player with an even share of the game so far{seasonLines ? ", nudged by season minutes" : ""}. The {FOUL_OUT}th foul takes a player out.
        </p>
      </main>
    );
  };
  // Before tip-off the game follows its saved lineup, so the flex is saved
  // there (it shows on the game page and the printout too). Once the game has
  // started it's part of the live game.
  const saveFlex = ({ ids, choice }: { ids?: string[]; choice?: FlexChoice }) => {
    if (!state && gameLineup) {
      const next: GameLineup = {
        ...gameLineup,
        flexShifts: choice === undefined ? gameLineup.flexShifts : choice === null ? 0 : Math.max(1, setup?.settings.flexShifts ?? 1),
        flex: {
          minutes: choice === undefined ? gameLineup.flex?.minutes ?? null : typeof choice === "number" ? choice : null,
          ids: ids ? ids.filter((id) => /^\d+$/.test(id)).map(Number) : gameLineup.flex?.ids ?? [],
        },
      };
      const save = saveGameLineup(qc, gameId, next);
      qc.setQueryData(gameLineupKey(gameId), next);
      save.catch((err) => {
        if (err instanceof LineupChanged) return void (err.behindRefusal || toast({ variant: "destructive", ...LINEUP_CHANGED, duration: 12000 }));
        toastError(toast, "Couldn't save the flex", err);
        void qc.invalidateQueries({ queryKey: gameLineupKey(gameId) });
      });
      return;
    }
    act((s) => {
      let x = ids ? setFlexIds(s, ids) : s;
      if (choice !== undefined && canSetFlexMinutes(x)) {
        x = setFlexMinutes(x, typeof choice === "number" ? choice : null);
        x = { ...x, settings: { ...x.settings, flexShifts: choice === null ? 0 : Math.max(1, x.settings.flexShifts) } };
      }
      return x;
    });
  };

  const resetGame = async () => {
    // Not while "which game?" is open: Reset clears the game on every device, so pressing it here would wipe the
    // other devices' game before the coach has chosen. Answer first, then reset.
    if (sync.asking()) {
      toast({ title: "Not reset", description: "Choose which game to keep first." });
      return;
    }
    if (!(await confirm({ title: "Reset this game?", description: "The clock, subs and playing time go back to the start, using the Bench Sheet's current setup.", confirmText: "Reset game", variant: "destructive" }))) return;
    setState(null);
    setFoulNote(null);
    clearPendingStats(gameId);
    void sync.clear();
    setSelected(null);
    void fetch(`${BASE}/api/basketball-games/${gameId}/stats`, { method: "DELETE" }).catch(() => undefined);
  };
  const icon = "h-5 w-5";
  const morePage = () => {
    const clockRow = (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border-2 px-3 py-2 pad:px-4">
        <span className="flex items-center gap-3 font-bold pad:text-lg"><Timer className={`${icon} text-primary`} /> Fix the clock</span>
        <span className="flex items-center gap-2">
          {nudge(-1)}
          <span className="min-w-16 text-center font-display text-2xl font-bold tabular-nums">{fmt(view.clockSec)}</span>
          {nudge(1)}
          {stepPicker(false)}
        </span>
      </div>
    );
    const tiles: PageItem[] = [
      ...(view.phase !== "final" && view.phase !== "pregame"
        ? [{ key: "manual", node: <MoreTile icon={<ArrowLeftRight className={icon} />} title="Manual sub" text="Choose who goes in for whom" onClick={() => setManualOpen(true)} /> }]
        : []),
      ...(view.phase !== "final" && !flexIn && (hasFlex || canSetFlexMinutes(view))
        ? [{ key: "flex", node: <MoreTile icon={<Trophy className={icon} />} title="Flex & closing five" text="Who finishes the game" onClick={() => setFlexOpen(true)} /> }]
        : []),
      ...(view.phase !== "final" && !inOvertime && !otNext
        ? [{ key: "rebalance", node: <MoreTile icon={<Scale className={icon} />} title="Rebalance" text="Even out the rest of the game" onClick={() => setRebalanceOpen(true)} /> }]
        : []),
      { key: "timeouts", node: <MoreTile icon={<Hand className={icon} />} title="Timeouts" text={timeoutRule ? `${timeoutRule.count} per ${timeoutRule.per} for each team` : "Set how many each team gets"} onClick={() => setTimeoutOpen("edit")} /> },
      { key: "alerts", node: <MoreTile icon={alertsOn ? <Bell className={icon} /> : <BellOff className={icon} />} title="Sub alerts" text="Chime when it's time to sub" state={alertsOn} onClick={() => (alertsOn ? setAlertsOn(false) : void enableAlerts())} /> },
      { key: "dark", node: <MoreTile icon={dark ? <Moon className={icon} /> : <Sun className={icon} />} title="Dark mode" text="On this device" state={dark} onClick={() => setDark(!dark)} /> },
      { key: "game", node: <Link href={`/games/${gameId}`} className="block min-h-0"><MoreTile icon={<CalendarDays className={icon} />} title="Game page" text="Lineup, rotation and printout" /></Link> },
      { key: "bench", node: <Link href="/bench-sheet" className="block min-h-0"><MoreTile icon={<ClipboardList className={icon} />} title="Bench Sheet" text="The team's usual rotation" /></Link> },
      // A phone has no use for the iPad view, and it would only take a place on the page.
      ...(!framed && pad
        ? [{ key: "ipad", node: <Link href={`/games/${gameId}/display?view=ipad`} className="block min-h-0 [@media(pointer:coarse)]:hidden"><MoreTile icon={<Tablet className={icon} />} title="iPad view" text="See it as on an iPad" /></Link> }]
        : []),
      ...(state && !cantSave ? [{ key: "reset", node: <MoreTile danger icon={<RotateCcw className={icon} />} title="Reset game" text="Start over from the beginning" onClick={() => void resetGame()} /> }] : []),
    ];
    if (!pad) {
      // Phones: nothing scrolls, so the tiles page.
      return (
        <main className="flex min-h-0 flex-1 flex-col gap-2 p-2">
          <FitPages items={[{ key: "clock", node: clockRow }, ...tiles]} label="settings" minColWidth={260} maxCols={3} resetKey="more" />
        </main>
      );
    }
    return (
      <main className="flex flex-1 flex-col gap-3 p-3 pad:min-h-0 pad:p-5 low:gap-2 low:py-2">
        {clockRow}
        <div className="grid gap-2 pad:min-h-0 pad:flex-1 pad:auto-rows-[minmax(0,6.5rem)] pad:grid-cols-2 pad:gap-3 low:gap-2 pad:landscape:grid-cols-3 low:landscape:grid-cols-4">
          {tiles.map((t) => <div key={t.key} className="contents">{t.node}</div>)}
        </div>
      </main>
    );
  };

  // The one-screen iPad layout on its side has no free row at the top, so its messages lie over the sub line's words.
  // After the final whistle that line's box stays, empty, for them: nothing moves at the whistle or when one comes.
  const alertsOver = pad && landscape;
  // A phone on its side has the court and bench side by side: a bar that appears because of a swap goes BELOW that row,
  // so it never pushes a bench card out from under the finger that's tapping it (its button would take the tap).
  const belowCourt = page === "court" ? "side:order-1" : "";
  // Final: overtime, or time that should go back on the clock.
  const finalRow = view.phase === "final" && !clockLocked && canWrite;
  const tied = (view.score?.us ?? 0) === (view.score?.them ?? 0);
  const finalWords = (
    <span>
      {tied ? <span className="font-bold">It's tied. </span> : null}
      <span className="text-muted-foreground">Still time left? Tap + by the clock to put it back.</span>
    </span>
  );
  const overtimeButton = <Button className="shrink-0" variant={tied ? "default" : "outline"} onClick={() => setOvertimeOpen(true)}>Overtime</Button>;
  const courtAlerts: CourtAlert[] = [
    // This device holds a game the other devices don't have, and theirs would have replaced it. Nothing is sent or
    // replaced until the coach chooses (lib/live-sync-engine.ts).
    ...(sync.choice
      ? [
          {
            id: "which-game",
            tone: "red" as const,
            question: true,
            testId: "court-which-game",
            short: "Two games: which one?",
            pill: "Two games",
            full: (
              <span>
                {sync.choice.late
                  ? <>While you couldn't save, the game went on without the changes made here. This device: {gameLabel(sync.choice.mine, now)}. </>
                  : <>This device has a game the other devices don't: {gameLabel(sync.choice.mine, now)}. </>}
                Theirs: {gameLabel(sync.choice.theirs, now)}.
                {/* Keeping it doesn't send it for a coach who can't save: say so, or they'd think it was saved. */}
                {!canWrite && " It can't be saved from this account: ask the head coach for edit access."}
              </span>
            ),
            // After a refusal (\`late\`) the game being played is the one offered first.
            actions: sync.choice.late
              ? [
                  {
                    label: "Use theirs",
                    primary: true,
                    onClick: () => {
                      // The playing time recorded here belongs to the game being given up.
                      clearPendingStats(gameId);
                      sync.useTheirs();
                    },
                  },
                  { label: "Keep mine", onClick: () => {
                  const mine = sync.choice?.mine;
                  if (!canWriteRef.current) setKeptHere(true);
                  sync.keepMine();
                  // The playing time goes with it (it is only sent when something changes).
                  if (mine && canWriteRef.current) syncGameStats(gameId, mine);
                } },
                ]
              : [
                  { label: canWrite ? "Keep this one" : "Keep it here", primary: true, onClick: () => {
                  const mine = sync.choice?.mine;
                  if (!canWriteRef.current) setKeptHere(true);
                  sync.keepMine();
                  // The playing time goes with it (it is only sent when something changes).
                  if (mine && canWriteRef.current) syncGameStats(gameId, mine);
                } },
                  {
                    label: "Use the other",
                    onClick: () => {
                      // The playing time recorded here belongs to the game being put aside.
                      clearPendingStats(gameId);
                      sync.useTheirs();
                    },
                  },
                ],
          },
        ]
      : []),
    // The server refused a save: said as what it is, never as "offline".
    ...(sync.refused
      ? [{
          id: "save-refused",
          tone: "red" as const,
          testId: "court-save-refused",
          short: sync.refused.why === "signed-out" ? "Signed out: not saved" : sync.refused.why === "left-team" ? "Not on this team: not saved" : sync.refused.why === "other-team" ? "Other team open: not saved" : "Not saved",
          pill: sync.refused.why === "signed-out" ? "Signed out" : "Not saved",
          full: refusedNote({ ...sync.refused, teamName: gameTeam?.kind === "on" ? gameTeam.teamName : null }),
          actions:
            sync.refused.why === "no-access"
              ? [{ label: "Show the saved game", primary: true, onClick: () => void sync.useSaved() }]
              : sync.refused.why === "other-team" && gameTeam?.kind === "on"
                ? [{ label: `Switch back to ${gameTeam.teamName || "this team"}`, primary: true, onClick: () => switchTeam.mutate(gameTeam.ownerUserId) }]
                : [],
        }]
      : []),
    // Not known yet whether this coach can save: Start is off, and this says why.
    ...(checkingAccess && saysChecking
      ? [{ id: "checking-access", tone: "amber" as const, testId: "court-checking-access", short: "Checking your access", pill: "Checking", full: CHECKING_NOTE, actions: [{ label: "Try again", primary: true, onClick: () => askRole(true) }] }]
      : []),
    // The sign-in ended before the role was known: Start stays off, and this says what to do.
    ...(signedOut
      ? [{ id: "signed-out", tone: "amber" as const, testId: "court-signed-out", short: "Signed out", pill: "Signed out", full: SIGNED_OUT_NOTE, actions: [{ label: "Sign in", primary: true, onClick: () => void goSignIn() }] }]
      : []),
    // The game was deleted (on the game page or the schedule, maybe on another device). Nothing here is saved, so it
    // can't be hidden.
    ...(sync.gone
      ? [{ id: "deleted", tone: "red" as const, noHide: true, short: "This game was deleted", pill: "Deleted", full: "This game was deleted, so nothing here is saved.", actions: [{ label: "Back to the schedule", primary: true, onClick: () => goTo("/games") }] }]
      : []),
    // Another coach chose their device's game over the one this screen was showing.
    ...(sync.takenOver
      ? [{ id: "taken-over", tone: "amber" as const, noHide: true, testId: "court-taken-over", short: "Another device's game is in", pill: "Replaced", full: takenOverNote(sync.takenOver.name, gameLabel(sync.takenOver.state, now)), actions: [{ label: "OK", primary: true, onClick: sync.dismissTakenOver }] }]
      : []),
    // The game was reset on another device: this screen went back to before the start too (lib/live-reset-note).
    ...(resetElsewhere
      ? [{ id: "reset-elsewhere", tone: "amber" as const, noHide: true, testId: "court-reset-elsewhere", short: "Reset on another device", pill: "Reset", full: resetNote(resetElsewhere), actions: [{ label: "OK", primary: true, onClick: () => setResetElsewhere(null) }] }]
      : []),
    // Both coaches changed something at once.
    ...(sync.conflict
      ? [{ id: "conflict", tone: "amber" as const, noHide: true, short: `Replaced ${sync.conflict.name}'s change`, pill: "Replaced", full: `Your change replaced ${sync.conflict.name}'s (${sync.conflict.change}).`, actions: [{ label: "Undo", onClick: sync.undoConflict }, { label: "OK", primary: true, onClick: sync.dismissConflict }] }]
      : []),
    // Fewer than five on court and someone could come in: the coach picks who.
    ...(short > 0 && view.phase !== "pregame"
      ? [{ id: "short", tone: "red" as const, short: `Only ${onIds.size} on court`, pill: `${onIds.size} on court`, full: `Only ${onIds.size} on court`, actions: [{ label: "Add a player", primary: true, onClick: () => setAddOpen(true) }] }]
      : []),
    // Start was tapped but nothing was played, and Set Lineup is different now.
    ...(newLineup && canWrite
      ? [{ id: "new-lineup", tone: "amber" as const, short: "Set Lineup has changed", pill: "New lineup", full: "Set Lineup is different from this game.", actions: [{ label: "Use the new lineup", primary: true, onClick: () => { setState(newLineup); setSelected(null); } }] }]
      : []),
    ...(!sync.online
      ? [{
          id: "offline",
          tone: "amber" as const,
          short: "Offline",
          pill: "Offline",
          // Only promised when it's true: a view-only coach's changes stay on this device.
          full: canWrite ? "Offline: changes are saved here and sync when you reconnect." : cantSave ? "Offline: the game will catch up here when you reconnect." : "Offline: you're view-only, so changes made here stay on this device.",
          actions: [],
        }]
      : []),
    // This coach can't save here: said all game long, before Start too.
    ...(cantSave
      ? [{ id: "cant-save", tone: "amber" as const, testId: "court-cant-save", short: "View only: not saved", pill: "View only", full: CANT_SAVE_NOTE, actions: [] }]
      : []),
  ];

  // Phones: "the lineup changed from the plan" has no row of its own; Rebalance and Keep sit in the sub line.
  const planAsk = !pad && !!view.offPlan && view.phase !== "final" && !due && !inOvertime && !otNext;

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-background text-foreground pad:fixed pad:inset-0 pad:min-h-0 pad:overflow-hidden pad:overscroll-none">
      {/* Phones: messages about the game, outside the page's scroll box (so never over anything in it): below it (CSS
          order), above the tabs. A short computer window (a mouse) has them above it. */}
      {!pad && (
        <div ref={setAlertsSlot} className="shrink-0 phone:order-1">
          <CourtAlerts place="slot" quiet={flat} alerts={courtAlerts} pillsHost={pillsHost} />
        </div>
      )}
      {/* Everything that scrolls on a phone. On an iPad these two boxes don't exist for layout (display: contents):
          the one-screen layout is exactly as before. */}
      <div ref={setScrollBox} tabIndex={-1} className="min-h-0 flex-1 overflow-hidden outline-none pad:contents">
      <div ref={setScrollGap} aria-hidden="true" className="pad:hidden" />
      <div className="flex h-full flex-col pad:contents">
      {squeezedPad && (
        <div role="status" className="flex shrink-0 items-center gap-2 bg-amber-300 px-3 text-sm font-semibold text-amber-950" style={{ paddingTop: "max(0.375rem, env(safe-area-inset-top))", paddingBottom: "0.375rem" }}>
          <span className="min-w-0 flex-1">
            {/* From the home screen there's no aA menu. */}
            {window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone
              ? "This screen is too small for the iPad layout. Make Lineup Lab full screen."
              : <>This screen is too small for the iPad layout. If Safari is zoomed in, tap <span className="font-bold">aA</span> in the address bar and choose 100%. If Safari shares the screen, make it full screen.</>}
          </span>
          <button type="button" className="h-9 shrink-0 rounded-md px-3 font-bold underline" onClick={() => setTooSmallHidden(true)}>OK</button>
        </div>
      )}
      {/* Scoreboard: the score on either side of the clock. Team colors, dark in both modes. */}
      <header
        ref={headerRef}
        className="relative shrink-0 border-b-4 border-[var(--board-stripe,hsl(var(--accent)))] bg-[var(--board,#0b1220)] pb-2 text-white pad:pb-3 low:pb-1.5"
        style={{
          // The app runs full-screen on iPad/iPhone with a see-through status bar.
          paddingTop: "max(0.5rem, env(safe-area-inset-top))",
          paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
          paddingRight: "max(0.75rem, env(safe-area-inset-right))",
        }}
      >
        {(tight || flat) && page !== "court" ? (
          <div className="flex items-center gap-1.5">
            <Link href={`/games/${gameId}`}>
              <Button variant="ghost" size="sm" aria-label="Exit" className="h-9 w-8 px-0 text-white/80 hover:bg-white/10 hover:text-white"><ArrowLeft className="h-5 w-5" /></Button>
            </Link>
            <div ref={setPillsHost} className="flex" />
            {stripSide("us")}
            <div className="flex shrink-0 flex-col items-center">
              <span className="text-[0.6rem] font-bold uppercase leading-none tracking-widest text-white/70">{halfLabel}</span>
              <span className="font-display text-2xl font-bold leading-tight tabular-nums text-[var(--board-highlight,#fcd34d)]">{fmt(view.clockSec)}</span>
            </div>
            {/* Pause, or carry on after a pause. Starting a half, overtime and the end are on Court. */}
            {!clockLocked && view.runningSince ? (
              <Button aria-label="Pause" onClick={() => act(stopClock)} className={`h-10 w-10 shrink-0 border px-0 ${onBoard}`}><Pause className="h-5 w-5" /></Button>
            ) : !clockLocked && view.phase === "live" && view.clockSec > 0 && !cantSave ? (
              <Button aria-label="Resume" onClick={() => { void enableAlerts(); act(startClock); }} className="h-10 w-10 shrink-0 bg-white px-0 text-black hover:bg-white/90"><Play className="h-5 w-5" /></Button>
            ) : null}
            {stripSide("them")}
          </div>
        ) : flat ? (
          <>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3">
              <div className="flex flex-col items-center gap-1 self-stretch">
                <Link href={`/games/${gameId}`}>
                  <Button variant="ghost" size="sm" aria-label="Exit" className="h-9 w-9 px-0 text-white/80 hover:bg-white/10 hover:text-white"><ArrowLeft className="h-5 w-5" /></Button>
                </Link>
                {/* Hidden messages' pills, under Exit: never over a team's name. */}
                <div ref={setPillsHost} className="flex flex-col items-center gap-1" />
              </div>
              {flatSide("us")}
              <div className="flex w-[9.5rem] flex-col items-center gap-1">
                <div className="flex items-center gap-2">
                  <span className="whitespace-nowrap text-[0.65rem] font-bold uppercase tracking-widest text-white/70">{halfLabel}</span>
                  {clockFace(true)}
                </div>
                <div className="flex gap-1.5 self-stretch">{runButtons(true)}</div>
              </div>
              {flatSide("them")}
            </div>
            {basketRow()}
          </>
        ) : (
        <>
        <Link href={`/games/${gameId}`} className="absolute left-2 z-10">
          <Button variant="ghost" size="sm" className="gap-1 px-2 text-white/80 hover:bg-white/10 hover:text-white"><ArrowLeft className="h-4 w-4" /> Exit</Button>
        </Link>
        {/* Phones: hidden messages' pills, in the empty part of the Exit row (they scroll with it, like Exit). */}
        <div ref={setPillsHost} className="absolute left-[4.5rem] z-10 flex" />
        <div className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-x-3 ${tight ? "pt-6" : "pt-7"} pad:items-center pad:gap-x-4 pad:portrait:pt-6 pad:landscape:pt-0`}>
          {scoreSide("us")}
          {/* Phones: one width whatever the button says, so the score buttons never shrink. */}
          <div className="flex w-[7.25rem] flex-col items-center gap-1.5 pad:w-auto pad:gap-2 low:gap-1">
            <div className="flex items-center gap-3">
              <span className="whitespace-nowrap text-xs font-bold uppercase tracking-widest text-white/70 pad:text-sm">{halfLabel}</span>
              {/* How far − and + move the clock. Phones: the row under the scores. */}
              <span className="hidden pad:block">{stepPicker(true)}</span>
            </div>
            <div className="flex items-center gap-2">
              {nudge(-1, `hidden pad:inline-flex ${onBoard}`)}
              {clockFace(false)}
              {nudge(1, `hidden pad:inline-flex ${onBoard}`)}
            </div>
            <div className="flex flex-col gap-1.5 self-stretch pad:flex-row pad:gap-2">
              {runButtons(false)}
            </div>
          </div>
          {scoreSide("them")}
        </div>
        {/* Phones: both teams' fouls this period, and the bonus. (Fixing the clock is on More.) */}
        {foulsRow()}
        {basketRow()}
        </>
        )}
      </header>






      <PlaysViewer
        open={page === "plays"}
        onClose={() => setPage("court")}
        exitHref={`/games/${gameId}`}
        canEdit={canWrite}
        defaultLayout={view.settings.groupLayout}
        benchSide={benchSideNow(view, view.benchSide ?? benchLocal)}
        onBenchSide={(side) => {
          // Saved as the first half's side; it flips on its own after halftime.
          const first = benchSideNow(view, "left") === "left" ? side : side === "left" ? "right" : "left";
          setBenchLocal(first);
          try {
            localStorage.setItem(`lineuplab:bench-side:${gameId}`, first);
          } catch {
            // storage unavailable
          }
          if (state) setState({ ...state, benchSide: first });
        }}
        namesBySpot={Object.fromEntries(spots.filter((x) => x.spot !== null).map((x) => [x.spot, nameOf(x.id)]))}
        clockRunning={view.runningSince !== null}
        note={
          view.phase === "live" && view.runningSince === null && view.timeoutBy
            ? `${teamNames[view.timeoutBy]} timeout${timeoutRule ? ` (${timeoutsLeft(view, view.timeoutBy, timeoutRule)} left)` : ""} · clock stopped at ${fmt(view.clockSec)}`
            : null
        }
        onPauseClock={() => act(stopClock)}
      />

      {view.phase === "pregame" && needsLineup && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-amber-100 px-3 py-3 text-amber-950 pad:px-5 dark:bg-amber-900/40 dark:text-amber-100">
          <span className="font-semibold">Set this game's lineup first: who's here and how many sub at a time.</span>
          <Link href={`/games/${gameId}`}><Button size="sm">Set Lineup</Button></Link>
        </div>
      )}

      {addOpen && short > 0 && (
        <AddPlayerDialog
          onCourt={onIds.size}
          bench={benchByOwed(benchIds)}
          nameOf={nameOf}
          timeOf={(id) => fmt(view.playedSec[id] ?? 0)}
          onPick={(id) => {
            act((s, t) => addToCourt(s, t, id));
            setAddOpen(false);
          }}
          onClose={() => setAddOpen(false)}
        />
      )}

      {/* Final: overtime, or time that should go back on the clock. */}
      {/* (An iPad on its side has it in the sub line's box instead: see below.) */}
      {finalRow && !alertsOver && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-muted/60 px-3 py-2 pad:px-5">
          {finalWords}
          {overtimeButton}
        </div>
      )}
      {overtimeOpen && view.phase === "final" && (
        <OvertimeDialog
          onAdd={(minutes) => {
            act((s) => addOvertime(s, minutes));
            setOvertimeOpen(false);
          }}
          onClose={() => setOvertimeOpen(false)}
        />
      )}

      {/* iPad: messages about the game itself lie over the page, which doesn't scroll there
          (components/basketball/court-alerts.tsx). On its side they lie over the words of the sub line below instead,
          because its top row is full. Phones have them in the slot above the scroll box. */}
      {pad && !alertsOver && <CourtAlerts place="top" alerts={courtAlerts} />}
      {/* iPad on its side, after the final whistle: the sub line's box stays, with the final row in it, so nothing
          moves at the whistle; messages lie over its words as they did over the sub line's. */}
      {alertsOver && view.phase === "final" && (
        <div className="flex shrink-0 items-center gap-x-4 bg-muted/60 px-3 py-2 pad:min-h-[4.25rem] pad:px-5 low:min-h-0 low:py-1">
          <div className="relative min-w-0 flex-1 text-base leading-snug pad:text-lg">
            <CourtAlerts place="over" alerts={courtAlerts} />
            {finalRow ? finalWords : <span aria-hidden="true">&nbsp;</span>}
          </div>
          {finalRow ? overtimeButton : <span aria-hidden="true" className="h-10 w-0" />}
        </div>
      )}

      {/* Sub banner */}
      {view.phase !== "final" && (
        <div
          role="status"
          aria-live="assertive"
          className={`flex shrink-0 items-center justify-between gap-2 px-3 ${planAsk && !flat ? "flex-wrap gap-y-1" : ""} ${flat || tight ? "py-1" : "py-1.5"} pad:flex-wrap pad:py-2 pad:min-h-[4.25rem] low:min-h-0 low:py-1 pad:gap-x-4 pad:px-5 pad:landscape:flex-nowrap ${
            due ? "sub-due bg-amber-400 text-black" : headsUp || pickFlexSoon ? "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" : "bg-muted/60"
          }`}
        >
          <div className={`relative min-w-0 flex-1 text-sm leading-snug pad:flex-initial ${planAsk && !flat ? "basis-full" : ""} ${tight ? "" : "min-[400px]:text-base"} pad:text-lg pad:landscape:flex-1`}>
            {alertsOver && <CourtAlerts place="over" quiet={due} alerts={courtAlerts} />}
            {due ? (
              <>
                <span className={`mr-1.5 font-display font-bold uppercase pad:text-2xl ${pad ? "text-xl" : "text-base"}`}>{flexNext ? "Closing five now" : "Sub now"}</span>
                {subLine("SUB NOW")}
              </>
) : otNext || inOvertime ? (
              <span className="font-semibold">Overtime. You choose the subs.</span>
            ) : flexIn && flexPicked ? (
              <span className="font-semibold">Your closing five are in. No more planned subs.</span>
            ) : pickFlexSoon ? (
              <span className="font-semibold">Flex starts in {fmt(toFlex!)}. Pick your closing five.</span>
            ) : flex ? (
              <>
                <span className="mr-2 font-display text-xl font-bold uppercase">Flex</span>
                Coach's pick. Fewest minutes: {joinNames(minutes.filter((p) => !view.outIds.includes(p.id) && (view.playedSec[p.id] ?? 0) <= fewest + 1).map((p) => nameOf(p.id)))}
              </>
            ) : upcoming.in.length > 0 && toNext !== null ? (
              <>
                <span className="font-semibold">{flexNext ? "Closing five" : mine ? "Your sub" : "Next sub"} at {fmt(view.clockSec - toNext)}</span>
                <span className="text-muted-foreground"> (in {fmt(toNext)})</span>
                <span className="mx-2">·</span>
                {subLine(`Next sub at 00:00 (in 0:00) ·`)}
              </>
            ) : mine && toNext !== null ? (
              <span className="font-semibold">You're keeping these five on at {fmt(view.clockSec - toNext)}.</span>
            ) : view.phase === "halftime" ? (
              <span className="font-semibold">{periodCount === 4 && view.half !== 2 ? `End of Q${view.half}.` : "Halftime."} Subs carry on {periodCount === 4 ? `in Q${view.half + 1}` : "in the 2nd half"}. <span className="font-normal text-muted-foreground">Still time left? Tap + by the clock.</span></span>
            ) : (
              <span className="text-muted-foreground">No more planned subs this half.</span>
            )}
          </div>
          <div className={`flex shrink-0 gap-1.5 pad:gap-2 pad:flex-nowrap ${pad ? "" : "[&_button]:h-9 [&_button]:px-2.5"} ${planAsk && !flat ? "ml-auto" : ""}`}>
            {due ? (
              <>
                <Button onClick={subMade} className="h-10 bg-black text-white hover:bg-black/80 pad:h-11 pad:px-8">Sub made</Button>
                <Button variant="outline" onClick={() => act(skipSub)} className="border-black/40 bg-transparent text-black hover:bg-black/10">Skip</Button>
              </>
            ) : (
              upcoming.in.length > 0 && view.phase !== "pregame" && (
                <Button variant="outline" onClick={subMade} className="gap-1"><ChevronsRight className="h-4 w-4" /> Sub now</Button>
              )
            )}
            {otNext && !clockLocked && <Button variant="outline" onClick={() => act(cancelOvertime)}>No overtime</Button>}
            {view.phase !== "pregame" && (
              <Button
                variant="outline"
                onClick={() => setManualOpen(true)}
                // Phones: on the Subs and More tabs, so the sub line keeps its words on as few lines as it can.
                className={`hidden px-3 pad:inline-flex ${due ? "border-black/40 bg-transparent text-black hover:bg-black/10" : ""}`}
              >
                Manual sub
              </Button>
            )}
            {hasFlex && !inOvertime && !otNext && !flexIn && (!due || flexNext) && view.half + (view.phase === "halftime" ? 1 : 0) >= periodCount && (
              <Button variant={pickFlexSoon || (flex && !flexPicked) ? "default" : "outline"} onClick={() => setFlexOpen(true)} className={`gap-1 ${flexNext || pickFlexSoon ? "" : "hidden sm:inline-flex"}`}>
                {flexPicked ? <Check className="h-4 w-4" /> : null} {due ? "Change" : "Closing five"}
              </Button>
            )}
            {/* A phone on its side: "the lineup changed from the plan" has no row of its own; its two answers sit here. */}
            {planAsk && (
              <>
                <Button variant="outline" onClick={() => setRebalanceOpen(true)} aria-label="The lineup changed from the plan. Rebalance rest of game" className="gap-1 border-sky-600 px-2.5 text-sky-900 dark:text-sky-100">
                  <Scale className="h-4 w-4" /> <span className={flat ? "max-[759px]:sr-only" : ""}>Rebalance</span>
                </Button>
                <Button variant="ghost" onClick={() => setState({ ...(state ?? view), offPlan: false })} aria-label="Keep the plan" className="px-2">
                  <X className="h-4 w-4" />
                </Button>
              </>
            )}
            <Button variant="outline" onClick={() => act(undoLast)} disabled={view.undo.length === 0} aria-label="Undo" className="gap-1 px-3"><Undo2 className="h-4 w-4" /> <span className={flat ? "sr-only" : "hidden sm:inline"}>Undo</span></Button>
          </div>
        </div>
      )}

      {/* Pairing rules (Settings → Rotation) the five on court break right now. */}
      {setup && view.phase !== "final" && (() => {
        const problems = pairingProblems(
          onCourtIds(view),
          { neverTogether: setup.rules.neverTogether ?? [], atLeastOne: setup.rules.atLeastOne ?? [] },
          new Set(view.players.filter((p) => !view.outIds.includes(p.id)).map((p) => p.id)),
          nameOf,
        );
        if (problems.length === 0) return null;
        return (
          <div className={`flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-amber-50 px-3 py-1.5 text-amber-950 pad:px-5 dark:bg-amber-950/40 dark:text-amber-100 ${belowCourt}`}>
            <span className="font-semibold">Pairing rule: {problems.map((p) => p.text).join("; ")}.</span>
            {!inOvertime && !otNext && <Button size="sm" variant="outline" onClick={() => setRebalanceOpen(true)}>Rebalance rest of game</Button>}
          </div>
        );
      })()}

      {/* After subs the plan didn't call for: offer to even out the rest of the game. */}
      {view.offPlan && view.phase !== "final" && !inOvertime && !otNext && pad && (
        <div className={`flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-sky-50 px-3 py-1.5 text-sky-950 pad:px-5 dark:bg-sky-950/40 dark:text-sky-100 ${belowCourt}`}>
          <span className="font-semibold">The lineup changed from the plan.</span>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setRebalanceOpen(true)}>Rebalance rest of game</Button>
            <Button size="sm" variant="ghost" onClick={() => setState({ ...(state ?? view), offPlan: false })}>Keep the plan</Button>
          </div>
        </div>
      )}

      {timeoutOpen === "who" && (
        <WhoCalledDialog
          state={view}
          rule={timeoutRule}
          names={teamNames}
          clock={fmt(view.clockSec)}
          onPick={(team) => {
            act((s, t) => callTimeout(s, t, team));
            // Stay on this page; Plays is one tap away in the bottom bar.
            setTimeoutOpen(null);
          }}
          onNone={() => setTimeoutOpen(null)}
        />
      )}
      {timeoutOpen === "edit" && (
        <TimeoutsDialog
          gameId={gameId}
          state={view}
          names={teamNames}
          canWrite={canWrite}
          onAdd={(team) => setState(addTimeout(state ?? view, team))}
          onTakeBack={(team, per) => setState(takeBackTimeout(state ?? view, team, per))}
          onError={(err) => toastError(toast, "Couldn't save the timeouts", err)}
          onClose={() => setTimeoutOpen(null)}
        />
      )}

      {manualOpen && view.phase !== "final" && (
        <ManualSubDialog
          key={[[...onIds].sort(), [...availableIds].sort()].join("|")} // another coach made a change: start from who's here now
          onCourt={spots.map((x) => x.id)}
          bench={availableIds.filter((id) => !onIds.has(id)).sort((a, b) => owed(b) - owed(a) || nameOf(a).localeCompare(nameOf(b)))}
          nameOf={nameOf}
          timeOf={(id) => fmt(view.playedSec[id] ?? 0)}
          saved={mine && pairs}
          planPairs={nextSubPairs(setNextFive(view, []))}
          pairsFor={(ids) => pairsForFive(view, ids)}
          nextAt={toNext !== null && !flexNext ? fmt(view.clockSec - toNext) : null}
          due={view.subsMade < shift}
          onNow={(ids, chosen) => {
            takeSpots(chosen);
            act((s, t) => manualSub(s, t, ids, chosen));
            setManualOpen(false);
          }}
          onNext={(ids, chosen) => {
            act((s) => setNextFive(s, ids, chosen));
            setManualOpen(false);
          }}
          onBackToPlan={() => {
            act((s) => setNextFive(s, []));
            setManualOpen(false);
          }}
          onClose={() => setManualOpen(false)}
        />
      )}

      {flexOpen && (
        <FlexFiveDialog
          players={availableIds
            .map((id) => ({ id, name: nameOf(id), detail: fmt(view.playedSec[id] ?? 0), onCourt: onIds.has(id) }))
            .sort((a, b) => owed(b.id) - owed(a.id) || a.name.localeCompare(b.name))}
          initial={view.flexIds ?? []}
          suggested={[...availableIds].sort((a, b) => owed(b) - owed(a)).slice(0, 5)}
          detailLabel="minutes played so far; most owed time is first"
          suggestFrom={
            canWrite
              ? {
                  gameId,
                  roles: Object.fromEntries(view.players.map((p) => [p.id, p.role === "guard" || p.role === "front" ? p.role : undefined])),
                  guardSpots: view.settings.guardSpots,
                  frontSpots: view.settings.frontSpots,
                }
              : undefined
          }
          length={
            canSetFlexMinutes(view) ? (
              <div>
                <div className="mb-1 text-sm font-semibold">Flex at the end of the game</div>
                <FlexLengthField
                  value={view.settings.flexMinutes ?? (hasFlex ? "shift" : null)}
                  maxMinutes={view.settings.halfMinutes}
                  onChange={(v) => saveFlex({ choice: v })}
                />
              </div>
            ) : undefined
          }
          onClose={() => setFlexOpen(false)}
          onSave={(ids) => {
            saveFlex({ ids });
            setFlexOpen(false);
          }}
          onPutIn={
            hasFlex && view.phase === "live" && view.half === periodCount
              ? (ids) => {
                  act((s, t) => applyFlex(setFlexIds(s, ids), t));
                  setFlexOpen(false);
                }
              : undefined
          }
        />
      )}

      {rebalanceOpen && setup && (
        <RebalanceDialog
          view={view}
          targets={targets}
          rules={rebalanceRules(setup.rules)}
          nameOf={nameOf}
          onClose={() => setRebalanceOpen(false)}
          onApply={(plan) => {
            act((s, t) => applyRebalance(s, t, plan));
            setRebalanceOpen(false);
          }}
        />
      )}

      {page === "players" && playersPage()}
      {page === "subs" && (
        <AllSubs
          view={view}
          targets={targets}
          nameOf={nameOf}
          canEdit={canWrite}
          onSavePlan={(plan) => act((s, t) => applyRebalance(s, t, plan))}
          onRebalance={() => setRebalanceOpen(true)}
          onManual={() => setManualOpen(true)}
          onFlex={!flexIn && (hasFlex || canSetFlexMinutes(view)) ? () => setFlexOpen(true) : null}
          phone={!pad}
        />
      )}
      {page === "more" && morePage()}
      {page === "stats" && roleCanWrite && <CourtStats live={statsLog} nameOf={nameOf} />}
      {(page === "court" || page === "plays") && (
      <DndContext
        sensors={sensors}
        // The drop goes to the tile under the finger, not to wherever the dragged row's box overlaps most
        // (a bench row is far wider than a court tile, so its box reached the neighbouring spot).
        collisionDetection={pointerWithin}
        // A drag never scrolls the page by itself. Near the screen's edge (a phone held sideways is only ~70 px of
        // court between the scoreboard and the tabs) it used to, and the tile the finger was over moved away, so
        // the drop did nothing or landed where a bar had been.
        autoScroll={false}
        onDragStart={(e: DragStartEvent) => {
          setDragging(String(e.active.id).replace(/^player:/, ""));
          taps.dragStart();
          setFoulNote(null);
        }}
        onDragMove={({ delta }) => taps.dragMove(delta)}
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
      <TileTaps.Provider value={taps}>
      <main
        ref={setCourtMain}
        className={pad
          ? "pad:grid pad:min-h-0 pad:flex-1 pad:gap-3 pad:px-5 pad:py-3 low:py-1.5 pad:portrait:grid-rows-[minmax(0,1fr)_auto] pad:landscape:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] pad:landscape:grid-rows-1"
          : "flex min-h-0 flex-1 flex-col gap-1.5 p-2"}
      >
        {pad ? (
          // iPad: the court, as big as the space allows, keeping its shape.
          <section className="pad:flex pad:min-h-0 pad:items-center pad:justify-center pad:[container-type:size]" aria-label="On court">
            <div className="aspect-[500/470] pad:mx-0 pad:w-[min(100cqw,calc(100cqh*500/470))]">
              <HalfCourt spots={spots} nameOf={nameOf} selected={selected} foulCount={(id) => foulsOf(view, id)} minutesOf={(id) => fmt(view.playedSec[id] ?? 0)} onTap={tapPlayer} />
            </div>
          </section>
        ) : null}

        {/* Phones: who's in the game and the bench, side by side, as tappable rows (no drawn court). */}
        <div
          className={pad ? "contents" : "grid min-h-0 flex-1 overflow-hidden"}
          style={pad ? undefined : lists.stacked ? { gridTemplateColumns: "minmax(0, 1fr)", rowGap: 6, alignContent: "start" } : { gridTemplateColumns: `${lists.inPx}px minmax(0, 1fr)`, columnGap: 8, alignContent: "start" }}
        >
          {!pad && (
            <section className="flex min-h-0 flex-col gap-1" aria-label="On court">
              {lists.headings && <h2 className="h-4 shrink-0 text-xs font-bold uppercase leading-4 tracking-wider text-muted-foreground">In the game</h2>}
              <ul
                className="grid gap-1.5"
                style={{ gridTemplateColumns: `repeat(${lists.inCols}, minmax(0, 1fr))`, gridAutoRows: `${lists.rowPx}px` }}
              >
                {spots
                  .slice()
                  .sort((x, y) => (x.spot ?? 9) - (y.spot ?? 9))
                  .map(({ spot, id }) => (
                    <InGameRow key={id} id={id} spot={spot} name={nameOf(id)} labels={lists.spotLabels} goingOut={upcoming.out.includes(id)} selected={selected === id} fouls={foulsOf(view, id)} minutes={fmt(view.playedSec[id] ?? 0)} onTap={tapPlayer} />
                  ))}
              </ul>
            </section>
          )}

          {/* Bench, most owed first. Phones: a page of rows, Back / Next in the last cell when there's more. */}
          <section className={`flex min-h-0 flex-col gap-1.5 ${pad ? "" : "gap-1"}`} aria-label="Bench">
            {pad && spots.some((s) => s.spot === null) && (
              <p className="text-center text-sm">Also on court: {joinNames(spots.filter((s) => s.spot === null).map((s) => nameOf(s.id)))}</p>
            )}
            {(pad || lists.headings) && (
              <h2 className={pad ? "hidden font-display text-xl font-bold uppercase pad:landscape:block low:landscape:hidden" : "h-4 shrink-0 text-xs font-bold uppercase leading-4 tracking-wider text-muted-foreground"}>
                Bench{!pad && lists.pages > 1 && <span className="ml-1 font-normal normal-case tracking-normal">{benchPageNow + 1} of {lists.pages}</span>}
              </h2>
            )}
            {benchIds.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody on the bench.</p>
            ) : (
              <div className={pad ? "contents" : "flex min-h-0 gap-1.5"}>
              <ul
                className={pad
                  ? `grid w-full gap-1.5 pad:grid-cols-2 pad:auto-rows-[3.25rem] pad:landscape:min-h-0 pad:landscape:flex-1 pad:landscape:auto-rows-[minmax(0,4.5rem)] ${benchIds.length > 7 ? "pad:landscape:grid-cols-2" : "pad:landscape:grid-cols-1"}`
                  : "grid min-w-0 flex-1 content-start gap-1.5"}
                style={pad ? undefined : { gridTemplateColumns: `repeat(${lists.benchCols}, minmax(0, 1fr))`, gridAutoRows: `${lists.rowPx}px` }}
              >
                {(pad ? benchIds : benchShown).map((id) => (
                  <BenchRow
                    key={id}
                    id={id}
                    name={nameOf(id)}
                    role={roleOf(id)}
                    comingIn={upcoming.in.includes(id)}
                    selected={selected === id}
                    onTap={tapPlayer}
                    compact={!pad}
                    minutes={fmt(view.playedSec[id] ?? 0)}
                    status={pace.get(id)?.status}
                    pace={benchIds.length > 7 ? undefined : pace.get(id)}
                  />
                ))}
                {!pad && lists.pager === "cell" && <li className="flex min-h-0 gap-1.5">{benchPager()}</li>}
              </ul>
              {!pad && lists.pager === "row" && (
                <div className="flex shrink-0 gap-1.5" style={{ width: PAGER_ROW_PX, height: lists.rowPx }}>{benchPager()}</div>
              )}
              {!pad && lists.pager === "strip" && (
                <div className="flex shrink-0 flex-col gap-1.5" style={{ width: PAGER_PX, height: lists.benchRows * lists.rowPx + (lists.benchRows - 1) * 6 }}>{benchPager()}</div>
              )}
              </div>
            )}
            {pad && outZone()}
          </section>
        </div>
        {/* Phones: the drop-to-take-out zone and the tapped player's buttons sit over the scoreboard, never in
            the lists' space, so starting a drag or a tap moves nothing. Score and foul notes stay at the bottom. */}
        {!pad && <PhoneOutZone active={dragging !== null} bar={selected && onIds.has(selected) ? courtBar() : null} />}
        {!pad && !(selected && onIds.has(selected)) && dragging === null && courtBar() && (
          <div className="fixed inset-x-0 bottom-[calc(3.5rem+var(--court-nav-pad,env(safe-area-inset-bottom))+var(--court-alerts-h,0px))] z-20 flex h-14 items-center gap-2 border-t bg-background px-2">{courtBar()}</div>
        )}
      </main>
      <DragOverlay dropAnimation={null} modifiers={[underFinger]}>
        {dragging && (
          <div className={DRAG_COPY_BOX}>
            <span className="whitespace-nowrap rounded-full border-2 border-primary bg-background px-3 py-1.5 text-lg font-bold shadow-lg">{nameOf(dragging)}</span>
          </div>
        )}
      </DragOverlay>
      </TileTaps.Provider>
      </DndContext>
      )}

      {/* What another coach just did, for a few seconds, just above the bottom bar so nothing moves or is covered. */}
      {sync.activity && !sync.activity.mine && now - sync.activity.at < 8000 && (
        <div
          className={`pointer-events-none fixed inset-x-0 ${
            // Over the selected player's bar on a phone (3.5rem tall), so the bar's buttons stay readable.
            !pad && page === "court" && selected && onIds.has(selected) && dragging === null
              ? "bottom-[calc(7.25rem+var(--court-nav-pad,env(safe-area-inset-bottom))+var(--court-alerts-h,0px))]"
              : "bottom-[calc(4rem+var(--court-nav-pad,env(safe-area-inset-bottom)))] phone:bottom-[calc(4rem+var(--court-nav-pad,env(safe-area-inset-bottom))+var(--court-alerts-h,0px))]"
          } z-30 flex justify-center pad:bottom-[calc(4.75rem+var(--court-nav-pad,env(safe-area-inset-bottom)))]`}
          aria-live="polite"
        >
          <span className="max-w-[90%] truncate rounded-full bg-foreground px-3 py-1 text-sm text-background shadow-lg"><span className="font-bold">{sync.activity.name}</span>: {sync.activity.change}</span>
        </div>
      )}
      {scorerPopup()}
      </div>
      </div>
      <CourtNav page={page} onPage={setPage} stats={roleCanWrite} />
    </div>
  );
}
