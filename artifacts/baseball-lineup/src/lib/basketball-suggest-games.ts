import type { GameLog } from "./basketball-lineups.ts";

/**
 * The logs a suggestion is made from while a game is on: earlier games only.
 * The game in progress is left out, so it can't count toward "2 games" or
 * "12 minutes together" the moment it starts, and the numbers don't move
 * under the coach during the game.
 */
export function earlierGames(games: GameLog[], currentGameId: number): GameLog[] {
  return games.filter((g) => g.gameId !== currentGameId);
}
