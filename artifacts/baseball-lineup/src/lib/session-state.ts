/**
 * Who is signed in, as far as the app can tell.
 *
 * Asking the server has THREE answers, not two: signed in, signed out, and
 * "couldn't ask" (no connection, the server is down, a wifi sign-in page
 * answered instead). Only the server saying so means signed out. The app
 * used to treat "couldn't ask" as signed out, so a coach who reopened it
 * in a gym with no signal was put in view-only and told their sign-in had
 * expired, seconds after signing in.
 */
import type { RememberedUser, SignedInHint } from "./session-memory.ts";

export type ServerAnswer =
  | { kind: "signed-in"; user: RememberedUser }
  | { kind: "signed-out" }
  | { kind: "unknown" };

export type Session =
  | {
      status: "signed-in";
      /** False while the server hasn't been reached: the coach is who this device last saw signed in. */
      verified: boolean;
      user: RememberedUser;
    }
  | {
      status: "signed-out";
      /** Who said so: the coach pressed Sign out, the server answered, or nobody (couldn't ask, and this device has no one to go by). */
      said: "user" | "server" | "nobody";
      /** A version before this one left saved data here without noting whose: show it view-only while offline. */
      legacyCache: boolean;
    };

type FetchLike = (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">>;

/** Ask the server who is signed in. Never throws. */
export async function askServer(doFetch: FetchLike, url: string): Promise<ServerAnswer> {
  try {
    const response = await doFetch(url, { credentials: "same-origin", cache: "no-store" });
    // A 500, a proxy error or a wifi sign-in page is not the server saying "signed out".
    if (!response.ok) return { kind: "unknown" };
    const body = (await response.json()) as { signedIn?: unknown; userId?: unknown; email?: unknown; displayName?: unknown } | null;
    if (body?.signedIn === true && typeof body.userId === "string" && body.userId) {
      return {
        kind: "signed-in",
        user: {
          userId: body.userId,
          email: typeof body.email === "string" ? body.email : null,
          displayName: typeof body.displayName === "string" ? body.displayName : null,
        },
      };
    }
    if (body?.signedIn === false) return { kind: "signed-out" };
    return { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

/** The session after an answer. `explicit`: the coach just pressed Sign out. */
export function nextSession(prev: Session | null, answer: ServerAnswer, hint: SignedInHint, explicit = false): Session {
  if (answer.kind === "signed-in") return { status: "signed-in", verified: true, user: answer.user };
  if (answer.kind === "signed-out") return { status: "signed-out", said: explicit ? "user" : "server", legacyCache: false };
  // Couldn't ask. Keep what we knew.
  if (prev?.status === "signed-in") return prev.verified ? { ...prev, verified: false } : prev;
  if (prev?.status === "signed-out" && prev.said !== "nobody") return prev;
  // Nothing known yet (a cold load): go by who this device last saw signed in.
  if (hint?.kind === "user") return { status: "signed-in", verified: false, user: hint.user };
  return { status: "signed-out", said: "nobody", legacyCache: hint?.kind === "legacy" };
}
