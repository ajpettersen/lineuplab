/**
 * Which team the saves waiting on this device were made on.
 *
 * The server files every save under the coach's ACTIVE team, and the active
 * team is one setting shared by all of that coach's devices. So a save made
 * on Hoops while offline would land on another team if the active team had
 * changed by the time it went out (switched on another device, or reset at
 * sign-in). A player could be added to the wrong team.
 *
 * So the device notes the team it is working on, FREEZES that note while
 * anything is waiting, and before sending asks the server which team is
 * active now. Not the same team: nothing is sent, the saves stay, and the
 * coach is told to switch back. They go out when the active team is that
 * team again.
 *
 * While saves made on one team wait and another team is active, a NEW save
 * that would have to wait too (no connection) is refused with words: the
 * queue has one team note, so a save for a second team must never join it.
 * (With a connection the new save goes straight to the active team, which
 * is the team it was made on.)
 *
 * And when the coach no longer has the noted team at all (removed while a
 * save waited), switching back is impossible: the waiting saves are dropped
 * and the coach is told, the same ending as a save the server refuses.
 *
 * What this can't cover: another device switching teams in the instant
 * between that check and the send. Closing that needs the server to refuse
 * a save that names a different team than the active one.
 */
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const QUEUE_TEAM_KEY = "lineupLab.queueTeam.v1";
export const SAVES_HELD_EVENT = "ll:saves-held-for-team";

export interface QueueTeam {
  ownerUserId: string;
  teamName: string | null;
}

function local(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readQueueTeam(store: Store | null = local()): QueueTeam | null {
  try {
    const v = JSON.parse(store?.getItem(QUEUE_TEAM_KEY) ?? "null") as Partial<QueueTeam> | null;
    if (v && typeof v.ownerUserId === "string" && v.ownerUserId) {
      return { ownerUserId: v.ownerUserId, teamName: typeof v.teamName === "string" ? v.teamName : null };
    }
  } catch {
    /* unreadable: nothing noted */
  }
  return null;
}

/**
 * The app has seen which team is active. Note it, unless saves are waiting:
 * then the note stays on the team those saves were made on. Returns true if
 * the active team seen is the noted one (after noting).
 */
export function noteActiveTeam(team: QueueTeam, hasWaiting: boolean, store: Store | null = local()): boolean {
  const noted = readQueueTeam(store);
  if (hasWaiting && noted) return noted.ownerUserId === team.ownerUserId;
  if (!noted || noted.ownerUserId !== team.ownerUserId || (team.teamName && noted.teamName !== team.teamName)) {
    try {
      store?.setItem(QUEUE_TEAM_KEY, JSON.stringify({ ownerUserId: team.ownerUserId, teamName: team.teamName ?? noted?.teamName ?? null }));
    } catch {
      // storage unavailable: nothing is noted, and nothing is held back (as before this existed)
    }
  }
  return true;
}

/** Forget the note (the waiting saves it was for are gone). */
export function forgetQueueTeam(store: Store | null = local()): void {
  try {
    store?.removeItem(QUEUE_TEAM_KEY);
  } catch {
    // ignore
  }
}

/**
 * The team that saves are waiting for, when the device knows a DIFFERENT team is active now; else null.
 * While this is set, nothing new may join the queue.
 */
export function heldFor(activeOwnerUserId: string | null | undefined, hasWaiting: boolean, store: Store | null = local()): QueueTeam | null {
  if (!hasWaiting || !activeOwnerUserId) return null;
  const noted = readQueueTeam(store);
  return noted && noted.ownerUserId !== activeOwnerUserId ? noted : null;
}

export const SAVE_BLOCKED_EVENT = "ll:save-blocked-for-team";

/** What the coach is told when a new save is refused because another team's saves are waiting. */
export function blockedMessage(team: QueueTeam): string {
  const name = team.teamName?.trim() || "your other team";
  return `Changes you made on ${name} are still waiting on this device. Switch back to ${name} to save them first.`;
}

/**
 * True when the team the waiting saves were made on is no longer one of the coach's teams, by the server's
 * own list. `teamIds`: every team the coach can open now. A master admin visits teams that are in no list,
 * so for them this is never true.
 */
export function lostTheTeam(noted: QueueTeam | null, activeOwnerUserId: string, teamIds: readonly string[], isMasterAdmin: boolean): boolean {
  if (!noted || isMasterAdmin) return false;
  return noted.ownerUserId !== activeOwnerUserId && !teamIds.includes(noted.ownerUserId);
}

export function heldMessage(team: QueueTeam): string {
  const name = team.teamName?.trim() || "your other team";
  return `Changes you made on ${name} are waiting on this device. Switch back to ${name} to save them.`;
}

/**
 * Checked once after each load and each spell without a confirmed
 * connection, which is when the active team can have moved without this
 * device knowing. `confirmed` remembers a pass until then.
 */
export function createTeamCheck(o: {
  /** The server's active team right now, or null if it couldn't be asked. */
  askActiveTeam: () => Promise<string | null>;
  hasWaiting: () => boolean;
  onHeld: (team: QueueTeam) => void;
  store?: Store | null;
  now?: () => number;
}) {
  const now = o.now ?? Date.now;
  let confirmed = false;
  let lastRefusedAt = -Infinity;
  return {
    /** The connection or the sign-in was in doubt: check again before the next send. */
    reset() {
      confirmed = false;
      lastRefusedAt = -Infinity;
    },
    async allows(): Promise<boolean> {
      // Nothing waiting: nothing made earlier that could land on the wrong team.
      if (!o.hasWaiting()) return true;
      const noted = readQueueTeam(o.store === undefined ? local() : o.store);
      if (!noted) return true;
      if (confirmed) return true;
      // Just refused: don't ask the server again on every try.
      if (now() - lastRefusedAt < 10_000) return false;
      const active = await o.askActiveTeam();
      if (active === noted.ownerUserId) {
        confirmed = true;
        return true;
      }
      lastRefusedAt = now();
      if (active !== null) o.onHeld(noted);
      return false;
    },
  };
}
