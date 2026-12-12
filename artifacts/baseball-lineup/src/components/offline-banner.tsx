import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff } from "lucide-react";
import { useNetworkStatus } from "@/hooks/use-network-status";
import { useOfflineFallback } from "@/lib/offline-session";
import { useAuth } from "@/lib/auth";
import { usePermission } from "@/hooks/use-permission";
import { offlineBannerNote } from "@/lib/session-role";

/**
 * Thin banner under the header shown while offline, or while the server
 * can't be reached: tells the coach they're looking at saved data, how old
 * it is, and that their changes will save when the connection is back. Pages render
 * from the persisted React Query cache when offline, so "how old" is
 * the newest successful `dataUpdatedAt` across cached queries — the
 * moment we last heard from the server about anything.
 *
 * Lives in <Layout> so every in-shell page gets it for free. Field
 * Display (outside the shell) has its own offline affordances and
 * intentionally doesn't show this.
 */
export function OfflineBanner() {
  const { online } = useNetworkStatus();
  const legacyFallback = useOfflineFallback();
  const { isSignedIn, isVerified } = useAuth();
  const { tier } = usePermission();
  const qc = useQueryClient();
  const [age, setAge] = useState<string | null>(null);
  const banner = offlineBannerNote({ offline: !online, signedIn: isSignedIn, verified: isVerified, legacyFallback, tier });
  const showing = banner !== null;

  useEffect(() => {
    if (!showing) {
      setAge(null);
      return;
    }
    const compute = () => {
      let newest = 0;
      for (const q of qc.getQueryCache().getAll()) {
        const t = q.state.dataUpdatedAt;
        if (t > newest) newest = t;
      }
      if (!newest) {
        setAge("showing saved data");
        return;
      }
      const mins = Math.max(0, Math.round((Date.now() - newest) / 60000));
      setAge(
        mins < 1
          ? "showing data from moments ago"
          : mins < 60
            ? `showing data from ${mins} min ago`
            : `showing data from ${Math.round(mins / 60)}h ago`,
      );
    };
    compute();
    // Refresh the "N min ago" once a minute.
    const id = window.setInterval(compute, 60_000);
    return () => window.clearInterval(id);
  }, [showing, qc]);

  if (!banner || !age) return null;

  return (
    <div
      data-testid="banner-offline"
      className="bg-amber-400/15 text-amber-900 dark:text-amber-100 border-b border-amber-300/40 text-xs font-medium px-4 py-1.5 flex items-center justify-center gap-1.5"
    >
      <CloudOff className="h-3.5 w-3.5 shrink-0" />
      <span>
        {banner.lead === "offline" ? "You're offline" : "Can't reach Lineup Lab"} — {age}.{banner.note ? ` ${banner.note}` : ""}
      </span>
    </div>
  );
}
