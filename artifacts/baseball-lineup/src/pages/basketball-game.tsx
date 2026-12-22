import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useRoute } from "wouter";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  getGetGameQueryKey,
  getListGamesQueryKey,
  useGetGame,
} from "@workspace/api-client-react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  ClipboardList,
  Edit,
  ArrowLeftRight,
  ListOrdered,
  Loader2,
  MapPin,
  Printer,
  Share2,
  Shuffle,
  Trophy,
  Tv,
  Users,
  Wand2,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EditGameDialog } from "@/components/edit-game-dialog";
import { GameSheetPrint } from "@/components/basketball/game-sheet-print";
import { shortNames } from "@/lib/short-names";
import { LineupColumns, type BenchTile, type FloorTile } from "@/components/basketball/lineup-columns";
import { useToast } from "@/hooks/use-toast";
import { changedSinceOpened, openedWith, type Opened } from "@/lib/opened-with";
import { usePermission } from "@/hooks/use-permission";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { toastError } from "@/lib/toast-error";
import { QuickScoreDialog } from "@/components/quick-score-dialog";
import { LimitWarning } from "@/components/basketball/limit-warning";
import { handEditProblem, planRows, toSave, tradeInShift } from "@/lib/basketball-plan-edit";
import { noSubLabel } from "@/lib/basketball-sub-label";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { SeasonPriorityButton, SeasonPriorityNotes, useSeasonPriority } from "@/components/basketball/season-priority";
import { FlexFiveDialog, FlexLengthField, type FlexChoice } from "@/components/basketball/flex-controls";
import { ResetGame } from "@/components/basketball/reset-game";
import { WhoPlayed } from "@/components/basketball/who-played";
import { LiveSubs } from "@/components/basketball/live-subs";
import { DeleteGameButton } from "@/components/delete-game-button";
import { hasPlay, liveQueryFn, liveQueryKey } from "@/lib/basketball-reset";
import { planOffNote } from "@/lib/basketball-plan-off";
import { startedWithoutPlay } from "@/lib/basketball-live";
import { BASKETBALL_SEASON_KEY } from "@/lib/basketball-season";
import { ShareGameDialog } from "@/components/basketball/share-game-dialog";
import { FixOrderForRules } from "@/components/basketball/fix-order-button";
import { fivesFromOrder, fivesOrder, fivesToShifts, flipFives, homeSpots, moveToSpot, openSpot, settleFives, tradeFives, type Fives } from "@/lib/basketball-fives";
import { effectiveStatus } from "@/lib/game-status";
import {
  buildRotation,
  spotsByShift as shiftSpots,
  formatClock,
  formatMinutes,
  periodName,
  periodsOf,
  MAX_SUB_SIZE,
  MIN_SUB_SIZE,
  groupedQueues,
  groupsFor,
  reorderGroup,
  reshuffleStartingOrder,
  roleIn,
  withLayoutRoles,
  type CourtSpot,
  type RotationRow,
  subsBySpot,
} from "@/lib/basketball-rotation";
import {
  BASKETBALL_SETUP_KEY,
  fetchBasketballSetup,
  fetchGameLineup,
  normalizeLineup,
  gameFives,
  gameLineupKey,
  gameRotationInput,
  gameStarterSpots,
  hasOwnPlan,
  withSubSize,
  rotationPlayers,
  saveGameLineup,
  LineupChanged,
  LINEUP_CHANGED,
  type BasketballSetup,
  type GameLineup,
  normalizeSetup,
} from "@/lib/basketball-setup";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

const SPOTS: { spot: CourtSpot; code: string }[] = [
  { spot: 1, code: "PG" },
  { spot: 2, code: "SG" },
  { spot: 3, code: "SF" },
  { spot: 4, code: "PF" },
  { spot: 5, code: "C" },
];

// One soft color per player, the same everywhere on the page (like the baseball grid).
const CHIP_COLORS = [
  "bg-rose-50 text-rose-800 border-rose-200",
  "bg-amber-50 text-amber-800 border-amber-200",
  "bg-lime-50 text-lime-800 border-lime-200",
  "bg-emerald-50 text-emerald-800 border-emerald-200",
  "bg-sky-50 text-sky-800 border-sky-200",
  "bg-indigo-50 text-indigo-800 border-indigo-200",
  "bg-violet-50 text-violet-800 border-violet-200",
  "bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200",
  "bg-teal-50 text-teal-800 border-teal-200",
  "bg-orange-50 text-orange-800 border-orange-200",
  "bg-cyan-50 text-cyan-800 border-cyan-200",
  "bg-pink-50 text-pink-800 border-pink-200",
];

function Chip({ name, color, muted }: { name: string; color: string; muted?: boolean }) {
  return (
    <span className={`inline-flex max-w-full items-center truncate rounded-full border px-2.5 py-1 text-xs font-semibold ${muted ? "border-border bg-muted/60 text-muted-foreground" : color}`}>
      {name}
    </span>
  );
}

/**
 * A player's name in the plan as a button: tap one, then another in the same
 * row, and they trade. A plain button with no drag, so any press counts, and
 * picking one only changes its colour: nothing in the table moves.
 */
function TradeChip({ name, color, muted, picked, dim, label, onTap }: { name: string; color: string; muted?: boolean; picked: boolean; dim: boolean; label: string; onTap: () => void }) {
  return (
    <button
      type="button"
      onClick={onTap}
      aria-pressed={picked}
      aria-label={label}
      className={`inline-flex min-h-11 min-w-11 max-w-full touch-manipulation select-none items-center justify-center rounded-full border px-2.5 text-xs font-semibold [-webkit-touch-callout:none] ${
        picked ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/40" : muted ? "border-border bg-muted/60 text-muted-foreground" : color
      } ${dim ? "opacity-40" : ""}`}
    >
      <span className="truncate">{name}</span>
    </button>
  );
}

/** A game's flex as one choice: off, the last shift, or a length. */
function flexChoiceOf(lineup: GameLineup | null, setup: BasketballSetup): FlexChoice {
  if (lineup?.flex?.minutes) return lineup.flex.minutes;
  return (lineup?.flexShifts ?? setup.settings.flexShifts) > 0 ? "shift" : null;
}
function flexSettings(choice: FlexChoice, setup: BasketballSetup): { flexShifts: number; flexMinutes: number | null } {
  return { flexShifts: choice === null ? 0 : Math.max(1, setup.settings.flexShifts), flexMinutes: typeof choice === "number" ? choice : null };
}

interface GameStatsRow { playerId: number; name: string; number: number | null; started: boolean; seconds: number; points?: number }

/** A game's lineup saved as these two fives. */
const fivesRuleWarning = (w: string) => w.startsWith("Pairing") || w.startsWith("Home spots") || w.startsWith("Bench limit");
const withFives = (f: Fives) => ({ order: fivesOrder(f).map(Number), customShifts: fivesToShifts(f).map((shift) => shift.map(Number)) });

/** Set Lineup / Edit Available: who's here, subs at a time, who starts. */
/** The game page reads the game again this often while it is showing. */
const GAME_REREAD_MS = 15_000;
/** Two reasons to read again that arrive together (tab shown + window focus) count as one. */
const GAME_REREAD_GAP_MS = 2_000;

function SetLineupDialog({
  open,
  onClose,
  setup,
  initial: latest,
  onSave,
  saving,
  finished = false,
}: {
  open: boolean;
  onClose: () => void;
  setup: BasketballSetup;
  initial: GameLineup | null;
  onSave: (lineup: GameLineup) => void;
  saving: boolean;
  /** The game is over: nothing here is "before the game" any more. */
  finished?: boolean;
}) {
  // The lineup as it was when this window opened. Everything in the window is built from it, and the save says
  // so (its stamp). The page may re-read the lineup while the window is open; that must not reach in here, or
  // what the coach is looking at would be saved as if it had been made on the newer lineup.
  const [initial] = useState(latest);
  const players = useMemo(() => rotationPlayers(setup), [setup]);
  const [askDropPlan, setAskDropPlan] = useState(false);
  const start: GameLineup = initial ?? { ...setup.gameDay, subSize: setup.defaultSubSize ?? 0 };
  const [absent, setAbsent] = useState<Set<string>>(() => new Set(start.absentIds.map(String)));
  const [order, setOrder] = useState<string[]>(() => start.order.map(String));
  // 0 = not chosen yet (the team asks each game).
  const [subSize, setSubSize] = useState<number>(start.subSize);
  const asks = setup.defaultSubSize === null;
  // This game's shift length and whether the last shift is the coach's pick.
  const [shiftMinutes, setShiftMinutes] = useState<number>(start.shiftMinutes ?? setup.settings.shiftMinutes);
  const [flex, setFlex] = useState<FlexChoice>(flexChoiceOf(start, setup));
  // A game loaded from the coach's own sheet keeps following it unless they switch it off.
  const savedFives = useMemo(() => gameFives(setup, initial), [setup, initial]);
  const hasPlan = hasOwnPlan(setup, initial);
  const [keepPlan, setKeepPlan] = useState(hasPlan);
  const validShift = Number.isFinite(shiftMinutes) && shiftMinutes >= 0.5 && shiftMinutes <= setup.settings.halfMinutes;
  const shiftsPerHalf = validShift ? Math.ceil(setup.settings.halfMinutes / shiftMinutes - 1e-9) : 0;

  const present = players.filter((p) => !absent.has(p.id));
  const queues = groupedQueues(players, setup.settings, order, [...absent]);
  const absentList = useMemo(() => [...absent], [absent]);
  const prioritySettings = useMemo(
    () => ({ ...setup.settings, subSize: subSize || 2, shiftMinutes: validShift ? shiftMinutes : setup.settings.shiftMinutes, ...flexSettings(flex, setup) }),
    [setup, subSize, shiftMinutes, validShift, flex],
  );
  // The coach sets the two fives, at any subs at a time (that only decides how they rotate: five
  // at a time they trade places, 1–4 at a time the bench player at a spot goes in for the starter
  // at that spot). Until they change something, they follow the starting order; whoever is out
  // leaves and comes back on their own.
  const byFives = !keepPlan && present.length >= 5;
  // 1–4 at a time: where each starter plays (theirs until the coach changes one).
  const [spotsPicked, setSpotsPicked] = useState<Record<string, CourtSpot> | null>(() => gameStarterSpots(initial));
  const [fivesSet, setFives] = useState<Fives | null>(savedFives);
  const fives = useMemo(() => {
    if (!byFives) return null;
    return fivesSet ? settleFives(fivesSet, present.map((p) => p.id)) : fivesFromOrder(players, setup.settings, order, absentList, spotsPicked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `present` is players minus absentList
  }, [byFives, fivesSet, players, setup, order, absentList, spotsPicked]);
  // Five at a time with 10 or more here trades the fives, whoever is behind: no notes or rule fixes there.
  // Season priority: who's behind gets the starts and the extra time (with "why" notes).
  const fivesTurn = fives && subsBySpot(subSize, present.length) ? fives : null;
  const priority = useSeasonPriority(players, prioritySettings, order, absentList, fivesTurn);
  const preview = useMemo(
    () =>
      fives && validShift
        ? buildRotation({
            players,
            settings: prioritySettings,
            order: fivesOrder(fives),
            homes: homeSpots(fives),
            absentIds: absentList,
            pairing: { neverTogether: setup.rules.neverTogether ?? [], atLeastOne: setup.rules.atLeastOne ?? [] },
          })
        : null,
    [fives, validShift, players, prioritySettings, absentList, setup],
  );
  // 1–4 at a time: the plan as it stands, to show who starts where and who comes in first.
  const queuePlan = useMemo(() => {
    if (keepPlan || byFives) return null;
    const result = buildRotation({ players, settings: { ...setup.settings, subSize: subSize || 2, flexShifts: 0, flexMinutes: null }, order, absentIds: absentList, starterSpots: spotsPicked });
    return shiftSpots(result, withLayoutRoles(players, setup.settings));
  }, [keepPlan, byFives, players, setup, subSize, order, absentList, spotsPicked]);
  const starterSpots = useMemo((): Record<string, CourtSpot> => Object.fromEntries([...(queuePlan?.get(0) ?? [])].map(([spot, id]) => [id, spot])), [queuePlan]);
  const starterShifts = () => {
    const ids = Object.keys(starterSpots).sort((a, b) => starterSpots[a] - starterSpots[b]).map(Number);
    return spotsPicked && ids.length === 5 ? [ids] : null;
  };
  const plannedMin = new Map(preview?.minutes.map((m) => [m.id, m.minutes]));
  const changeOrder = (next: string[]) => {
    setOrder(next);
    if (byFives) setFives(fivesFromOrder(players, setup.settings, next, absentList));
    else setSpotsPicked(null);
  };
  const pickSubSize = (n: number) => {
    // The fives stay as they are.
    setSubSize(n);
  };

  // The two columns: the five on the left in spot order, the bench on the right.
  const SPOTS: CourtSpot[] = [1, 2, 3, 4, 5];
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? id;
  const roles = new Map(withLayoutRoles(players, setup.settings).map((p) => [p.id, p.role]));
  const groupLabel = (id: string) => groupsFor(setup.settings).find((g) => g.key === roles.get(id))?.label ?? "";
  const ownShifts = keepPlan ? (initial?.customShifts ?? []).map((shift) => shift.map(String)) : null;
  const shifts: Map<number, Map<CourtSpot, string>> | null = ownShifts
    ? new Map(ownShifts.map((shift, i) => [i, new Map(shift.slice(0, 5).map((id, k) => [(k + 1) as CourtSpot, id]))]))
    : fives
      ? preview && shiftSpots(preview, withLayoutRoles(players, setup.settings))
      : queuePlan;
  const floorIds: (string | null)[] = fives ? fives.first : SPOTS.map((spot) => shifts?.get(0)?.get(spot) ?? null);
  const next = present.length > 5 ? shifts?.get(1) ?? null : null;
  const nextIds = next ? [...next.values()] : [];
  const starterTiles: (FloorTile | null)[] = floorIds.map((id) =>
    id === null || !present.some((p) => p.id === id) ? null : { id, name: nameOf(id), note: fives && plannedMin.has(id) ? `Plays ${formatClock(plannedMin.get(id)!)}` : undefined, mark: next ? (!nextIds.includes(id) ? "out" : fives ? "stays" : undefined) : undefined },
  );
  const onFloor = new Set(starterTiles.map((t) => t?.id));
  const firstShift = (id: string) => {
    for (const [shift, spots] of shifts ?? []) if ([...spots.values()].includes(id)) return shift;
    return Number.POSITIVE_INFINITY;
  };
  const benchIds = fives
    ? fivesOrder(fives).filter((id) => !onFloor.has(id))
    : [...queues.flatMap((q) => q.players.map((p) => p.id))].filter((id) => !onFloor.has(id)).map((id, i) => ({ id, i, at: firstShift(id) })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.id);
  const benchTiles: BenchTile[] = benchIds.map((id) => {
    const inSpot = next ? SPOTS.find((spot) => next.get(spot) === id) : undefined;
    const k = fives ? fives.second.indexOf(id) : -1;
    return {
      id,
      name: nameOf(id),
      note: fives ? (plannedMin.has(id) ? `Plays ${formatClock(plannedMin.get(id)!)}` : k >= 0 ? undefined : "Waits a turn") : groupLabel(id),
      inSpot,
      spot: k >= 0 ? ((k + 1) as CourtSpot) : undefined,
      onSpot: k >= 0 && fives ? (spot) => setFives(tradeFives(fives, id, fives.second[spot - 1] ?? openSpot(spot - 1))) : undefined,
    };
  });
  // 1–4 at a time a player only comes in for someone in their own group, so a
  // bench player trades with a starter or bench player of that group.
  const canTrade = (a: string, b: string) => a !== b && (!!fives || (onFloor.has(a) && onFloor.has(b)) || roles.get(a) === roles.get(b));
  const trade = (a: string, b: string) => {
    if (!canTrade(a, b)) return;
    if (fives) return setFives(tradeFives(fives, a, b));
    if (onFloor.has(a) && onFloor.has(b)) return setSpotsPicked(moveToSpot(starterSpots, a, starterSpots[b]));
    const g = queues.findIndex((q) => q.players.some((p) => p.id === a));
    if (g < 0) return;
    setOrder(reorderGroup(queues, g, queues[g].players.map((p) => (p.id === a ? b : p.id === b ? a : p.id)), order));
    // Bench for starter: the new starter takes the spot that was tapped.
    const [off, on] = onFloor.has(a) ? [a, b] : onFloor.has(b) ? [b, a] : [null, null];
    if (off && on) setSpotsPicked(Object.fromEntries(Object.entries(starterSpots).map(([id, spot]) => [id === off ? on : id, spot])));
  };
  const tradeHint = (id: string) => {
    if (fives) return "Tap any other player to trade places.";
    const group = groupLabel(id).toLowerCase();
    const name = nameOf(id);
    // Why the other players dim: subs go by group at 1 to 4 at a time.
    const why = `${name} subs with the ${group}, so the other group is dimmed. To move ${name} to another group, use Team → Bench Sheet.`;
    return onFloor.has(id) ? `Tap another starter to trade spots, or a bench player to start them instead. ${why}` : `Tap a player to trade places. ${why}`;
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-4xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit lineup" : "Set lineup"}</DialogTitle>
          <DialogDescription>
            Who's here, how many sub at a time, and who starts.{finished ? "" : " You can change it any time before the game."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {hasPlan && (
            <label className="flex cursor-pointer items-start gap-3 rounded-md border-2 border-primary/40 bg-primary/5 p-3 text-sm">
              <Checkbox checked={keepPlan} onCheckedChange={(v) => (v === true ? setKeepPlan(true) : setAskDropPlan(true))} className="mt-0.5" />
              <span>
                <span className="font-semibold">Follow my own plan</span>
                <span className="block text-muted-foreground">
                  This game uses your shift-by-shift sheet, so subs at a time and the starting order below don't apply. If someone on
                  it is marked out, the bench player with the least time covers their spot. Turn this off to generate a rotation instead.
                </span>
              </span>
            </label>
          )}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <Label>Available players ({present.length} of {players.length})</Label>
              <div className="flex gap-2 text-xs">
                <button type="button" className="text-primary hover:underline" onClick={() => setAbsent(new Set())}>Select all</button>
                <span className="text-muted-foreground">·</span>
                <button type="button" className="text-primary hover:underline" onClick={() => setAbsent(new Set(players.map((p) => p.id)))}>Clear</button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {players.map((p) => (
                <label key={p.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-sm">
                  <Checkbox
                    checked={!absent.has(p.id)}
                    onCheckedChange={(v) =>
                      setAbsent((prev) => {
                        const next = new Set(prev);
                        if (v) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 py-1 font-medium leading-tight [overflow-wrap:anywhere]">{p.name}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {groupsFor(setup.settings).find((g) => g.key === roleIn(setup.settings.groupLayout, p))?.short ?? ""}
                    {p.big ? "·Big" : ""}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <Label className="mb-2 block">Subs at a time{asks && <span className="ml-1 text-destructive">*</span>}</Label>
            <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Subs at a time">
              {Array.from({ length: MAX_SUB_SIZE - MIN_SUB_SIZE + 1 }, (_, i) => i + MIN_SUB_SIZE).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={subSize === n}
                  onClick={() => pickSubSize(n)}
                  className={`min-h-11 rounded-md border-2 text-lg font-bold transition-colors ${subSize === n ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
                >
                  {n}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {subSize === 5 && fives && present.length > 5 && present.length < 10
                ? "Everyone on the bench goes in together, and the first time in, each goes in for the starter at their spot. Now and then one fewer goes in, to keep everyone's minutes close."
                : subSize === 5
                ? "Five in, five out: the bench five comes in together."
                : subSize > 0
                  ? `${subSize} at a time: the bench player at a spot goes in for the starter at that spot. Which spot subs next can change, so everyone's minutes stay close.`
                  : "Choose how many players change each sub."}
              {setup.defaultSubSize !== null ? ` Your default is ${setup.defaultSubSize} (Settings → Rotation).` : ""}
            </p>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Label className="mr-auto">Who starts</Label>
              {fives && fives.second.some((id) => id !== null) && (
                <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => setFives(flipFives(fives))}>
                  <ArrowLeftRight className="h-4 w-4" /> Bench five starts
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1"
                onClick={() => changeOrder(reshuffleStartingOrder(players, setup.settings, [...absent]))}
              >
                <Shuffle className="h-4 w-4" /> Reshuffle
              </Button>
              <SeasonPriorityButton ready={priority.ready} onClick={() => { const next = priority.prioritize(); if (next) changeOrder(next); }} />
              {!keepPlan && (!byFives || (fivesTurn && subSize > 0)) && (
                <FixOrderForRules
                  input={{ players, settings: prioritySettings, order: fivesTurn ? fivesOrder(fivesTurn) : order, homes: fivesTurn ? homeSpots(fivesTurn) : undefined, absentIds: absentList, pairing: { neverTogether: setup.rules.neverTogether ?? [], atLeastOne: setup.rules.atLeastOne ?? [] } }}
                  onOrder={setOrder}
                  fives={fivesTurn ?? undefined}
                  onFives={setFives}
                />
              )}
            </div>
            <LineupColumns
              // A new number of subs at a time is a new question: a player picked before it is forgotten.
              key={subSize}
              starters={starterTiles}
              bench={benchTiles}
              canTrade={canTrade}
              onTrade={trade}
              tradeHint={tradeHint}
              locked={keepPlan}
              benchNote={fives ? "Pick where each comes in" : "In the order they come in"}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              {keepPlan
                ? "This is the first shift of your own plan. Turn off Follow my own plan above to move players here."
                : fives
                  ? "Tap a player, then another, and they trade places. Or hold and drag one onto the other. The menu on a bench player is the spot they come in at."
                  : "Tap a player, then another, and they trade places. Or hold and drag one onto the other. A bench player comes in for someone in the same group."}
            </p>
            {/* Rules the fives can't keep at this subs at a time: pairings, and players' home spots (guards at 1–2, bigs at 4–5). */}
            {fives && preview && preview.warnings.some(fivesRuleWarning) && (
              <ul className="mt-2 list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900">
                {preview.warnings.filter(fivesRuleWarning).map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
            {/* Only when fewer are on the bench than the subs at a time picked (5 at a time with 8 here). */}
            {fives && present.length < 10 && (present.length === 5 || present.length - 5 < subSize) && (
              <p className="mt-2 text-xs text-muted-foreground">
                {present.length === 5 ? "Only 5 here, so nobody subs." : `Only ${present.length} here, so ${present.length - 5} go in at a time and the rest stay on. Who stays changes each sub, so everyone plays about the same.`}
              </p>
            )}
            {!keepPlan && (!fives || (fivesTurn && subSize > 0)) && <SeasonPriorityNotes notes={priority.notes} />}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              Shift length (min)
              <Input
                type="number"
                inputMode="decimal"
                step={0.5}
                min={0.5}
                max={setup.settings.halfMinutes}
                value={Number.isFinite(shiftMinutes) ? shiftMinutes : ""}
                onChange={(e) => setShiftMinutes(e.target.value === "" ? Number.NaN : Number(e.target.value))}
                className="mt-1"
              />
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {validShift ? `${shiftsPerHalf} shifts a ${formatMinutes(setup.settings.halfMinutes)}-min ${periodsOf(setup.settings) === 4 ? "quarter" : "half"}` : `0.5 to ${formatMinutes(setup.settings.halfMinutes)} minutes`}
              </span>
            </label>
            <div>
              <div className="mb-1 text-sm font-semibold">Flex at the end of the game</div>
              <FlexLengthField value={flex} onChange={setFlex} maxMinutes={setup.settings.halfMinutes} />
              <span className="mt-1 block text-xs text-muted-foreground">
                {typeof flex === "number"
                  ? `The last ${formatClock(flex)} is your pick. The subs before it are evened out; earlier ${periodsOf(setup.settings) === 4 ? "quarters don't" : "halves don't"} change.`
                  : flex === "shift"
                    ? "The whole final shift is your pick."
                    : "Every shift is planned."}
              </span>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={saving || (!keepPlan && subSize < MIN_SUB_SIZE) || present.length === 0 || !validShift}
            onClick={() =>
              onSave({
                absentIds: [...absent].map(Number),
                order: [...(fives ? fivesOrder(fives) : queues.flatMap((q) => q.players.map((p) => p.id))), ...order].filter((id, i, all) => all.indexOf(id) === i).map(Number),
                subSize,
                shiftMinutes: shiftMinutes === setup.settings.shiftMinutes ? null : shiftMinutes,
                flexShifts: flexSettings(flex, setup).flexShifts,
                flex: { minutes: flexSettings(flex, setup).flexMinutes, ids: (initial?.flex?.ids ?? []).filter((id) => !absent.has(String(id))) },
                customShifts: keepPlan ? initial?.customShifts ?? null : fives ? withFives(fives).customShifts : starterShifts(),
                // Made on the lineup this window opened with (null: there was none yet).
                updatedAt: initial ? initial.updatedAt : null,
              })
            }
            className="gap-2"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            {initial ? "Save lineup" : "Generate"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {/* Unticking throws the coach's plan away at the next save: ask first. */}
      <AlertDialog open={askDropPlan} onOpenChange={(o) => !o && setAskDropPlan(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop following your own plan?</AlertDialogTitle>
            <AlertDialogDescription>
              When you save, the app's rotation replaces your shift-by-shift plan for this game. Your plan can't be brought back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my plan</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setKeepPlan(false);
                setAskDropPlan(false);
              }}
            >
              Stop following it
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

/**
 * A basketball team's game page, laid out like the baseball one: a header
 * card with Set Lineup, then the game's rotation as a grid (one row per
 * shift, the 1–5 spots across, then the bench and the sub), a minutes
 * tab, and what was recorded on the court display.
 */
export default function BasketballGame() {
  const [, params] = useRoute("/games/:id");
  const id = parseInt(params?.id ?? "0");
  const qc = useQueryClient();
  const { toast } = useToast();
  const { can } = usePermission();
  const canEdit = can("partial");
  const { teamName } = useTeamSettings();
  // The game is read from the server every time this page opens and whenever the coach comes back to it, not
  // only when the copy kept on the device is older than the app's 30 seconds. That copy survives a reload, so a
  // game finished on another device moments ago still showed here as not played, with the plan open to changes.
  // With no connection the request waits and the kept copy is shown, as before.
  const { data: game, isLoading, refetch: rereadGame } = useGetGame(id, {
    query: { enabled: !!id, queryKey: getGetGameQueryKey(id), staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: "always" },
  });
  // Coming back to the page (the tab shown again, or the window brought to the front) and every 15 seconds
  // while it is showing: one request each time. A return that says both "shown" and "focus" asks once, and a
  // request already out is not started again. A page that just sat open used to ask nothing, so a game finished
  // on another device stayed "Log the result". The answer only replaces the game's own facts on the page:
  // windows the coach has open (Edit Lineup, the score, who played) keep what was typed in them, and the score
  // and Edit windows keep the game they opened with, so they save with its version (lib/opened-with.ts).
  useEffect(() => {
    if (!id) return;
    let last = Date.now();
    const reread = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (Date.now() - last < GAME_REREAD_GAP_MS) return;
      last = Date.now();
      void rereadGame({ cancelRefetch: false });
    };
    const timer = setInterval(reread, GAME_REREAD_MS);
    window.addEventListener("focus", reread);
    document.addEventListener("visibilitychange", reread);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", reread);
      document.removeEventListener("visibilitychange", reread);
    };
  }, [id, rereadGame]);
  const { data: setup } = useQuery({ queryKey: BASKETBALL_SETUP_KEY, queryFn: fetchBasketballSetup, select: normalizeSetup });
  const { data: lineup, isLoading: lineupLoading } = useQuery({
    queryKey: gameLineupKey(id),
    enabled: !!id,
    queryFn: () => fetchGameLineup(id),
    select: normalizeLineup,
    // Coming back to this page: it may have been changed on another device meanwhile.
    refetchOnWindowFocus: "always",
  });
  // The shared live game (the same copy Reset and Subs during the game use), to say in the delete confirm if it's being played.
  const { data: live } = useQuery({ queryKey: liveQueryKey(id), enabled: !!id && canEdit, queryFn: liveQueryFn(qc, id) });
  const { data: stats } = useQuery({
    queryKey: ["basketball-game-stats", id],
    enabled: !!id,
    queryFn: async (): Promise<{ tracked: boolean; players: GameStatsRow[] }> => {
      const r = await fetch(`${BASE}/api/basketball-games/${id}/stats`);
      if (!r.ok) throw new Error(`GET /api/basketball-games/${id}/stats failed (${r.status})`);
      return r.json();
    },
  });
  // Quick changes from the controls above the grid (shift length, subs at a
  // time, flex): saved right away, and the grid updates immediately.
  const quickSave = useMutation({
    mutationFn: async (change: Partial<GameLineup>) => {
      const current = qc.getQueryData<GameLineup | null>(gameLineupKey(id));
      if (!current) return;
      const next: GameLineup = { ...current, ...change };
      if (setup && next.shiftMinutes === setup.settings.shiftMinutes) next.shiftMinutes = null;
      // Saved on the stamp of the lineup this page read; shown at once.
      const save = saveGameLineup(qc, id, next);
      qc.setQueryData(gameLineupKey(id), next);
      await save;
    },
    onError: (err) => {
      // Changed on another device: the page now shows that plan, and nothing of this change was stored.
      // A change that was waiting behind the refused one was dropped unsent: the coach has been told once.
      if (err instanceof LineupChanged) return void (err.behindRefusal || toast({ variant: "destructive", ...LINEUP_CHANGED, duration: 12000 }));
      toastError(toast, "Couldn't save the change", err);
      void qc.invalidateQueries({ queryKey: gameLineupKey(id) });
    },
  });
  const saveLineup = useMutation({
    mutationFn: (l: GameLineup) => saveGameLineup(qc, id, l),
    onSuccess: async () => {
      setLineupOpen(false);
      await qc.invalidateQueries({ queryKey: gameLineupKey(id) });
      toast({ title: "Lineup saved" });
    },
    onError: (err) => {
      if (err instanceof LineupChanged) {
        // What was being edited was made on a lineup that is gone: close it and show the one saved now.
        setLineupOpen(false);
        return void (err.behindRefusal || toast({ variant: "destructive", ...LINEUP_CHANGED, duration: 12000 }));
      }
      toastError(toast, "Couldn't save the lineup", err);
    },
  });
  const [editOpen, setEditOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Only sent to coaches who can share the game.
  const shared = game as { watchToken?: string | null; watchHasCode?: boolean } | undefined;
  const watch = { token: shared?.watchToken ?? null, hasCode: !!shared?.watchHasCode };
  // "Score it" links arrive with ?complete=1: open the score pop-up right away.
  // The court display's running score, when it sent the coach here to log it.
  const [liveScore] = useState(() => {
    const q = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
    const num = (k: string) => (q?.get(k) != null && /^\d+$/.test(q.get(k)!) ? Number(q.get(k)) : null);
    return { us: num("us"), them: num("them") };
  });
  const [scoreOpen, setScoreOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("complete") === "1");
  const [lineupOpen, setLineupOpen] = useState(false);
  const [flexOpen, setFlexOpen] = useState(false);
  // "Log the result" and "Edit" save with the game's row version, and what is typed in them is typed against
  // the game as it was when they opened. This page re-reads the game while they are open, so they hold on to
  // the game they opened with (lib/opened-with.ts): a change made on another device since is then refused
  // by the server, as it should be, and never saved over.
  const scoreOpenedRef = useRef<Opened<NonNullable<typeof game>>>(null);
  scoreOpenedRef.current = openedWith(scoreOpenedRef.current, scoreOpen, game);
  const scoreOpened = scoreOpenedRef.current?.value ?? null;
  const editOpenedRef = useRef<Opened<NonNullable<typeof game>>>(null);
  editOpenedRef.current = openedWith(editOpenedRef.current, editOpen, game);
  const editOpened = editOpenedRef.current?.value ?? null;
  // The closing five is picked in a window, from what the page showed when it opened: its save says so.
  const flexBuiltOn = useRef<string | null | undefined>(undefined);

  const rotation = useMemo(
    () => (setup && lineup ? buildRotation(gameRotationInput(setup, lineup)) : null),
    [setup, lineup],
  );
  // Each shift's 1–5, carried forward so players who stay on keep their spot.
  const spotsByShift = useMemo(
    () => (rotation && setup ? shiftSpots(rotation, rotationPlayers(setup)) : new Map<number, Map<CourtSpot, string>>()),
    [rotation, setup],
  );
  // The printed sheet goes by first names (as on the court display), so it fits one page.
  const print = useMemo(() => {
    if (!setup || !lineup) return null;
    const short = shortNames(
      setup.players.map((p) => ({ id: String(p.id), name: p.name })),
      (id) => setup.players.find((x) => String(x.id) === id)?.number ?? null,
    );
    const named = { ...setup, players: setup.players.map((p) => ({ ...p, name: short.get(String(p.id)) ?? p.name })) };
    return { setup: named, rotation: buildRotation(gameRotationInput(named, lineup)) };
  }, [setup, lineup]);
  const color = useMemo(() => {
    const ids = setup ? setup.players.map((p) => String(p.id)) : [];
    return (pid: string) => CHIP_COLORS[Math.max(0, ids.indexOf(pid)) % CHIP_COLORS.length];
  }, [setup]);
  const nameOf = (pid: string) => setup?.players.find((p) => String(p.id) === pid)?.name ?? pid;

  // Changing the plan by hand: tap two players in one shift and they trade.
  const planInput = useMemo(() => (setup && lineup ? gameRotationInput(setup, lineup) : null), [setup, lineup]);
  const editProblem = useMemo(() => (planInput ? handEditProblem(planInput) : null), [planInput]);
  const sittingByShift = useMemo(() => new Map(planInput ? planRows(planInput).map((r) => [r.shift, r.sitting] as const) : []), [planInput]);
  const [pick, setPick] = useState<{ shift: number; id: string } | null>(null);
  const [askOwnPlan, setAskOwnPlan] = useState<{ shift: number; a: string; b: string } | null>(null);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!game) {
    return (
      <div className="py-12 text-center">
        <p className="text-muted-foreground">Game not found.</p>
        <Link href="/games"><Button variant="link">Back to Schedule</Button></Link>
      </div>
    );
  }

  const status = effectiveStatus(game);
  const date = new Date(game.gameDate);
  const final = game.status === "completed" && game.ourScore != null && game.opponentScore != null;
  // This game's lineup can change the shift length and turn the final flex shift on or off.
  const shiftMinutes = lineup?.shiftMinutes ?? setup?.settings.shiftMinutes ?? 0;
  const flexChoice = setup ? flexChoiceOf(lineup ?? null, setup) : null;
  const hasFlex = flexChoice !== null;

  // Points by player, once someone has been credited with a basket.
  const hasPoints = (stats?.players ?? []).some((p) => (p.points ?? 0) > 0);
  const recorded = [...(stats?.players ?? [])].sort(
    (a, b) => Number(b.started) - Number(a.started) || b.seconds - a.seconds || a.name.localeCompare(b.name),
  );
  const ownPlan = !!setup && hasOwnPlan(setup, lineup);
  // Before tip-off only: a change after it wouldn't reach the court display.
  const started = hasPlay(live?.state);
  const canTrade = canEdit && !!planInput && !editProblem && !started && game.status !== "completed" && status !== "cancelled";
  const trade = (t: { shift: number; a: string; b: string }) => {
    const result = planInput ? tradeInShift({ input: planInput, ...t }) : null;
    if (!result) {
      toast({ title: "Those two can't trade in this shift" });
      return;
    }
    quickSave.mutate({ customShifts: toSave(result.customShifts) });
  };
  const tapPlayer = (shift: number, pid: string) => {
    if (quickSave.isPending) return;
    if (!pick || pick.shift !== shift) return setPick({ shift, id: pid });
    setPick(null);
    if (pick.id === pid) return;
    const t = { shift, a: pick.id, b: pid };
    // Two players who both sit this shift have nothing to trade.
    const floor = [...(spotsByShift.get(shift)?.values() ?? [])];
    if (!floor.includes(t.a) && !floor.includes(t.b)) {
      toast({ title: "Both sit this shift", description: "Tap a player on the floor to bring one of them in." });
      return;
    }
    // The first trade turns the app's lineup into the coach's own plan: say so first.
    if (ownPlan) trade(t);
    else setAskOwnPlan(t);
  };
  const pickedShift = canTrade && pick && spotsByShift.has(pick.shift) ? pick : null;
  // With an own plan these two move every shift of it: ask first.
  const okToRetime = () => !ownPlan || window.confirm("Changing shift length or flex moves every shift of your plan to a new time; shifts that no longer fit are dropped. Go ahead?");
  // Players written into the plan who are away for this game, and the shifts (1 = the start) they are missing from.
  const awayInPlan =
    ownPlan && lineup?.customShifts
      ? lineup.absentIds.flatMap((pid) => {
          const shifts = lineup.customShifts!.flatMap((five, k) => (five.includes(pid) ? [k + 1] : []));
          return shifts.length ? [{ id: String(pid), shifts }] : [];
        })
      : [];
  const presentCount = setup && lineup ? setup.players.length - lineup.absentIds.length : 0;

  // Who stands at spots 1–5 in a shift, for telling "the same five" from "the same five at other spots".
  const atSpots = (m: Map<CourtSpot, string>) => ([1, 2, 3, 4, 5] as CourtSpot[]).map((k) => m.get(k));
  const GridRow = ({ row, first }: { row: RotationRow; first: boolean }) => {
    const spots = spotsByShift.get(row.shift) ?? new Map<CourtSpot, string>();
    return (
      <tr className={`border-t ${first ? "" : ""}`}>
        <td className="py-2 pr-2 align-middle">
          <span className="inline-flex min-w-[3.25rem] justify-center rounded-full bg-primary px-2 py-1 font-numeric text-xs font-bold text-primary-foreground tabular-nums">
            {row.clock}
          </span>
        </td>
        {row.flex ? (
          <td colSpan={7} className="px-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="rounded-md bg-amber-100 px-2 py-1 font-semibold text-amber-900">FLEX {formatClock(row.minutes)}</span>
              {row.pick ? (
                <>
                  <span className="flex flex-wrap gap-1">{row.pick.ids.map((pid) => <Chip key={pid} name={nameOf(pid)} color={color(pid)} />)}</span>
                  {row.pick.in.length > 0 && (
                    <span className="text-xs">
                      <span className="font-bold text-green-700">In</span> {row.pick.in.join(", ")} · <span className="font-bold text-red-700">Out</span> {row.pick.out.join(", ")}
                    </span>
                  )}
                </>
              ) : (
                <span className="font-semibold text-muted-foreground">Coach's pick</span>
              )}
              {canEdit && !started && row.pick !== undefined && rotation && row.shift === rotation.halves.flatMap((h) => h.rows).find((r) => r.flex)?.shift && (
                <Button size="sm" variant="outline" className="h-8" onClick={() => { flexBuiltOn.current = lineup?.updatedAt; setFlexOpen(true); }}>{row.pick ? "Change" : "Pick closing five"}</Button>
              )}
            </div>
          </td>
        ) : (
          <>
            {SPOTS.map(({ spot }) => {
              const pid = spots.get(spot);
              return (
                <td key={spot} className="px-1 py-2 text-center align-middle">
                  {!pid ? (
                    <span className="text-muted-foreground">—</span>
                  ) : canTrade ? (
                    <TradeChip
                      name={nameOf(pid)}
                      color={color(pid)}
                      picked={pickedShift?.shift === row.shift && pickedShift.id === pid}
                      dim={quickSave.isPending || (!!pickedShift && pickedShift.shift !== row.shift)}
                      label={`${nameOf(pid)}, ${row.clock}, spot ${spot}. Tap, then tap another player in this row to trade.`}
                      onTap={() => tapPlayer(row.shift, pid)}
                    />
                  ) : (
                    <Chip name={nameOf(pid)} color={color(pid)} />
                  )}
                </td>
              );
            })}
            <td className="border-l px-2 py-2 align-middle">
              <div className="flex flex-wrap gap-1">
                {canTrade
                  ? (sittingByShift.get(row.shift) ?? []).map((pid) => (
                      <TradeChip
                        key={pid}
                        name={nameOf(pid)}
                        color=""
                        muted
                        picked={pickedShift?.shift === row.shift && pickedShift.id === pid}
                        dim={quickSave.isPending || (!!pickedShift && pickedShift.shift !== row.shift)}
                        label={`${nameOf(pid)}, ${row.clock}, sitting. Tap, then tap a player on the floor in this row to trade.`}
                        onTap={() => tapPlayer(row.shift, pid)}
                      />
                    ))
                  : row.bench.map((n) => <Chip key={n} name={n} color="" muted />)}
              </div>
            </td>
            <td className="px-2 py-2 align-middle text-xs leading-snug">
              {row.in.length > 0 ? (
                <>
                  <div><span className="font-bold text-green-700">In</span> {row.in.join(", ")}</div>
                  <div><span className="font-bold text-red-700">Out</span> {row.out.join(", ")}</div>
                </>
              ) : (
                <span className="text-muted-foreground">{noSubLabel(row.shift, atSpots(spots), spotsByShift.has(row.shift - 1) ? atSpots(spotsByShift.get(row.shift - 1)!) : null)}</span>
              )}
            </td>
          </>
        )}
      </tr>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <Link href="/games">
        <Button variant="ghost" size="sm" className="gap-1"><ArrowLeft className="h-4 w-4" /> Schedule</Button>
      </Link>

      {/* Header card, like the baseball game page */}
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="eyebrow text-primary/70">Game</div>
              <h1 className="page-title mt-1 flex flex-wrap items-center gap-x-3 text-2xl text-foreground sm:text-3xl">
                <span>{teamName || "Us"}</span>
                <span className="text-muted-foreground/70">vs.</span>
                <span>{game.opponent}</span>
                {status === "cancelled" ? (
                  <Badge variant="outline">Cancelled</Badge>
                ) : final ? (
                  <Badge className={game.ourScore! > game.opponentScore! ? "bg-green-600" : game.ourScore === game.opponentScore ? "" : "bg-red-600"}>
                    {game.ourScore! > game.opponentScore! ? "W" : game.ourScore === game.opponentScore ? "T" : "L"} {game.ourScore}–{game.opponentScore}
                  </Badge>
                ) : (
                  <Badge className="bg-primary/10 text-primary hover:bg-primary/10">{status === "upcoming" ? "Upcoming" : "Needs score"}</Badge>
                )}
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/depth-chart">
                <Button variant="outline" size="sm" className="gap-1"><ListOrdered className="h-4 w-4" /> Depth chart</Button>
              </Link>
              {can("full") && (
                <Button variant="outline" size="sm" onClick={() => setShareOpen(true)} className="gap-1"><Share2 className="h-4 w-4" /> {watch.token ? "Sharing is on" : "Share"}</Button>
              )}
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} className="gap-1"><Edit className="h-4 w-4" /> Edit</Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" />{format(date, "EEEE, MMMM d, yyyy · h:mm a")}</span>
            {game.location && <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" />{game.location}</span>}
            {setup && (
              <span>
                {formatMinutes(setup.settings.halfMinutes)}-min {periodsOf(setup.settings) === 4 ? "quarters" : "halves"} · {formatMinutes(shiftMinutes)}-min shifts
                {lineup ? (ownPlan ? " · your own plan" : ` · ${lineup.subSize} at a time`) : ""}
              </span>
            )}
          </div>
          {game.notes && <p className="whitespace-pre-wrap text-sm">{game.notes}</p>}
          {canEdit && status !== "cancelled" && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={final || status === "upcoming" ? "outline" : "default"}
                onClick={() => setScoreOpen(true)}
                className="gap-2"
              >
                <Trophy className="h-4 w-4" /> {final ? `Final ${game.ourScore}–${game.opponentScore} · Edit` : "Log the result"}
              </Button>
            </div>
          )}
          {canEdit && setup && (
            <div className="flex flex-wrap gap-2">
              {lineup && (
                <Button variant="outline" onClick={() => setLineupOpen(true)} className="gap-2">
                  <Users className="h-4 w-4" /> Edit Available
                </Button>
              )}
              <Button onClick={() => setLineupOpen(true)} className="gap-2">
                <Wand2 className="h-4 w-4" /> {lineup ? "Edit Lineup" : "Set Lineup"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {setup && setup.players.length === 0 && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            Add players on the <Link href="/players" className="font-semibold underline">Roster</Link> and set their roles on the{" "}
            <Link href="/bench-sheet" className="font-semibold underline">Bench Sheet</Link> first.
          </AlertDescription>
        </Alert>
      )}

      {canEdit && setup && game.status !== "completed" && <LiveSubs gameId={id} setup={setup} />}

      <Tabs defaultValue="rotation">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="rotation">Rotation</TabsTrigger>
          <TabsTrigger value="minutes">Minutes</TabsTrigger>
          <TabsTrigger value="played">Game stats</TabsTrigger>
        </TabsList>

        <TabsContent value="rotation" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <CardTitle>Rotation</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Link href={`/games/${id}/display`}>
                  <Button variant="outline" size="sm" className="gap-1"><Tv className="h-4 w-4" /> Court Display</Button>
                </Link>
                {rotation && rotation.halves.length > 0 && (
                  <Button variant="outline" size="sm" className="gap-1" onClick={() => window.print()}>
                    <Printer className="h-4 w-4" /> Print
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {lineup && setup && canEdit && (
                <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3 rounded-md border bg-muted/40 p-3">
                  <div>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Shift length</div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        aria-label="Shorter shifts"
                        disabled={quickSave.isPending || started || shiftMinutes <= 0.5}
                        onClick={() => okToRetime() && quickSave.mutate({ shiftMinutes: Math.max(0.5, shiftMinutes - 0.5) })}
                      >
                        −
                      </Button>
                      <span className="w-20 text-center font-bold tabular-nums">{formatMinutes(shiftMinutes)} min</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        aria-label="Longer shifts"
                        disabled={quickSave.isPending || started || shiftMinutes + 0.5 > setup.settings.halfMinutes}
                        onClick={() => okToRetime() && quickSave.mutate({ shiftMinutes: Math.min(setup.settings.halfMinutes, shiftMinutes + 0.5) })}
                      >
                        +
                      </Button>
                    </div>
                  </div>
                  {!ownPlan && <div>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Subs at a time</div>
                    <div className="flex gap-1" role="radiogroup" aria-label="Subs at a time">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={lineup.subSize === n}
                          disabled={quickSave.isPending || started}
                          onClick={() => {
                            if (n === lineup.subSize) return;
                            // The two fives stay as they are; subs at a time only changes how they rotate.
                            quickSave.mutate(withSubSize(setup, lineup, n));
                          }}
                          className={`h-9 w-9 rounded-md border-2 text-sm font-bold ${lineup.subSize === n ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"} ${started ? "cursor-not-allowed opacity-60" : ""}`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>}
                  <div>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Flex at the end</div>
                    <FlexLengthField
                      value={flexChoice}
                      maxMinutes={setup.settings.halfMinutes}
                      disabled={quickSave.isPending || started}
                      onChange={(choice) => {
                        if (!okToRetime()) return;
                        const f = flexSettings(choice, setup);
                        quickSave.mutate({ flexShifts: f.flexShifts, flex: { minutes: f.flexMinutes, ids: lineup.flex?.ids ?? [] } });
                      }}
                    />
                  </div>
                  {quickSave.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  {/* Once started, the game is run from the court display's own copy. Said once, here, for these controls and the trades below. */}
                  {started && (
                    <p className="basis-full text-sm text-muted-foreground" data-testid="plan-controls-off">
                      {planOffNote({ finished: game.status === "completed", noRealPlay: !!live?.state && startedWithoutPlay(live.state) })}
                    </p>
                  )}
                </div>
              )}
              {lineupLoading || !setup ? (
                <Skeleton className="h-40 w-full" />
              ) : !lineup || !rotation ? (
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  <ClipboardList className="h-10 w-10 text-muted-foreground/40" />
                  <div>
                    <p className="font-semibold">No Lineup Yet</p>
                    <p className="text-sm text-muted-foreground">Set who's here, how many sub at a time, and who starts.</p>
                  </div>
                  {canEdit && (
                    <Button onClick={() => setLineupOpen(true)} className="gap-2"><Wand2 className="h-4 w-4" /> Set Lineup</Button>
                  )}
                </div>
              ) : (
                <>
                  {rotation.warnings.length > 0 && (
                    <Alert className="mb-4">
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>
                        <ul className="list-disc pl-4">{rotation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                      </AlertDescription>
                    </Alert>
                  )}
                  <LimitWarning className="mb-4" rules={setup.rules} result={rotation} input={gameRotationInput(setup, lineup)} />
                  {canTrade ? (
                    // Every wording shares one grid cell, so the line keeps the height of the longest and the table never moves when a player is picked.
                    <div className="mb-2 grid text-sm" aria-live="polite" data-testid="trade-hint">
                      <p aria-hidden="true" className="invisible col-start-1 row-start-1 px-3 py-2 font-semibold">
                        {setup.players.reduce((longest, p) => (p.name.length > longest.length ? p.name : longest), "")} picked at 20:00. Now tap who they trade with in the same row. This changes who starts.
                      </p>
                      <p aria-hidden={pickedShift !== null || quickSave.isPending} className={`col-start-1 row-start-1 rounded-md bg-muted px-3 py-2 ${pickedShift || quickSave.isPending ? "invisible" : ""}`}>
                        <b>To change a shift, tap a player, then another in the same row</b>: they trade. Tap someone on the bench to bring them in.
                      </p>
                      {quickSave.isPending && (
                        <p className="col-start-1 row-start-1 flex items-center gap-2 rounded-md bg-muted px-3 py-2 font-semibold" data-testid="trade-saving">
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> Saving… Taps wait until it's saved.
                        </p>
                      )}
                      {pickedShift && !quickSave.isPending && (
                        <p className="col-start-1 row-start-1 rounded-md bg-primary px-3 py-2 font-semibold text-primary-foreground">
                          {nameOf(pickedShift.id)} picked at {rotation.halves.flatMap((h) => h.rows).find((r) => r.shift === pickedShift.shift)?.clock}. Now tap who they trade with in the same row.
                          {pickedShift.shift === 0 ? " This changes who starts." : ""}
                        </p>
                      )}
                    </div>
                  ) : canEdit && !started && editProblem && game.status !== "completed" ? (
                    <p className="mb-2 rounded-md bg-muted px-3 py-2 text-sm" data-testid="trade-hint">{editProblem}</p>
                  ) : null}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead>
                        <tr className="text-xs uppercase tracking-wider text-muted-foreground">
                          <th className="py-2 pr-2 text-left font-semibold">Clock</th>
                          {SPOTS.map(({ spot, code }) => (
                            <th key={spot} className="px-1 py-2 text-center font-semibold">
                              <span className="rounded bg-muted px-1.5 py-0.5">{spot} {code}</span>
                            </th>
                          ))}
                          <th className="border-l px-2 py-2 text-left font-semibold">Bench</th>
                          <th className="px-2 py-2 text-left font-semibold">Sub</th>
                        </tr>
                      </thead>
                      {rotation.halves.map((h) => (
                        <tbody key={h.half}>
                          <tr>
                            <td colSpan={8} className="pt-4 pb-1 text-xs font-bold uppercase tracking-wider text-primary">
                              {periodName(h.half, rotation.halves.length)}
                            </td>
                          </tr>
                          {h.rows.map((row, i) => <GridRow key={row.shift} row={row} first={i === 0} />)}
                        </tbody>
                      ))}
                    </table>
                  </div>
                  {ownPlan && canEdit && (
                    <div className="mt-3 rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="own-plan-note">
                      <p>
                        <b>This is your own plan.</b> It's followed as written: subs at a time and the starting order no longer change it. Rebalance on the court display replans the rest of the game, including shifts you changed by hand. To go back to the app's rotation, untick Follow my own plan in Edit Lineup.
                      </p>
                      {awayInPlan.map((x) => (
                        <p key={x.id} className="mt-1 text-amber-900">
                          {nameOf(x.id)} is away: their place in {x.shifts.length === 1 ? "shift" : "shifts"} {x.shifts.join(", ")} is filled from the bench during the game (the player who has played least).
                        </p>
                      ))}
                    </div>
                  )}
                  <p className="mt-3 text-xs text-muted-foreground">
                    {presentCount} players here · {ownPlan ? "following your own plan" : `${lineup.subSize} sub at a time`}. Run it live on the Court Display: it alerts you at each sub and you can change things on the fly.
                  </p>
                  {print && createPortal(
                    <div id="game-sheet-print">
                      <GameSheetPrint
                        title={`${teamName || "Our team"} Bench Sheet — vs. ${game.opponent} · ${format(date, "MMM d")}`}
                        result={print.rotation}
                        players={withLayoutRoles(rotationPlayers(print.setup), setup.settings)}
                        spotsByShift={spotsByShift}
                        halfMinutes={setup.settings.halfMinutes}
                        shiftMinutes={shiftMinutes}
                        absentNames={print.setup.players.filter((p) => lineup.absentIds.includes(p.id)).map((p) => p.name)}
                        notes={game.notes}
                      />
                    </div>,
                    document.body,
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="minutes" className="mt-4">
          <Card>
            <CardHeader><CardTitle>Planned minutes</CardTitle></CardHeader>
            <CardContent>
              {!rotation ? (
                <p className="text-sm text-muted-foreground">Set the lineup to see each player's planned minutes.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-2">Player</th>
                      <th className="px-2 py-2">Role</th>
                      <th className="px-2 py-2 text-right">Minutes{hasFlex ? " before flex" : ""}</th>
                      <th className="py-2 pl-2 text-right">Longest sit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rotation.minutes.map((m) => (
                      <tr key={m.id} className="border-b last:border-0">
                        <td className="py-2 pr-2"><Chip name={m.name} color={color(m.id)} /></td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {m.role === "guard" ? "Guard" : m.big ? "Front · Big" : "Front"}
                          {m.playingAs && <em> → {m.playingAs} today</em>}
                        </td>
                        <td className="px-2 py-2 text-right font-semibold tabular-nums">{formatMinutes(m.minutes)}</td>
                        <td className="py-2 pl-2 text-right tabular-nums">{m.longestSit ? formatClock(m.longestSit) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rotation && hasFlex && rotation.flexSuggestion.length > 0 && (
                <p className="mt-3 text-sm"><span className="font-semibold">Flex suggestion:</span> {rotation.flexSuggestion.join(", ")}</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="played" className="mt-4 space-y-4">
          <Card>
            <CardHeader><CardTitle>Starters &amp; minutes played</CardTitle></CardHeader>
            <CardContent>
              <WhoPlayed gameId={id} finished={game.status === "completed"} canEdit={canEdit} setup={setup} lineup={lineup} rotation={rotation} />
              {!stats?.tracked ? (
                <p className="text-sm text-muted-foreground">Nothing recorded yet. Open the Court Display and tap Start game; the starting five and everyone's minutes are saved as you go.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-2">Player</th>
                      <th className="px-2 py-2">Started</th>
                      {hasPoints && <th className="px-2 py-2 text-right">Points</th>}
                      <th className="py-2 pl-2 text-right">Minutes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recorded.map((p) => (
                      <tr key={p.playerId} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">
                          {p.number != null && <span className="mr-1.5 text-muted-foreground">#{p.number}</span>}
                          {p.name}
                        </td>
                        <td className="px-2 py-2">{p.started ? "Yes" : ""}</td>
                        {hasPoints && <td className="px-2 py-2 text-right tabular-nums">{p.points ?? 0}</td>}
                        <td className="py-2 pl-2 text-right tabular-nums">{formatClock(p.seconds / 60)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

        </TabsContent>
      </Tabs>

      {flexOpen && setup && lineup && rotation && (
        <FlexFiveDialog
          players={[...rotation.minutes]
            .sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name))
            .map((m) => ({ id: m.id, name: m.name, detail: formatClock(m.minutes) }))}
          initial={(lineup.flex?.ids ?? []).map(String)}
          suggested={[
            ...new Set([...rotation.flexSuggestionIds.slice(0, 5), ...[...rotation.minutes].sort((a, b) => a.minutes - b.minutes).map((m) => m.id)]),
          ].slice(0, 5)}
          detailLabel="planned minutes before the flex"
          suggestFrom={
            canEdit
              ? {
                  gameId: id,
                  roles: Object.fromEntries(setup.players.map((p) => [String(p.id), p.role === "guard" || p.role === "front" ? p.role : undefined])),
                  guardSpots: setup.settings.guardSpots,
                  frontSpots: setup.settings.frontSpots,
                }
              : undefined
          }
          saving={quickSave.isPending}
          onClose={() => setFlexOpen(false)}
          onSave={(ids) => {
            quickSave.mutate({
              flex: { minutes: lineup.flex?.minutes ?? null, ids: ids.map(Number) },
              ...(flexBuiltOn.current === undefined ? {} : { updatedAt: flexBuiltOn.current }),
            });
            setFlexOpen(false);
          }}
        />
      )}

      <AlertDialog open={askOwnPlan !== null} onOpenChange={(open) => !open && setAskOwnPlan(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make this your own plan?</AlertDialogTitle>
            <AlertDialogDescription>
              {askOwnPlan && `${nameOf(askOwnPlan.a)} and ${nameOf(askOwnPlan.b)} will trade. `}
              Changing a shift by hand makes this game's lineup your own plan: it's followed as written, and the app won't change it.
              {setup && lineup && (gameFives(setup, lineup) ? " The two fives no longer apply to this game." : gameStarterSpots(lineup) ? " The starter spots no longer apply to this game." : "")} Subs at a time and the starting order no longer change it. To go back to the app's rotation, untick Follow my own plan in Edit Lineup.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                if (askOwnPlan) trade(askOwnPlan);
                setAskOwnPlan(null);
              }}
            >
              Trade them
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {canEdit && setup && lineup !== undefined && game.status !== "completed" && (
        <ResetGame gameId={id} opponent={game.opponent} setup={setup} lineup={lineup} tracked={!!stats?.tracked} />
      )}

      {canEdit && (
        <DeleteGameButton
          game={game}
          inProgress={game.status !== "completed" && hasPlay(live?.state) && live?.state.phase !== "final"}
          alsoRefresh={[BASKETBALL_SEASON_KEY, ["basketball-lineups"], ["basketball-game-stats", id]]}
        />
      )}

      {lineupOpen && setup && (
        <SetLineupDialog
          open={lineupOpen}
          onClose={() => setLineupOpen(false)}
          setup={setup}
          initial={lineup ?? null}
          onSave={(l) => saveLineup.mutate(l)}
          saving={saveLineup.isPending}
          finished={game.status === "completed"}
        />
      )}

      <QuickScoreDialog
        game={scoreOpen && scoreOpened ? { id, opponent: scoreOpened.opponent, rowVersion: scoreOpened.rowVersion, ourScore: scoreOpened.ourScore ?? liveScore.us, opponentScore: scoreOpened.opponentScore ?? liveScore.them, changed: changedSinceOpened(scoreOpened, game) } : null}
        onClose={() => setScoreOpen(false)}
      />

      {shareOpen && (
        <ShareGameDialog
          gameId={id}
          title={`${teamName || "Us"} vs. ${game.opponent}`}
          initial={watch}
          onClose={() => setShareOpen(false)}
          onChanged={() => void qc.invalidateQueries({ queryKey: getGetGameQueryKey(id) })}
        />
      )}
      {editOpen && editOpened && (
        <EditGameDialog
          rowVersion={editOpened.rowVersion}
          changed={changedSinceOpened(editOpened, game)}
          game={{
            id: editOpened.id,
            opponent: editOpened.opponent,
            gameDate: editOpened.gameDate,
            location: editOpened.location ?? null,
            innings: editOpened.innings,
            status: editOpened.status,
            gameType: editOpened.gameType ?? null,
            competitiveness: editOpened.competitiveness ?? null,
            tournamentId: editOpened.tournamentId ?? null,
            bracketStage: editOpened.bracketStage === "pool" || editOpened.bracketStage === "bracket" ? editOpened.bracketStage : null,
            isChampionship: editOpened.isChampionship === true,
            notes: editOpened.notes ?? null,
          }}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            qc.invalidateQueries({ queryKey: getGetGameQueryKey(id) });
            qc.invalidateQueries({ queryKey: getListGamesQueryKey() });
          }}
        />
      )}
    </div>
  );
}
