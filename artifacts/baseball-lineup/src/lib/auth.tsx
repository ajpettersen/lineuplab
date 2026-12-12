import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { deviceOwner, readSignedInHint } from "./session-memory";
import { askServer, nextSession, type Session } from "./session-state";
import { replayAllowed, sessionSettledFor, setReplayGate } from "./session-gate";

// Lineup Lab's own sign-in. The server keeps the session in an HttpOnly
// cookie, so the browser never sees a token; this only asks the server who
// is signed in and calls the sign-in endpoints.

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface AuthState {
  isLoaded: boolean;
  /** True for a coach the server confirmed, and for one this device is going by while the server can't be reached. */
  isSignedIn: boolean;
  /** False while the server can't be reached: nobody has confirmed the sign-in since the app opened or the connection dropped. */
  isVerified: boolean;
  /** Why nobody is signed in: the coach signed out, the server said so, or it couldn't be asked. Null while signed in or loading. */
  signedOutBy: "user" | "server" | "nobody" | null;
  /** Couldn't ask the server, and this device has saved data from before the app noted whose it is: show it view-only. */
  legacyOfflineCache: boolean;
  userId: string | null;
  email: string | null;
  displayName: string | null;
  refresh: (opts?: { explicitSignOut?: boolean }) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** POSTs JSON to an /api/auth endpoint and returns the JSON, or throws the server's message. */
export async function postAuth<T = unknown>(path: string, body: unknown = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/api/auth/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Couldn't reach Lineup Lab. Check your connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.");
  }
  return data as T;
}

/** While the server can't be reached, ask again this often (the browser's "online" event doesn't fire on weak signal). */
const RECHECK_MS = 20_000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const asking = useRef<Promise<Session> | null>(null);

  const latestAsk = useRef(0);

  // Background checks share one request. A caller that just changed the sign-in (signed in, signed out)
  // asks afresh, and an older request still out can no longer overwrite the newer answer.
  const ask = useCallback((fresh = false, explicitSignOut = false): Promise<Session> => {
    if (asking.current && !fresh) return asking.current;
    const mine = ++latestAsk.current;
    const run: Promise<Session> = askServer((url, init) => fetch(url, init), `${BASE}/api/auth/session`).then((answer) => {
      if (mine !== latestAsk.current && asking.current) return asking.current;
      const next = nextSession(sessionRef.current, answer, readSignedInHint(), explicitSignOut);
      sessionRef.current = next;
      setSession(next);
      return next;
    });
    asking.current = run;
    void run.finally(() => {
      if (asking.current === run) asking.current = null;
    });
    return run;
  }, []);

  const refresh = useCallback(async (opts?: { explicitSignOut?: boolean }) => {
    await ask(true, !!opts?.explicitSignOut);
  }, [ask]);

  useEffect(() => {
    void ask();
    const onOnline = () => void ask();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [ask]);

  // Not confirmed yet: keep asking quietly until the server answers.
  const unconfirmed = session !== null && (session.status === "signed-in" ? !session.verified : session.said === "nobody");
  useEffect(() => {
    if (!unconfirmed) return;
    const again = () => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) void ask();
    };
    const timer = window.setInterval(again, RECHECK_MS);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [unconfirmed, ask]);

  // Waiting saves go out only for a confirmed coach who owns them (lib/session-gate.ts).
  useEffect(() => {
    setReplayGate(async () => {
      let now = sessionRef.current;
      if (!now || (now.status === "signed-in" && !now.verified)) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
        now = await ask();
      }
      if (now.status !== "signed-in" || !now.verified) return false;
      // A change of user is dealt with first (App.tsx drops the last coach's data before anything goes out).
      if (!(await sessionSettledFor(now.user.userId))) return false;
      return replayAllowed(sessionRef.current, deviceOwner());
    });
    return () => setReplayGate(null);
  }, [ask]);

  const value = useMemo<AuthState>(() => {
    const user = session?.status === "signed-in" ? session.user : null;
    return {
      isLoaded: session !== null,
      isSignedIn: !!user,
      isVerified: session?.status === "signed-in" && session.verified,
      signedOutBy: session?.status === "signed-out" ? session.said : null,
      legacyOfflineCache: session?.status === "signed-out" && session.legacyCache,
      userId: user?.userId ?? null,
      email: user?.email ?? null,
      displayName: user?.displayName ?? null,
      refresh,
    };
  }, [refresh, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

/** Renders its children only once the session is known and matches `when`. */
export function Show({ when, children }: { when: "signed-in" | "signed-out"; children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return null;
  return (when === "signed-in") === isSignedIn ? <>{children}</> : null;
}

/** Ends the session on the server, then refreshes so the app sees it. */
export async function signOut(refresh: (opts?: { explicitSignOut?: boolean }) => Promise<void>): Promise<void> {
  await postAuth("sign-out").catch(() => {});
  // With no connection the server never heard this, and the next answer says so: the coach stays signed in.
  await refresh({ explicitSignOut: true });
}
