import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getGetGameQueryKey } from "@workspace/api-client-react";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useTeamContext } from "@/hooks/use-team-context";
import { startState } from "@/lib/basketball-live";
import { deviceId } from "@/lib/basketball-live-sync";
import { fetchGameStatus, fetchSharedLive, hasPlay, liveQueryFn, liveQueryKey, inUse, playOnThisDevice, resetGame, type ResetResult, type SharedLive } from "@/lib/basketball-reset";
import { BASKETBALL_SEASON_KEY } from "@/lib/basketball-season";
import { gameRotationInput, type BasketballSetup, type GameLineup } from "@/lib/basketball-setup";
import { useConfirm } from "@/lib/confirm";

const SAYS: Record<Exclude<ResetResult, "done">, { title: string; description: string }> = {
  nothing: { title: "The game wasn't reset", description: "Couldn't reach the server, so nothing changed. Try again." },
  stats: { title: "Only part of the game was reset", description: "The clock and score are back to the start, but the saved minutes and points may still be there. Tap Reset game again." },
  back: { title: "Another device put the game back", description: "Close Court Display on the other device, then reset again." },
};

/** Reset a game from its page: for people who can edit, when there's something to reset and no final score saved. */
export function ResetGame({ gameId, opponent, setup, lineup, tracked }: {
  gameId: number;
  opponent: string;
  setup: BasketballSetup;
  lineup: GameLineup | null;
  /** The server has minutes or points for this game. */
  tracked: boolean;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data: team } = useTeamContext();
  const [busy, setBusy] = useState(false);
  const liveKey = liveQueryKey(gameId);
  const { data: live } = useQuery({ queryKey: liveKey, queryFn: liveQueryFn(qc, gameId), refetchOnMount: "always" });
  if (!busy && !tracked && !hasPlay(live?.state) && !playOnThisDevice(gameId)) return null;

  const refresh = () =>
    Promise.all(
      [["basketball-game-stats", gameId], ["basketball-lineups"], BASKETBALL_SEASON_KEY, liveKey, getGetGameQueryKey(gameId)].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );

  const reset = async () => {
    setBusy(true);
    try {
      let now: SharedLive | null;
      try {
        const [status, latest] = await Promise.all([fetchGameStatus(gameId), fetchSharedLive(gameId)]);
        if (status === "completed") {
          toast({ title: "This game has a final score", description: "Its stats are kept, so it can't be reset." });
          return void refresh();
        }
        now = latest;
      } catch {
        return void toast({ ...SAYS.nothing, variant: "destructive" });
      }
      const { running, other } = inUse(now, deviceId());
      const ok = await confirm({
        title: `Reset the game vs. ${opponent}?`,
        description: (
          <span className="block space-y-2">
            {running && <span className="block font-semibold text-foreground">The clock is running in this game right now.</span>}
            {other && <span className="block font-semibold text-foreground">{other} has been in this game. Close Court Display on other devices first: one that's asleep or offline can put some of the old game back.</span>}
            <span className="block">This clears the score, clock, subs, fouls, timeouts, minutes and points by player. It can't be undone.</span>
            <span className="block">The lineup, the families' link and the schedule stay.</span>
          </span>
        ),
        confirmText: "Reset game",
        variant: "destructive",
      });
      if (!ok) return;
      const result = await resetGame({ gameId, fresh: startState(gameRotationInput(setup, lineup)), name: team?.currentUser?.displayName ?? null });
      await refresh();
      toast(result === "done" ? { title: "Game reset", description: "It's back to before tip-off." } : { ...SAYS[result], variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <p className="min-w-0 text-sm text-muted-foreground">Start this game over from before tip-off.</p>
      <Button type="button" variant="outline" className="h-11 gap-2 text-destructive hover:text-destructive" disabled={busy} onClick={() => void reset()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Reset game
      </Button>
    </div>
  );
}
