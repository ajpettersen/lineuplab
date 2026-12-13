import { useQuery } from "@tanstack/react-query";
import { readGameTeam, type GameTeam } from "@/lib/game-team";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export const gameTeamKey = (gameId: number) => ["game-team", gameId] as const;

/**
 * The team a game belongs to and its sport, whatever team is active (lib/game-team). A game never changes
 * team, so one answer is kept (and kept on the device for offline); it's asked again only when told to.
 */
export function useGameTeam(gameId: number) {
  return useQuery<GameTeam>({
    queryKey: gameTeamKey(gameId),
    enabled: gameId > 0,
    queryFn: async () => readGameTeam(await fetch(`${BASE}/api/games/${gameId}/team`, { credentials: "same-origin" })),
    staleTime: Infinity,
    retry: 1,
  });
}
