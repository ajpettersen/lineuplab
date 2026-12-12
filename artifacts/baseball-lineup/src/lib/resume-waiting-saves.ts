import type { QueryClient } from "@tanstack/react-query";
import { bumpOfflineQueueCount } from "./offline-queue";
import { drainOfflineWrites } from "./offline-drain";
import { OFFLINE_RESUME_COMPLETE_EVENT } from "./prefetch-offline";
import { sendAllPendingStats } from "./basketball-stats-outbox";
import { mayReplay } from "./session-gate";

let running: Promise<boolean> | null = null;

/**
 * Send everything waiting on this device, in the order that keeps offline
 * edits from being overwritten, then load fresh data:
 *
 *   1. Basketball minutes and plus/minus, so a final score logged offline
 *      doesn't reach the server ahead of them.
 *   2. The query client's paused saves.
 *   3. The Field Display queue. Both BEFORE the refetch below: if the GETs
 *      went first they would return the server's older data and wipe the
 *      edits off the screen before the saves landed.
 *   4. Refetch everything, then let the offline prefetcher warm upcoming games.
 *
 * Nothing goes out unless the server has confirmed the coach who owns the
 * waiting saves is signed in (lib/session-gate.ts); if not, everything stays
 * where it is and this returns false. One run at a time.
 */
export function resumeWaitingSaves(qc: QueryClient): Promise<boolean> {
  if (running) return running;
  running = (async () => {
    try {
      if (!(await mayReplay())) return false;
      await sendAllPendingStats();
      await qc.resumePausedMutations();
      await drainOfflineWrites();
      await qc.invalidateQueries();
      window.dispatchEvent(new Event(OFFLINE_RESUME_COMPLETE_EVENT));
      return true;
    } finally {
      bumpOfflineQueueCount();
      running = null;
    }
  })();
  return running;
}
