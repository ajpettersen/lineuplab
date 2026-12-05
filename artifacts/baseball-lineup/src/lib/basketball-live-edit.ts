// Change a game's subs from its page, with or without a court display open.
//
// The change is made on the newest shared copy of the game and saved like a
// second court display's change, so open displays follow it within about a
// second. It is never made on top of a lineup that moved since the coach
// looked: then it's "moved" and the coach looks again. Scoring, fouls and
// timeouts made meanwhile are kept, since the change is made on top of them.
// Tested in test/basketball-live-edit.test.ts.

import { applyRebalance, planRebalance, projectMinutes, rotationKey, settle, trackStints, withLineupFrom, type LiveState } from "./basketball-live.ts";
import type { RebalanceRules } from "./basketball-rebalance.ts";
import { PACE_SLACK_SEC } from "./basketball-targets.ts";
import { fetchSharedLive, request, type SharedLive } from "./basketball-reset.ts";

/** Who changed it, on other devices, when the coach has no display name. */
export const PAGE_NAME = "The game page";

/** How many page changes a game remembers (only the last few seconds' matter). */
const PAGE_EDITS_KEPT = 20;

/** Is this change from the game page still on the game? (A court display that never heard of it saves a copy without it.) */
export const hasPageEdit = (s: LiveState, edit: string) => !!s.pageEdits?.includes(edit);

/** Not a court display's id, so a court display in another tab on this device takes the change too. */
const PAGE_DEVICE = `page_${Math.random().toString(36).slice(2, 12)}`;

/**
 * done; moved: the lineup changed since the coach looked (`latest` is the new
 * one); none: there's no started game to change; nothing: couldn't reach the
 * server, nothing changed; raced: another device saved at the same moment, so
 * theirs was kept and nothing changed.
 */
export type EditResult =
  | { result: "done"; live: SharedLive; /** The game the change was made on. */ before: LiveState; /** The change's id in `pageEdits` (null: it changed nothing). */ edit: string | null }
  | { result: "moved"; latest: SharedLive }
  | { result: "none" | "nothing" | "raced" };

/**
 * Whether a game is far enough along for its subs to be changed here: under
 * way, or ended (then only who played when can be fixed, until a final score
 * is saved; the page decides that part).
 */
export function canEditSubs(live: SharedLive | null | undefined): live is SharedLive {
  return !!live && !!live.clockDevice && live.state.phase !== "pregame";
}

/** What a fix after the game depends on: that it's still ended, and who played when. */
export const fixKey = (s: LiveState) => JSON.stringify([s.phase, s.lineupLog ?? [], s.players.map((p) => p.id)]);

export async function editLiveGame({ gameId, seenKey, keyOf = rotationKey, change, describe, name, now = Date.now }: {
  gameId: number;
  /** keyOf the game as the coach saw it. */
  seenKey: string;
  /** What the change depends on (default: rotationKey; fixKey for fixes after the game). */
  keyOf?: (s: LiveState) => string;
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
  if (keyOf(settle(latest.state, t)) !== seenKey) return { result: "moved", latest };
  const changed = trackStints(change(latest.state, t));
  if (changed === latest.state) return { result: "done", live: latest, before: latest.state, edit: null };
  const edit = `e_${Math.random().toString(36).slice(2, 12)}`;
  const next: LiveState = { ...changed, pageEdits: [...(changed.pageEdits ?? []), edit].slice(-PAGE_EDITS_KEPT) };
  try {
    const saved = await request<{ live: SharedLive; replaced: SharedLive | null }>(`/basketball-games/${gameId}/live`, "PUT", {
      baseVersion: latest.version,
      state: next,
      deviceId: PAGE_DEVICE,
      change: describe,
      name: name ?? PAGE_NAME,
    });
    if (saved.replaced) {
      // Someone saved between the look and the save: put theirs back, unless the game has moved on again since
      // (then that newer save already replaced ours). The server keeps the last save, so this looks first.
      const now = await fetchSharedLive(gameId);
      if (now && now.version === saved.live.version) {
        await request(`/basketball-games/${gameId}/live`, "PUT", {
          baseVersion: saved.live.version,
          state: saved.replaced.state,
          // As this page, so every device takes it (the one that made it too, if it saw ours).
          deviceId: PAGE_DEVICE,
          change: saved.replaced.lastChange ?? "kept the latest change",
          name: saved.replaced.updatedByName,
        });
      }
      return { result: "raced" };
    }
    return { result: "done", live: saved.live, before: latest.state, edit };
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

/**
 * After a sub change: did it leave the rest of the game uneven enough to
 * suggest Rebalance? Yes when, as planned now, the player furthest from their
 * target ends more than the pace slack (a minute) further off than before the
 * change, and Rebalance would bring them closer by more than that too. Small
 * swaps that keep minutes about the same don't count, and neither does a
 * rotation that was already uneven before.
 */
export function suggestRebalance(before: LiveState, after: LiveState, now: number, targets: Map<string, { targetSec: number }>, rules: RebalanceRules): boolean {
  const x = settle(after, now);
  if (x.phase === "final" || x.phase === "pregame") return false;
  const ids = x.players.filter((p) => !x.outIds.includes(p.id)).map((p) => p.id);
  const worst = (sec: Record<string, number>) => Math.max(0, ...ids.map((id) => Math.abs((sec[id] ?? 0) - (targets.get(id)?.targetSec ?? 0))));
  const asPlanned = worst(projectMinutes(x).sec);
  if (asPlanned <= worst(projectMinutes(settle(before, now)).sec) + PACE_SLACK_SEC) return false;
  const plan = planRebalance(x, targets, rules);
  if (plan.shifts.length === 0) return false;
  return worst(projectMinutes(applyRebalance(x, now, plan)).sec) + PACE_SLACK_SEC < asPlanned;
}

/** Device ids the game page saves under. */
export const isPageDevice = (by: string | null | undefined) => !!by?.startsWith("page_");

/**
 * Undo on the court display's "Your change replaced …": a sub change from the
 * game page goes back on top of the game as it is here (keeping the baskets
 * and fouls since); anything else puts back the other device's whole game, as
 * before.
 */
export function putBackReplaced(current: LiveState | null, replaced: LiveState, by: string | null, now: number): LiveState {
  if (!current || !isPageDevice(by)) return replaced;
  const pageEdits = [...new Set([...(current.pageEdits ?? []), ...(replaced.pageEdits ?? [])])].slice(-PAGE_EDITS_KEPT);
  return { ...trackStints(withLineupFrom(current, replaced, now)), pageEdits };
}
