/**
 * What this device remembers about who signed in on it, kept in
 * localStorage so it's there on a load with no connection.
 *
 * Two things, on purpose separate:
 *  - the HINT: who is signed in here right now, as far as this device
 *    knows. It lets the app open as that coach when the server can't be
 *    asked. Signing out, or the server saying the sign-in is gone, forgets it.
 *  - the OWNER: whose saved data and waiting saves are on this device. It
 *    outlives a sign-out, so that when someone signs in we can tell "the
 *    same coach again" (their waiting saves go out) from "a different
 *    coach" (everything of the last coach's is dropped first).
 */

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const HINT_KEY = "lineupLab.hadSession.v1";
const OWNER_KEY = "lineupLab.deviceUser.v1";

export interface RememberedUser {
  userId: string;
  email: string | null;
  displayName: string | null;
}

/**
 * "user": we know who. "legacy": a version before this one noted only THAT
 * someone had signed in, not who, so the app can't act as them; it falls
 * back to showing the saved team view-only until the next load online.
 */
export type SignedInHint = { kind: "user"; user: RememberedUser } | { kind: "legacy" } | null;

function local(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSignedInHint(store: Store | null = local()): SignedInHint {
  let raw: string | null = null;
  try {
    raw = store?.getItem(HINT_KEY) ?? null;
  } catch {
    return null;
  }
  if (raw == null) return null;
  try {
    const v = JSON.parse(raw) as Partial<RememberedUser> | number | null;
    if (v && typeof v === "object" && typeof v.userId === "string" && v.userId) {
      return {
        kind: "user",
        user: {
          userId: v.userId,
          email: typeof v.email === "string" ? v.email : null,
          displayName: typeof v.displayName === "string" ? v.displayName : null,
        },
      };
    }
  } catch {
    /* not JSON: the old timestamp */
  }
  return { kind: "legacy" };
}

/** The server confirmed this user is signed in on this device. */
export function rememberSignedIn(user: RememberedUser, store: Store | null = local()): void {
  try {
    store?.setItem(HINT_KEY, JSON.stringify({ userId: user.userId, email: user.email, displayName: user.displayName, at: Date.now() }));
    store?.setItem(OWNER_KEY, user.userId);
  } catch {
    // Private mode / storage disabled: opening offline simply won't work.
  }
}

/** Nobody is signed in here any more (signed out, or the server said the sign-in is gone). */
export function forgetSignedIn(store: Store | null = local()): void {
  try {
    store?.removeItem(HINT_KEY);
  } catch {
    // ignore
  }
}

/** Whose data and waiting saves are on this device, or null if never noted. */
export function deviceOwner(store: Store | null = local()): string | null {
  try {
    return store?.getItem(OWNER_KEY) || null;
  } catch {
    return null;
  }
}

/** Saves waiting on this device outside the query cache (each sends itself when it can). */
const WAITING_PREFIXES = [
  "fd-pending-save-v1:",
  "fd-pending-game-patch-v1:",
  "lineuplab:basketball-stats-pending:",
  "lineuplab:basketball-live-pending:",
  "lineuplab:basketball-live-refused:",
  "lineuplab:scoring-queue:",
];

/** A coach's team data kept on the device per game, outside the query cache. */
const TEAM_DATA_PREFIXES = [
  ...WAITING_PREFIXES,
  "fd-game-cache-v1:",
  "fd-lineup-cache-v1:",
  "fd-current-inning-v1:",
  "fd-pitch-warn-v1:",
  "fd-time-warn-v1:",
  "lineuplab:basketball-live:",
  "lineuplab:basketball-live-seen:",
  "lineuplab:basketball-live-kept:",
  "lineuplab:bench-side:",
  "lineuplab:basketball-live-run:",
  "lineuplab:no-closing-suggestion:",
  "ll:conflict-history",
  // Which team the waiting saves were made on (lib/queue-team.ts).
  "lineupLab.queueTeam.v1",
];

function keysWith(prefixes: string[], store: Store | null): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < (store?.length ?? 0); i++) {
      const k = store!.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) keys.push(k);
    }
  } catch {
    return [];
  }
  return keys;
}

/** True when a save is waiting on this device outside the query cache. */
export function hasWaitingDeviceSaves(store: Store | null = local()): boolean {
  return keysWith(WAITING_PREFIXES, store).length > 0;
}

/** Drop the saves waiting on this device outside the query cache (the coach lost the team they were for). Returns how many. */
export function dropWaitingDeviceSaves(store: Store | null = local()): number {
  const keys = keysWith(WAITING_PREFIXES, store);
  for (const k of keys) {
    try {
      store?.removeItem(k);
    } catch {
      // ignore
    }
  }
  return keys.length;
}

/**
 * A different coach is taking over this device: drop the last coach's games,
 * lineups and waiting saves kept outside the query cache, so none of it is
 * shown to, or sent as, the new coach. Display preferences (brightness,
 * sounds) stay. Returns how many entries were removed.
 */
export function clearDeviceTeamData(store: Store | null = local()): number {
  const keys = keysWith(TEAM_DATA_PREFIXES, store);
  for (const k of keys) {
    try {
      store?.removeItem(k);
    } catch {
      // ignore
    }
  }
  return keys.length;
}
