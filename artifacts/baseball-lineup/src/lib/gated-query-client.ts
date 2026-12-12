import { QueryClient } from "@tanstack/react-query";
import { mayReplay } from "./session-gate.ts";

/**
 * How saves that waited offline go out.
 *
 * 1. Only when the server has confirmed the coach they belong to is signed
 *    in, on the team they were made on (lib/session-gate.ts). React Query
 *    resumes paused saves by itself whenever the browser regains its
 *    connection or focus, so the check has to live in the client, not only
 *    in our own handlers. While the answer is no, the saves stay paused,
 *    on the device, untouched.
 *
 * 2. One at a time, in the order they were made. React Query's own resume
 *    fires them all at once, so on a slow connection "rename player" could
 *    land before the "add player" it depends on, or two edits to one row
 *    could arrive in the wrong order. A save that fails doesn't stop the
 *    ones after it.
 */
export class GatedQueryClient extends QueryClient {
  #resuming: Promise<void> | null = null;

  override resumePausedMutations(): Promise<unknown> {
    // Callers pile up (the browser's online and focus events, our own handlers): they share one pass.
    this.#resuming ??= this.#resumeInOrder().finally(() => {
      this.#resuming = null;
    });
    return this.#resuming;
  }

  async #resumeInOrder(): Promise<void> {
    if (!(await mayReplay())) return;
    const waiting = this.getMutationCache()
      .getAll()
      .filter((m) => m.state.isPaused)
      .sort((a, b) => a.state.submittedAt - b.state.submittedAt || a.mutationId - b.mutationId);
    for (const mutation of waiting) {
      // Asked again before each one: if the sign-in or the team changes partway, the rest stay put.
      if (!mutation.state.isPaused || !(await mayReplay())) continue;
      await mutation.continue().catch(() => {});
    }
  }
}
