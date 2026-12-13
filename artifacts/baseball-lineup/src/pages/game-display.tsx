import { lazy, Suspense, useRef } from "react";
import { useRoute, useSearch } from "wouter";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { useGameTeam } from "@/hooks/use-game-team";
import { displaySport, type Sport } from "@/lib/game-team";

// /games/:id/display: the baseball field for baseball games, the half court
// for basketball games. Both are split out so each sport only downloads its own.
const FieldDisplay = lazy(() => import("@/pages/field-display"));
const CourtDisplay = lazy(() => import("@/pages/basketball-court-display"));
const IpadView = lazy(() => import("@/components/basketball/ipad-view").then((m) => ({ default: m.IpadView })));
const InIpadFrame = lazy(() => import("@/components/basketball/ipad-view").then((m) => ({ default: m.InIpadFrame })));

/** ?view=ipad shows the court display at iPad size on a computer; ?frame=ipad is the display inside it. */
function Court() {
  const [, params] = useRoute("/games/:id/display");
  const search = new URLSearchParams(useSearch());
  if (search.get("view") === "ipad" && params?.id) return <IpadView gameId={params.id} />;
  if (search.get("frame") === "ipad") return <InIpadFrame><CourtDisplay framed /></InIpadFrame>;
  return <CourtDisplay />;
}

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-[100dvh] items-center justify-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
    </div>
  );
}

/** A court game for this id is kept on this device (the court display's own copy). */
function courtGameHere(gameId: number): boolean {
  try {
    return !!localStorage.getItem(`lineuplab:basketball-live:${gameId}`);
  } catch {
    return false;
  }
}

/**
 * Court or field goes by the GAME's sport (its team's), not the active team's (lib/game-team): the active
 * team is one setting for the whole account, and switching it on another device must not swap an open
 * display to the other sport. Once chosen, it stays for as long as this game is open here.
 */
export default function GameDisplay() {
  const [, params] = useRoute("/games/:id/display");
  const gameId = parseInt(params?.id ?? "0");
  const gameTeam = useGameTeam(gameId);
  const { sport: activeSport, isLoading } = useTeamSettings();
  const chosen = useRef<{ gameId: number; sport: Sport } | null>(null);
  if (chosen.current?.gameId !== gameId) {
    const sport = displaySport({
      gameTeam: gameTeam.data,
      gameTeamLoading: gameTeam.isLoading,
      courtGameHere: courtGameHere(gameId),
      activeSport: isLoading ? null : activeSport,
    });
    if (sport) chosen.current = { gameId, sport };
  }
  if (!chosen.current || chosen.current.gameId !== gameId) return <Loading />;
  return <Suspense fallback={<Loading />}>{chosen.current.sport === "basketball" ? <Court /> : <FieldDisplay />}</Suspense>;
}
