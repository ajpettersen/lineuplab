import { QueryClient } from "@tanstack/react-query";
import { mayReplay } from "./session-gate.ts";

/**
 * Saves that waited offline go out only when the server has confirmed the
 * coach they belong to is signed in (lib/session-gate.ts). React Query
 * resumes paused saves by itself whenever the browser regains its
 * connection or focus, so the check has to live in the client, not only in
 * our own handlers. While the answer is no, the saves stay paused, on the
 * device, untouched.
 */
export class GatedQueryClient extends QueryClient {
  override async resumePausedMutations(): Promise<unknown> {
    if (!(await mayReplay())) return undefined;
    return super.resumePausedMutations();
  }
}
