import type { QueryClient } from "@tanstack/react-query";

/**
 * Throws away everything the query cache holds, and has every page that
 * is on screen load its data again.
 *
 * Use this instead of `qc.clear()` when a page may already be showing.
 * `clear()` drops queries without telling the pages watching them: a
 * request that was in flight finishes into a query nobody holds any
 * more, and the page waits on its spinner for ever. That is what left
 * the invite page blank after signing up from an invite link: the
 * sign-in wipe ran just after the page had asked for the invite.
 *
 * Nothing from before the wipe survives: queries no page is watching
 * are removed, watched ones go back to empty and are fetched afresh,
 * and saves still queued from the previous session are dropped.
 */
export function wipeQueryCache(qc: QueryClient): Promise<void> {
  qc.getMutationCache().clear();
  qc.removeQueries({ type: "inactive" });
  return qc.resetQueries();
}

/**
 * The sign-in is gone (it ran out), but saves are still waiting on this
 * device: the saved data goes, the waiting saves stay. They go out only if
 * the same coach signs in again; anyone else signing in drops them
 * (lib/session-change.ts).
 */
export function wipeSavedDataKeepQueue(qc: QueryClient): Promise<void> {
  qc.removeQueries({ type: "inactive" });
  return qc.resetQueries();
}
