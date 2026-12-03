import { useEffect } from "react";

type Sentinel = { release: () => Promise<void>; addEventListener: (type: "release", cb: () => void) => void };

/**
 * Keep the screen on while this page is open (iPadOS 16.4+, recent
 * Chrome/Edge; does nothing elsewhere). The browser drops the lock whenever
 * the page is hidden or the device locks, so it's asked for again when the
 * page comes back, and on any tap in case an earlier request was refused.
 * Same approach as the baseball field display (pages/field-display.tsx).
 */
export function useWakeLock(): void {
  useEffect(() => {
    const wakeLock = (navigator as unknown as { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } }).wakeLock;
    if (!wakeLock) return;
    let lock: Sentinel | null = null;
    let asking = false;
    let closed = false;
    const acquire = async () => {
      if (closed || lock || asking || document.visibilityState !== "visible") return;
      asking = true;
      try {
        const next = await wakeLock.request("screen");
        if (closed) return void next.release().catch(() => {});
        lock = next;
        next.addEventListener("release", () => {
          if (lock === next) lock = null;
        });
      } catch {
        // Refused (low power, page not visible): try again on the next event.
      } finally {
        asking = false;
      }
    };
    const again = () => void acquire();
    again();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", again);
    window.addEventListener("pointerdown", again);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", again);
      window.removeEventListener("pointerdown", again);
      void lock?.release().catch(() => {});
    };
  }, []);
}
