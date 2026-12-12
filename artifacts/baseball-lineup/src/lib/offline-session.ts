import { createContext, useContext, useEffect, useState } from "react";

/**
 * Opening the app with no connection.
 *
 * The server can't be asked who is signed in, so the app goes by who this
 * device last saw signed in (lib/session-memory.ts, lib/session-state.ts)
 * and the coach carries on in their normal role, from the saved data, with
 * saves waiting until the connection is back.
 *
 * "Offline fallback" is what's left for a device whose saved data is from
 * before the app noted WHOSE it is: the saved team is shown, but view-only,
 * until the app is next opened with a connection.
 */

export function useIsOffline(): boolean {
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return offline;
}

/** True inside the view-only tree for saved data of an unknown owner (set by App). */
export const OfflineFallbackContext = createContext(false);

export function useOfflineFallback(): boolean {
  return useContext(OfflineFallbackContext);
}
