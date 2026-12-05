// Change a game's subs from its page, with or without a court display open.
//
// The change is made on the newest shared copy of the game and saved like a
// second court display's change, so open displays follow it within about a
// second. It is never made on top of a lineup that moved since the coach
// looked: then it's "moved" and the coach looks again. Scoring, fouls and
// timeouts made meanwhile are kept, since the change is made on top of them.
// Tested in test/basketball-live-edit.test.ts.

import { rotationKey, settle, trackStints, type LiveState } from "./basketball-live.ts";
import { fetchSharedLive, request, type SharedLive } from "./basketball-reset.ts";

/** Not a court display's id, so a court display in another tab on this device takes the change too. */
const PAGE_DEVICE = `page_${Math.random().toString(36).slice(2, 12)}`;

/**
 * done; moved: the lineup changed since the coach looked (`latest` is the new
 * one); none: there's no started game to change; nothing: couldn't reach the
 * server, nothing changed; raced: another device saved at the same moment, so
 * theirs was kept and nothing changed.
 */
export type EditResult =
  | { result: "done"; live: SharedLive }
  | { result: "moved"; latest: SharedLive }
  | { result: "none" | "nothing" | "raced" };

/** Whether a game is far enough along for its subs to be changed here. */
export function canEditSubs(live: SharedLive | null | undefined): live is SharedLive {
  return !!live && !!live.clockDevice && live.state.phase !== "pregame" && live.state.phase !== "final";
}

export async function editLiveGame({ gameId, seenKey, change, describe, name, now = Date.now }: {
  gameId: number;
  /** rotationKey of the game as the coach saw it. */
  seenKey: string;
  /** The change, as the court display makes it: (stored state, time) → new state. */
  change: (s: LiveState, now: number) => LiveState;
  /** What it did, for the "who did this" line on other devices. */
  describe: string;
  name: string | null;
  now?: () => number;
}): Promise<EditResult> {
  let latest: SharedLive | null;
  try {
    latest = await fetchSharedLive(gameId);
  } catch {
    return { result: "nothing" };
  }
  if (!canEditSubs(latest)) return { result: "none" };
  const t = now();
  if (rotationKey(settle(latest.state, t)) !== seenKey) return { result: "moved", latest };
  const next = trackStints(change(latest.state, t));
  if (next === latest.state) return { result: "done", live: latest };
  try {
    const saved = await request<{ live: SharedLive; replaced: SharedLive | null }>(`/basketball-games/${gameId}/live`, "PUT", {
      baseVersion: latest.version,
      state: next,
      deviceId: PAGE_DEVICE,
      change: describe,
      name,
    });
    if (saved.replaced) {
      // Someone saved between the look and the save: put theirs back.
      await request(`/basketball-games/${gameId}/live`, "PUT", {
        baseVersion: saved.live.version,
        state: saved.replaced.state,
        // As this page, so every device takes it (the one that made it too, if it saw ours).
        deviceId: PAGE_DEVICE,
        change: saved.replaced.lastChange ?? "kept the latest change",
        name: saved.replaced.updatedByName,
      });
      return { result: "raced" };
    }
    return { result: "done", live: saved.live };
  } catch {
    return { result: "nothing" };
  }
}

/**
 * Tap-to-swap at one sub time still to come: two players in that five trade
 * spots; one in it and one on the bench trade places (the bench player plays
 * that shift instead). Two bench players: nothing changes.
 */
export function swapInPlan(shifts: string[][], row: number, a: string, b: string): string[][] {
  const five = shifts[row];
  if (!five || a === b) return shifts;
  const [i, j] = [five.indexOf(a), five.indexOf(b)];
  if (i < 0 && j < 0) return shifts;
  const next = [...five];
  if (i >= 0) next[i] = b;
  if (j >= 0) next[j] = a;
  return shifts.map((x, k) => (k === row ? next : x));
}
