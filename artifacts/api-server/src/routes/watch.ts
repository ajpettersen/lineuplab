import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { basketballLiveGamesTable, db, gameEventsTable, gamesTable, lineupEntriesTable, playersTable, seasonWatchLinksTable, teamSettingsTable } from "@workspace/db";
import { replay, type GameEvent } from "@workspace/scoring";
import { getSportProfile } from "@workspace/sport-profiles";
import { basketballScoreboard, familyLabels, LIVE_FOR_MS, pickSeasonGame, seasonLabels, type FamilyPlayer } from "../lib/basketballWatch";
import { verifyPassword } from "../lib/passwords";

/**
 * Public, read-only scoreboard for one game — the link a coach shares with
 * families, and the page OBS points at to burn the score into a stream.
 *
 * Mounted BEFORE requireAuth: the whole point is that nobody signs in.
 * That makes the rules here strict:
 *   - the unguessable `watchToken` is the only key, and a coach can
 *     revoke it by clearing the column;
 *   - we replay server-side and return a scoreboard, never the raw event
 *     log, so a shared link can't be mined for a team's whole history;
 *   - player names are withheld unless the coach turned them on (basketball
 *     shows the first names of players who score, never a last name). These
 *     are children and links get forwarded.
 */
const router: IRouter = Router();

/**
 * Proof that this browser typed the code, as an HttpOnly cookie. Derived
 * from the stored hash and a server secret, so it can be checked without
 * keeping any session state, and it stops being valid the moment the
 * coach changes the code or revokes the link.
 */
const passCookie = (token: string) => `lineuplab_watch_${token.slice(0, 12)}`;

function passValue(token: string, codeHash: string): string {
  const secret = process.env.SESSION_SECRET ?? process.env.DATABASE_URL ?? "lineup-lab";
  return createHmac("sha256", secret).update(`${token}:${codeHash}`).digest("hex");
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return undefined;
}

function hasPass(header: string | undefined, token: string, codeHash: string): boolean {
  const given = readCookie(header, passCookie(token));
  if (!given) return false;
  const want = passValue(token, codeHash);
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

type TeamNames = { teamName: string; teamShortName: string } | undefined;
type BoardGame = {
  id: number;
  userId: string;
  opponent: string;
  gameDate: Date;
  location: string | null;
  status: string;
  ourScore: number | null;
  opponentScore: number | null;
  streamUrl: string | null;
  streamDelaySeconds: number;
};

/**
 * A basketball game's public scoreboard, for the game's own link and the
 * team's season link. `labels` decides what families call each player; a
 * last name never goes out whichever is used.
 */
async function basketballGame(game: BoardGame, settings: TeamNames, labels: (players: FamilyPlayer[]) => (id: string) => string) {
  // Only the parts of the live game the scoreboard is built from: the rest
  // (lineups, minutes, who's out) never leaves the database, and the whole
  // thing is big for something every family asks for every few seconds.
  const part = (key: string) => sql<unknown>`${basketballLiveGamesTable.state} -> ${key}::text`;
  const [live] = await db
    .select({
      updatedAt: basketballLiveGamesTable.updatedAt,
      phase: part("phase"),
      half: part("half"),
      clockSec: part("clockSec"),
      runningSince: part("runningSince"),
      score: part("score"),
      scoreLog: part("scoreLog"),
      teamFouls: part("teamFouls"),
      oppFouls: part("oppFouls"),
      timeoutBy: part("timeoutBy"),
      halfMinutes: sql<unknown>`${basketballLiveGamesTable.state} #> '{settings,halfMinutes}'`,
      periods: sql<unknown>`${basketballLiveGamesTable.state} #> '{settings,periods}'`,
      overtimes: sql<unknown>`${basketballLiveGamesTable.state} #> '{settings,overtimes}'`,
      bonus: sql<unknown>`${basketballLiveGamesTable.state} #> '{settings,bonus}'`,
    })
    .from(basketballLiveGamesTable)
    .where(and(eq(basketballLiveGamesTable.gameId, game.id), eq(basketballLiveGamesTable.userId, game.userId)));
  const players = live
    ? await db
        .select({ id: playersTable.id, name: playersTable.name, firstName: playersTable.firstName, lastName: playersTable.lastName, number: playersTable.number })
        .from(playersTable)
        .where(and(eq(playersTable.userId, game.userId), isNull(playersTable.deletedAt)))
    : [];
  const playerLabel = labels(players);
  return {
    teamName: settings?.teamName ?? "Our team",
    teamShortName: settings?.teamShortName ?? "Us",
    opponent: game.opponent,
    gameDate: game.gameDate,
    location: game.location,
    ...basketballScoreboard({ status: game.status, us: game.ourScore, them: game.opponentScore }, live ?? null, new Date(), playerLabel),
    streamUrl: game.streamUrl,
    streamDelaySeconds: game.streamDelaySeconds,
  };
}

/** POST /watch/:token/open — { code }: check the code and remember this browser. */
router.post("/watch/:token/open", async (req, res): Promise<void> => {
  const token = String(req.params.token ?? "");
  const [game] = await db
    .select({ codeHash: gamesTable.watchCodeHash })
    .from(gamesTable)
    .where(and(eq(gamesTable.watchToken, token), isNull(gamesTable.deletedAt)));
  if (!game?.codeHash) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!code || !(await verifyPassword(code, game.codeHash))) {
    res.status(401).json({ error: "That code doesn't match." });
    return;
  }
  res.cookie(passCookie(token), passValue(token, game.codeHash), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 12 * 60 * 60 * 1000, // a long doubleheader, not forever
  });
  res.json({ ok: true });
});

/** The schedule under the scoreboard: a season, not a team's whole history. */
const SCHEDULE_MAX = 100;

/**
 * A basketball team's season follow link: every game on the schedule, live
 * when it starts, minus any the coach hid. Same rules as a game's own link
 * above (the token is the only key, a scoreboard and never the raw game,
 * no last names), and there is no code: anyone with the link can follow.
 */
router.get("/watch/team/:token", async (req, res): Promise<void> => {
  const token = String(req.params.token ?? "");
  if (token.length < 16 || token.length > 128) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const [link] = await db
    .select({ userId: seasonWatchLinksTable.userId, showNames: seasonWatchLinksTable.showNames, hidden: seasonWatchLinksTable.hiddenGameIds })
    .from(seasonWatchLinksTable)
    .where(eq(seasonWatchLinksTable.token, token));
  const [settings] = link
    ? await db
        .select({ teamName: teamSettingsTable.teamName, teamShortName: teamSettingsTable.teamShortName, sport: teamSettingsTable.sport })
        .from(teamSettingsTable)
        .where(eq(teamSettingsTable.userId, link.userId))
    : [];
  // Basketball only: a team that switched sport loses the link, not its privacy rules.
  if (!link || getSportProfile(settings?.sport).id !== "basketball") {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const now = new Date();
  const games = (
    await db
      .select({
        id: gamesTable.id,
        userId: gamesTable.userId,
        opponent: gamesTable.opponent,
        gameDate: gamesTable.gameDate,
        location: gamesTable.location,
        status: gamesTable.status,
        ourScore: gamesTable.ourScore,
        opponentScore: gamesTable.opponentScore,
        streamUrl: gamesTable.streamUrl,
        streamDelaySeconds: gamesTable.streamDelaySeconds,
      })
      .from(gamesTable)
      .where(and(eq(gamesTable.userId, link.userId), eq(gamesTable.type, "game"), isNull(gamesTable.deletedAt)))
      .orderBy(asc(gamesTable.gameDate))
  ).filter((g) => !link.hidden.includes(g.id));
  // Only the phase of each court display: none of the game itself is read here.
  const courts = games.length
    ? await db
        .select({ gameId: basketballLiveGamesTable.gameId, phase: sql<unknown>`${basketballLiveGamesTable.state} -> 'phase'`, updatedAt: basketballLiveGamesTable.updatedAt })
        .from(basketballLiveGamesTable)
        .where(
          and(
            eq(basketballLiveGamesTable.userId, link.userId),
            inArray(basketballLiveGamesTable.gameId, games.map((g) => g.id)),
            gte(basketballLiveGamesTable.updatedAt, new Date(now.getTime() - LIVE_FOR_MS)),
          ),
        )
    : [];
  const shown = pickSeasonGame(games, courts, now);

  // The rest of the season around it: when and who, and the final score. Nothing about players.
  const at = shown ? games.indexOf(shown) : games.length;
  const from = Math.max(0, Math.min(at - SCHEDULE_MAX / 2, games.length - SCHEDULE_MAX));
  const schedule = games.slice(from, from + SCHEDULE_MAX).map((g) => ({
    opponent: g.opponent,
    gameDate: g.gameDate,
    location: g.location,
    status: g.status === "cancelled" ? "cancelled" : g.status === "completed" ? "final" : "upcoming",
    score: g.status === "completed" && g.ourScore != null && g.opponentScore != null ? { us: g.ourScore, them: g.opponentScore } : null,
    current: g === shown,
  }));

  res.set("Cache-Control", "no-store");
  if (!shown) {
    res.json({
      sport: "basketball",
      season: true,
      teamName: settings?.teamName ?? "Our team",
      teamShortName: settings?.teamShortName ?? "Us",
      noGames: true,
      schedule,
    });
    return;
  }
  res.json({ ...(await basketballGame(shown, settings, seasonLabels(link.showNames))), season: true, schedule });
});

router.get("/watch/:token", async (req, res): Promise<void> => {
  const token = String(req.params.token ?? "");
  // Tokens are 32 base64url chars; anything else can't match a row.
  if (token.length < 16 || token.length > 128) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const [game] = await db
    .select({
      id: gamesTable.id,
      userId: gamesTable.userId,
      opponent: gamesTable.opponent,
      gameDate: gamesTable.gameDate,
      location: gamesTable.location,
      innings: gamesTable.innings,
      status: gamesTable.status,
      ourScore: gamesTable.ourScore,
      opponentScore: gamesTable.opponentScore,
      homeAway: gamesTable.homeAway,
      showNames: gamesTable.watchShowNames,
      codeHash: gamesTable.watchCodeHash,
      streamUrl: gamesTable.streamUrl,
      streamDelaySeconds: gamesTable.streamDelaySeconds,
    })
    .from(gamesTable)
    .where(and(eq(gamesTable.watchToken, token), isNull(gamesTable.deletedAt)));
  if (!game) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  // A code-protected link gives nothing away until the code is typed.
  if (game.codeHash && !hasPass(req.headers.cookie, token, game.codeHash)) {
    res.status(401).json({ needsCode: true });
    return;
  }

  const [settings] = await db
    .select({ teamName: teamSettingsTable.teamName, teamShortName: teamSettingsTable.teamShortName, sport: teamSettingsTable.sport })
    .from(teamSettingsTable)
    .where(eq(teamSettingsTable.userId, game.userId));

  if (getSportProfile(settings?.sport).id === "basketball") {
    // Who scored, when the scorer said: first names, always; `watchShowNames` is baseball's.
    res.set("Cache-Control", "no-store");
    res.json(await basketballGame(game, settings, familyLabels));
    return;
  }

  const rows = await db
    .select({ seq: gameEventsTable.seq, type: gameEventsTable.type, payload: gameEventsTable.payload })
    .from(gameEventsTable)
    .where(eq(gameEventsTable.gameId, game.id))
    .orderBy(asc(gameEventsTable.seq));
  // Same as the scorekeeper's reader: the type column has to be merged
  // back in or every event replays as a no-op.
  const events = rows.map((r) => ({ seq: r.seq, type: r.type, ...(r.payload as object) })) as GameEvent[];

  // Roster for the batting order and the play-by-play. When the coach
  // hasn't allowed names, players are announced by number instead.
  const roster = await db
    .select({ id: playersTable.id, name: playersTable.name, number: playersTable.number })
    .from(playersTable)
    .where(and(eq(playersTable.userId, game.userId), isNull(playersTable.deletedAt)));
  const nameOf = (playerId: number): string => {
    const player = roster.find((r) => r.id === playerId);
    if (!player) return "A player";
    if (game.showNames) return player.name;
    return player.number != null ? `#${player.number}` : "A player";
  };

  const order = (
    await db
      .select({ playerId: lineupEntriesTable.playerId, battingOrder: lineupEntriesTable.battingOrder })
      .from(lineupEntriesTable)
      .where(and(eq(lineupEntriesTable.gameId, game.id), eq(lineupEntriesTable.inning, 1)))
  )
    .filter((e) => e.battingOrder != null)
    .sort((a, b) => (a.battingOrder ?? 0) - (b.battingOrder ?? 0))
    .map((e) => e.playerId);

  const state = replay(events, {
    weAreHome: game.homeAway !== "away",
    innings: game.innings,
    ourOrder: order,
    nameOf,
  });

  // Scored games win over the stored totals, which only get filled in
  // afterwards; a game nobody scored still shows its final score.
  const scored = events.length > 0;
  const current = scored
    ? {
        inning: state.inning,
        half: state.half,
        outs: state.outs,
        balls: state.balls,
        strikes: state.strikes,
        bases: state.bases,
        us: state.ourScore,
        them: state.theirScore,
        ourRuns: state.ourRuns,
        theirRuns: state.theirRuns,
        complete: state.complete,
      }
    : {
        inning: 1,
        half: "top" as const,
        outs: 0,
        balls: 0,
        strikes: 0,
        bases: [false, false, false] as [boolean, boolean, boolean],
        us: game.ourScore ?? 0,
        them: game.opponentScore ?? 0,
        ourRuns: [],
        theirRuns: [],
        complete: game.status === "completed",
      };

  // Who's pitching, by name only if the coach allowed names.
  let pitcher: string | null = null;
  let pitcherId: number | null = null;
  if (scored) {
    const [entry] = await db
      .select({ playerId: lineupEntriesTable.playerId })
      .from(lineupEntriesTable)
      .where(and(eq(lineupEntriesTable.gameId, game.id), eq(lineupEntriesTable.inning, state.inning), eq(lineupEntriesTable.position, "P")))
      .limit(1);
    if (entry) {
      const [player] = await db
        .select({ name: playersTable.name, number: playersTable.number })
        .from(playersTable)
        .where(eq(playersTable.id, entry.playerId));
      if (player) {
        pitcherId = entry.playerId;
        pitcher = game.showNames ? player.name : player.number != null ? `#${player.number}` : "Pitcher";
      }
    }
  }

  res.set("Cache-Control", "no-store");
  res.json({
    teamName: settings?.teamName ?? "Our team",
    teamShortName: settings?.teamShortName ?? "Us",
    opponent: game.opponent,
    gameDate: game.gameDate,
    location: game.location,
    innings: game.innings,
    scored,
    state: current,
    pitcher,
    // This pitcher's own count, not the game's total.
    pitchCount: pitcherId != null ? state.pitchesByPlayer[pitcherId] ?? 0 : null,
    atBat: state.atBat != null ? nameOf(state.atBat) : null,
    // Newest first so a viewer joining late reads the latest play at the
    // top; capped so a long game doesn't balloon the response.
    playByPlay: state.playByPlay
      .slice(-40)
      .reverse()
      .map((line) => ({
        seq: line.seq,
        inning: line.inning,
        half: line.half,
        ours: line.ours,
        text: line.text,
      })),
    streamUrl: game.streamUrl,
    streamDelaySeconds: game.streamDelaySeconds,
  });
});

export default router;
