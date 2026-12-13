import { lazy, Suspense, useRef } from "react";
import { Link, useRoute, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { useSwitchTeam, useTeamContext } from "@/hooks/use-team-context";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { useGameTeam } from "@/hooks/use-game-team";
import { displaySport, fieldOnOtherTeam, type Sport } from "@/lib/game-team";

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
  const { data: ctx, isLoading: ctxLoading } = useTeamContext();
  const switchTeam = useSwitchTeam();
  const chosen = useRef<{ gameId: number; sport: Sport; otherTeam: { ownerUserId: string; teamName: string } | null } | null>(null);
  if (chosen.current?.gameId !== gameId) {
    const sport = displaySport({
      gameTeam: gameTeam.data,
      gameTeamLoading: gameTeam.isLoading,
      courtGameHere: courtGameHere(gameId),
      activeSport: isLoading ? null : activeSport,
    });
    // The field reads the game through the active team: a baseball game on another team would show empty.
    // Decided when the page opens (as the sport is), so a field display already open is left as it was.
    if (sport && !(sport === "baseball" && ctxLoading)) {
      chosen.current = { gameId, sport, otherTeam: sport === "baseball" ? fieldOnOtherTeam(gameTeam.data, ctx?.activeOwnerUserId) : null };
    }
  }
  if (!chosen.current || chosen.current.gameId !== gameId) return <Loading />;
  // Switched to the game's team: the field from now on, as for any open field display.
  if (chosen.current.otherTeam && ctx?.activeOwnerUserId === chosen.current.otherTeam.ownerUserId) chosen.current.otherTeam = null;
  const other = chosen.current.otherTeam;
  if (other) {
    return (
      <div role="alert" data-testid="field-other-team" className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-lg font-semibold">This game is on {other.teamName}.</p>
        <p className="text-muted-foreground">Another team is open on your account. Switch to {other.teamName} to open this game.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button disabled={switchTeam.isPending} onClick={() => switchTeam.mutate(other.ownerUserId)}>
            Switch to {other.teamName}
          </Button>
          <Button asChild variant="outline"><Link href="/">Back</Link></Button>
        </div>
      </div>
    );
  }
  return <Suspense fallback={<Loading />}>{chosen.current.sport === "basketball" ? <Court /> : <FieldDisplay />}</Suspense>;
}
