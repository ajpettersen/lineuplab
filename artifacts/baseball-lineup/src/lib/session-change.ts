/**
 * What to do with this device's saved data and waiting saves when the
 * signed-in user changes. Pure, so the shared-device rules can be tested
 * (test/session-change.test.ts); App.tsx carries the plan out.
 *
 * The rules:
 *  - The same coach, confirmed again after a spell with no connection: nothing
 *    happens. No team switch, nothing wiped, waiting saves go out.
 *  - A different coach: everything of the last coach's goes first: the saved
 *    data, the waiting saves, the per-game copies. Nothing of A's is shown
 *    to B or sent as B.
 *  - The coach pressed Sign out: saved data and the queue of waiting saves go.
 *  - The server says the sign-in is gone (it expired): the saved data goes
 *    from the screen and the device, but waiting saves stay. They go out only
 *    if the same coach signs in again; anyone else signing in drops them.
 */

export interface SessionChange {
  /** The user before: undefined on the first answer after the app opens. */
  prev: string | null | undefined;
  /** `prev` is null only because the server couldn't be asked (and this device had nobody to go by). */
  prevUnknown?: boolean;
  /** The server had confirmed `prev`. */
  prevVerified?: boolean;
  next: string | null;
  /** The server confirmed `next` (false: no connection, going by who was last signed in here). */
  nextVerified: boolean;
  /** Whose data is on this device (lib/session-memory.ts), or null if never noted. */
  owner: string | null;
  /** `next` is null because the coach pressed Sign out. */
  explicitSignOut: boolean;
  /** Saves are waiting on this device. */
  hasQueue: boolean;
}

export interface SessionPlan {
  /** Note `next` as signed in here, and as the owner of what's on this device. */
  remember: boolean;
  /** Stop treating anyone as signed in here when the server can't be asked. */
  forgetHint: boolean;
  /** "all": saved data and waiting saves. "data": saved data only; waiting saves stay. */
  wipe: "none" | "data" | "all";
  /** Also drop the per-game copies and waiting saves kept outside the query cache. */
  dropDeviceData: boolean;
  /** Land on the coach's default team (a real, fresh sign-in). */
  resetTeam: boolean;
  /** Send the waiting saves now. */
  replay: boolean;
}

const NOTHING: SessionPlan = { remember: false, forgetHint: false, wipe: "none", dropDeviceData: false, resetTeam: false, replay: false };

export function planSessionChange(c: SessionChange): SessionPlan {
  const { prev, next, owner } = c;

  if (next !== null && !c.nextVerified) {
    // No connection: the coach is whoever this device last saw. Touch nothing.
    return NOTHING;
  }

  if (next === null) {
    // First answer and nobody is signed in, or nothing changed: the sign-in page shows; what's saved waits for a sign-in.
    if (prev === undefined || prev === null) return NOTHING;
    return c.explicitSignOut
      ? { ...NOTHING, forgetHint: true, wipe: "all" }
      : { ...NOTHING, forgetHint: true, wipe: "data" };
  }

  // From here `next` is a user the server confirmed.
  const stranger = owner !== null && owner !== next;

  // The same coach, confirmed after a spell with no connection: send what's waiting. Nothing else changes.
  if (prev === next) {
    // (What's on the device being someone else's can't happen here, since the owner is noted when a
    // coach is confirmed; if it ever did, the rule is the same as everywhere: it goes, unsent.)
    if (stranger) return { ...NOTHING, remember: true, wipe: "all", dropDeviceData: true };
    return { ...NOTHING, remember: true, replay: c.prevVerified === false };
  }

  if (prev === undefined) {
    // The app opened already signed in. Normally the same coach as last time; if not, nothing of the last coach's may stay.
    return stranger ? { ...NOTHING, remember: true, wipe: "all", dropDeviceData: true } : { ...NOTHING, remember: true };
  }

  if (prev === null) {
    // The app opened with no connection and nobody to go by, and it turns out the coach who owns
    // what's here was signed in all along: not a new sign-in.
    if (c.prevUnknown && owner === next) return { ...NOTHING, remember: true, replay: true };
    // The same, on a device that has never noted an owner (it was signed in before the app kept that note, and
    // this is its first answer from the server). Nothing here can be told apart from another coach's, so it all
    // goes, as before; but nobody chose to sign in just now, so the coach is NOT moved to their default team.
    if (c.prevUnknown && owner === null) return { remember: true, forgetHint: false, wipe: "all", dropDeviceData: false, resetTeam: false, replay: false };
    // Someone just signed in on the sign-in page.
    if (stranger) return { remember: true, forgetHint: false, wipe: "all", dropDeviceData: true, resetTeam: true, replay: false };
    // The same coach back after their sign-in ran out, with saves still waiting: those were made on the team they
    // were working on, so don't move them to their default team first. Send them, then load fresh.
    if (owner === next && c.hasQueue) return { remember: true, forgetHint: false, wipe: "data", dropDeviceData: false, resetTeam: false, replay: true };
    return { remember: true, forgetHint: false, wipe: "all", dropDeviceData: false, resetTeam: true, replay: false };
  }

  // One user straight to another, without a sign-out in between.
  return { ...NOTHING, remember: true, wipe: "all", dropDeviceData: stranger };
}
