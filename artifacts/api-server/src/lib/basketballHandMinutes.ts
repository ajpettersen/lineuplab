/**
 * "Add who played": minutes a coach enters by hand after a game that the
 * court display never tracked. This checks that what was entered could have
 * happened in one game; the route (routes/basketball-rotation.ts) checks whose
 * game it is and that nothing tracked would be overwritten.
 */

export interface HandMinutes {
  starterIds: number[];
  /** Player id (as a string key) → seconds on court. Zero = didn't play. */
  playedSec: Record<string, number>;
}

/** What's wrong with a hand entry, in words a coach can act on; null when it's fine. */
export function handMinutesProblem(opts: {
  /** Regulation length of the game in seconds (periods × period length). */
  gameSec: number;
  /** The team's current roster. */
  rosterIds: number[];
  entry: HandMinutes;
}): string | null {
  const { gameSec, entry } = opts;
  const roster = new Set(opts.rosterIds);
  const played = Object.entries(entry.playedSec).filter(([, sec]) => sec > 0);
  if (played.length === 0) return "Tick at least one player who played.";
  const mentioned = [...played.map(([id]) => Number(id)), ...entry.starterIds];
  if (mentioned.some((id) => !roster.has(id))) return "One of those players isn't on this team's roster.";
  if (new Set(entry.starterIds).size !== entry.starterIds.length) return "A starter is listed twice.";
  if (entry.starterIds.length > 5) return "Only five players can start.";
  const playedIds = new Set(played.map(([id]) => Number(id)));
  if (entry.starterIds.some((id) => !playedIds.has(id))) return "A starter needs some minutes.";
  if (played.some(([, sec]) => !Number.isFinite(sec) || sec > gameSec)) {
    return `Nobody can play more than the ${Math.round(gameSec / 60)}-minute game.`;
  }
  const total = played.reduce((sum, [, sec]) => sum + sec, 0);
  if (total > 5 * gameSec) return "That's more minutes than five players on the court can play in this game.";
  return null;
}

/** The entry as stored: only players with minutes, whole seconds. */
export function storedHandMinutes(entry: HandMinutes): HandMinutes {
  return {
    starterIds: [...entry.starterIds],
    playedSec: Object.fromEntries(
      Object.entries(entry.playedSec)
        .filter(([, sec]) => sec > 0)
        .map(([id, sec]) => [id, Math.round(sec)]),
    ),
  };
}
