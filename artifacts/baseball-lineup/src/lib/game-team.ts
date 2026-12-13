/**
 * Which team a game belongs to (GET /api/games/:id/team), whatever team is active on the account.
 *
 * Games are read through the account's active team, and the active team is one setting for the coach on
 * every device: switching teams on a phone changes it under a court display running on an iPad. These
 * pure rules let the shared /games/:id/display page go by the GAME's team instead (pages/game-display.tsx,
 * pages/basketball-court-display.tsx).
 */

export type Sport = "baseball" | "basketball";

/** The server's answer. "not-on-team": the game is on a team this coach is no longer on. */
export type GameTeam =
  | { kind: "on"; ownerUserId: string; sport: Sport; teamName: string | null; teamShortName?: string | null }
  | { kind: "not-on-team" }
  | { kind: "missing" };

/** Reads the answer. Throws when there's no answer (offline, server error), so the last one is kept. */
export async function readGameTeam(r: { status: number; ok: boolean; json: () => Promise<unknown> }): Promise<GameTeam> {
  if (r.status === 404) return { kind: "missing" };
  if (r.status === 403) {
    const body = (await r.json().catch(() => null)) as { notOnTeam?: unknown } | null;
    if (body?.notOnTeam === true) return { kind: "not-on-team" };
    throw new Error("GET game team refused (403)");
  }
  if (!r.ok) throw new Error(`GET game team failed (${r.status})`);
  const b = (await r.json()) as { ownerUserId?: unknown; sport?: unknown; teamName?: unknown; teamShortName?: unknown };
  if (typeof b.ownerUserId !== "string") throw new Error("GET game team: no owner");
  return {
    kind: "on",
    ownerUserId: b.ownerUserId,
    sport: b.sport === "basketball" ? "basketball" : "baseball",
    teamName: typeof b.teamName === "string" ? b.teamName : null,
    teamShortName: typeof b.teamShortName === "string" ? b.teamShortName : null,
  };
}

type Store = Pick<Storage, "getItem" | "setItem">;
const namesKey = (gameId: number) => `lineuplab:game-team-names:${gameId}`;
export interface TeamNames { teamName: string; teamShortName: string }

/**
 * The names the court display's header shows: the game's team's, from the server's answer, on the team or off
 * it. The team settings kept on the device may be another team's (the last one used here, before a switch on
 * another sign-in), and off the team the active team's settings are another team's. Without an answer: on the
 * team, its settings; off it, the names kept on the device the last time it answered (a coach taken off the
 * team is no longer told them). Nothing known: empty, and the header says "Us".
 */
export function headerNames(f: { gameId: number; gameTeam: GameTeam | undefined; offTeam: boolean; settings: TeamNames; store: Store | null }): TeamNames {
  const g = f.gameTeam;
  if (g?.kind === "on" && (g.teamName || g.teamShortName)) {
    const names = { teamName: g.teamName ?? "", teamShortName: g.teamShortName ?? "" };
    try {
      const json = JSON.stringify(names);
      if (f.store?.getItem(namesKey(f.gameId)) !== json) f.store?.setItem(namesKey(f.gameId), json);
    } catch { /* storage full or off */ }
    return names;
  }
  if (!f.offTeam) return f.settings;
  try {
    const kept = JSON.parse(f.store?.getItem(namesKey(f.gameId)) ?? "null") as Partial<TeamNames> | null;
    if (kept) return { teamName: String(kept.teamName ?? ""), teamShortName: String(kept.teamShortName ?? "") };
  } catch { /* nothing kept */ }
  return { teamName: "", teamShortName: "" };
}

/**
 * A baseball game opened while another team is active: the field display reads games through the active team,
 * so it would show an empty game. Say whose game it is instead, with a switch. Only when the coach is still on
 * that team (they can switch to it); decided when the page opens, like the sport.
 */
export function fieldOnOtherTeam(gameTeam: GameTeam | undefined, activeOwnerUserId: string | null | undefined): { ownerUserId: string; teamName: string } | null {
  if (gameTeam?.kind !== "on" || gameTeam.sport !== "baseball" || !activeOwnerUserId) return null;
  if (gameTeam.ownerUserId === activeOwnerUserId) return null;
  return { ownerUserId: gameTeam.ownerUserId, teamName: gameTeam.teamName || "its team" };
}

/**
 * Court or field for /games/:id/display. The game's own team's sport when known; else, if this device holds
 * a court game for it (play kept here), the court; else the active team's sport, as before. Null: wait.
 */
export function displaySport(f: {
  gameTeam: GameTeam | undefined;
  /** The game team look-up hasn't answered yet (and there's no earlier answer). */
  gameTeamLoading: boolean;
  /** This device has a basketball game kept for this id. */
  courtGameHere: boolean;
  activeSport: Sport | null;
}): Sport | null {
  if (f.gameTeam?.kind === "on") return f.gameTeam.sport;
  if (f.courtGameHere) return "basketball";
  if (f.gameTeamLoading) return null;
  return f.activeSport;
}

/**
 * Where this coach stands with the game's team, on the court display:
 * - "on": it's the active team (saving works as usual);
 * - "other-team": they're still on it, but another team is active on their account (switched elsewhere);
 * - "left-team": they're no longer on it;
 * - "unknown": not known yet (or the game is gone: that's the existing "deleted" handling).
 */
export type TeamStanding = "on" | "other-team" | "left-team" | "unknown";

export function teamStanding(gameTeam: GameTeam | undefined, activeOwnerUserId: string | null | undefined): TeamStanding {
  if (!gameTeam) return "unknown";
  if (gameTeam.kind === "not-on-team") return "left-team";
  if (gameTeam.kind === "missing") return "unknown";
  if (!activeOwnerUserId) return "unknown";
  return gameTeam.ownerUserId === activeOwnerUserId ? "on" : "other-team";
}
