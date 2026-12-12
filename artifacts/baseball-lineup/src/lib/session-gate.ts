/**
 * "May the saves waiting on this device go out now?"
 *
 * Yes only when the server has confirmed who is signed in AND that user is
 * the one the waiting saves belong to. Every path that sends a queued save
 * asks first (the query client's paused mutations, the Field Display queue,
 * the basketball stats outbox), so:
 *  - a sign-in that ran out doesn't burn the queue on "not signed in" errors;
 *  - coach A's waiting saves never go out under coach B.
 *
 * lib/auth.tsx supplies the real check. With none set (tests, or before the
 * app has started) the answer is yes, which is how it worked before.
 */
type Gate = () => Promise<boolean>;

let gate: Gate | null = null;

export function setReplayGate(next: Gate | null): void {
  gate = next;
}

export function mayReplay(): Promise<boolean> {
  if (!gate) return Promise.resolve(true);
  return gate()
    .then((ok) => (ok && teamGate ? teamGate() : ok))
    .catch(() => false);
}

/**
 * The second question: is the coach's active team still the one the waiting
 * saves were made on (lib/queue-team.ts)? App.tsx supplies it.
 */
let teamGate: Gate | null = null;

export function setTeamGate(next: Gate | null): void {
  teamGate = next;
}

/** The gate's rule, separate so it can be tested. */
export function replayAllowed(session: { status: string; verified?: boolean; user?: { userId: string } } | null, owner: string | null): boolean {
  if (!session || session.status !== "signed-in" || !session.verified || !session.user) return false;
  return owner === null || owner === session.user.userId;
}

/**
 * The app has finished dealing with a change of user (dropped the last
 * coach's data, or decided there was nothing to drop). Until then nothing
 * waiting may go out: on a sign-in the wipe must come first.
 */
let settled: string | null | undefined;
const waiters = new Set<() => void>();

export function markSessionSettled(userId: string | null): void {
  settled = userId;
  for (const w of [...waiters]) w();
}

/** Resolves true once the app has settled on `userId`; false if it hasn't within `timeoutMs`. */
export function sessionSettledFor(userId: string, timeoutMs = 10_000): Promise<boolean> {
  if (settled === userId) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      waiters.delete(check);
      clearTimeout(timer);
      resolve(ok);
    };
    const check = () => {
      if (settled === userId) done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    waiters.add(check);
  });
}
