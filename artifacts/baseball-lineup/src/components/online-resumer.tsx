import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { bumpOfflineQueueCount } from "@/lib/offline-queue";
import {
  drainOfflineWrites,
  OFFLINE_WRITE_STUCK_EVENT,
} from "@/lib/offline-drain";
import { OFFLINE_RESUME_COMPLETE_EVENT } from "@/lib/prefetch-offline";
import { resumeWaitingSaves } from "@/lib/resume-waiting-saves";
import { SAVE_REFUSED_EVENT, saveRefusedMessage } from "@/lib/save-refused";
import { ApiError, getGetTeamSettingsQueryKey } from "@workspace/api-client-react";
import { sendAllPendingStats } from "@/lib/basketball-stats-outbox";
import { useToast } from "@/hooks/use-toast";

/**
 * Global "wifi is back" handler.
 *
 * React Query mutations using the default `networkMode: "online"` get
 * paused (not failed) while the browser is offline — they sit in
 * memory until something asks them to resume. This component listens
 * for the browser's `online` event and:
 *
 *   1. Calls `qc.resumePausedMutations()` to flush every paused
 *      mutation in the cache. Surfaces that explicitly opt out (e.g.
 *      Field Display, which uses `networkMode: "always"` and runs its
 *      own localStorage queue) are unaffected because their mutations
 *      were never paused.
 *
 *   2. Drains the localStorage offline write queue (`drainOfflineWrites`).
 *      This is the cross-page version of the field-display's per-page
 *      flushSave / flushGameSave — it runs whether or not the field
 *      display is mounted, so a coach who exits the field display
 *      while still offline doesn't strand their pending writes. CRITICALLY,
 *      this also runs BEFORE step 3 to fix a race that used to cause
 *      offline edits to silently revert: if invalidateQueries fired
 *      first, its background GETs would return stale server data and
 *      clobber the optimistic UI before the queued POSTs could land.
 *      Now the POSTs go out first; the GETs that follow return server
 *      state that already includes the writes.
 *
 *   3. Invalidates every query so freshly-resumed mutations and any
 *      server-side state changes that happened while offline get
 *      pulled back in.
 *
 *   4. Re-scans the localStorage offline queue so the SyncStatusChip
 *      reflects any drains that happened during the resume.
 *
 * Mounted once, inside PersistQueryClientProvider so it shares the
 * same QueryClient instance.
 */
export function OnlineResumer() {
  const qc = useQueryClient();
  const { toast } = useToast();

  // Surface a toast when a queued offline write gets stuck (a
  // persistent server rejection that would otherwise retry forever
  // invisibly). The write is never dropped — this is feedback only so
  // the coach knows to reopen the game / check connectivity.
  useEffect(() => {
    const onStuck = () => {
      toast({
        variant: "destructive",
        title: "A change couldn't sync",
        description:
          "A saved game update keeps failing to reach the server. It's still queued — reopen that game's Field Display or check your connection to retry.",
        duration: 10000,
      });
    };
    window.addEventListener(OFFLINE_WRITE_STUCK_EVENT, onStuck);
    return () => window.removeEventListener(OFFLINE_WRITE_STUCK_EVENT, onStuck);
  }, [toast]);

  // A waiting save the server refused (403) when it finally went out: it's dropped, and the coach is told once.
  useEffect(() => {
    let lastToldAt = 0;
    const tell = () => {
      if (Date.now() - lastToldAt < 10_000) return;
      lastToldAt = Date.now();
      const settings = qc.getQueryData<{ teamName?: string | null }>(getGetTeamSettingsQueryKey());
      toast({ variant: "destructive", title: "Changes not saved", description: saveRefusedMessage(settings?.teamName), duration: 15000 });
    };
    window.addEventListener(SAVE_REFUSED_EVENT, tell);
    // The query client's own waiting saves: note which ones waited, and speak up if one of those is refused.
    const waited = new WeakSet<object>();
    const unsubscribe = qc.getMutationCache().subscribe((event) => {
      if (event.type !== "added" && event.type !== "updated") return;
      if (event.mutation.state.isPaused) waited.add(event.mutation);
      if (event.type !== "updated" || event.action.type !== "error") return;
      const err = event.action.error;
      if (err instanceof ApiError && err.status === 403 && waited.has(event.mutation)) tell();
    });
    return () => {
      window.removeEventListener(SAVE_REFUSED_EVENT, tell);
      unsubscribe();
    };
  }, [qc, toast]);

  useEffect(() => {
    // The steps and their order are in lib/resume-waiting-saves.ts. It first makes sure the coach
    // is still signed in: a sign-in that ran out while offline must not burn the queue on errors.
    const handleOnline = () => void resumeWaitingSaves(qc);

    window.addEventListener("online", handleOnline);
    // Boot path: drain localStorage writes left over from a prior
    // offline session. (Resuming rehydrated paused mutations is
    // handled by PersistQueryClientProvider's `onSuccess` callback
    // in App.tsx — that fires AFTER async IndexedDB rehydration, so
    // it's the only place we know the MutationCache has actually
    // been populated. Doing it here would race the rehydrate and
    // silently no-op until the next `online` event.)
    if (typeof navigator !== "undefined" && navigator.onLine) {
      void sendAllPendingStats().then((sent) => {
        if (sent) void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("basketball-") });
      });
      void drainOfflineWrites().then(() => {
        bumpOfflineQueueCount();
        // Signal the offline prefetcher that the boot drain is done, so
        // it can warm upcoming games after any leftover writes flushed.
        window.dispatchEvent(new Event(OFFLINE_RESUME_COMPLETE_EVENT));
      });
    }
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [qc]);

  return null;
}
