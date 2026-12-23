import { useEffect } from "react";
import { useStandaloneShortfall } from "@/lib/standalone-viewport";
import { BarChart3, BookOpen, ListOrdered, MoreHorizontal, Users } from "lucide-react";

export type CourtPage = "court" | "players" | "subs" | "plays" | "stats" | "more";

const CourtIcon = () => (
  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 20v-6h6v6M9 14a3 3 0 0 1 6 0M9 4a3 3 0 0 0 6 0" />
  </svg>
);

const PAGES: { page: CourtPage; label: string; icon: React.ReactNode }[] = [
  { page: "court", label: "Court", icon: <CourtIcon /> },
  { page: "players", label: "Players", icon: <Users className="h-6 w-6" /> },
  { page: "subs", label: "Subs", icon: <ListOrdered className="h-6 w-6" /> },
  { page: "plays", label: "Plays", icon: <BookOpen className="h-6 w-6" /> },
  { page: "stats", label: "Stats", icon: <BarChart3 className="h-6 w-6" /> },
  { page: "more", label: "More", icon: <MoreHorizontal className="h-6 w-6" /> },
];

/**
 * The court display's bottom bar: always there, on every page, below
 * everything else (not over it: nothing on the court display scrolls).
 * Stats is for coaches only.
 */
export function CourtNav({ page, onPage, stats = true }: { page: CourtPage; onPage: (page: CourtPage) => void; stats?: boolean }) {
  const pages = PAGES.filter((p) => stats || p.page !== "stats");
  // With the solid status bar (index.html) the page reaches the bottom edge and the tabs keep the
  // home-indicator padding inside the bar. Guard: an iOS home-screen app whose page still stops short of the
  // screen (an icon added with the old see-through bar; lib/standalone-viewport) already ends above the
  // home indicator, so padding for it there would only lift the tabs further off the edge.
  const short = useStandaloneShortfall() > 0;
  // Bars that sit just above the tabs (lib/court-lists, the sub and scorer bars) follow the same padding.
  useEffect(() => {
    document.documentElement.style.setProperty("--court-nav-pad", short ? "0px" : "env(safe-area-inset-bottom)");
    return () => {
      document.documentElement.style.removeProperty("--court-nav-pad");
    };
  }, [short]);
  return (
    <nav
      className="relative z-40 order-2 grid shrink-0 border-t bg-background"
      data-short-page={short ? "" : undefined}
      style={{ paddingBottom: "var(--court-nav-pad, env(safe-area-inset-bottom))", gridTemplateColumns: `repeat(${pages.length}, minmax(0, 1fr))` }}
      aria-label="Court display"
    >
      {pages.map((p) => {
        const on = p.page === page;
        return (
          <button
            key={p.page}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => onPage(p.page)}
            className={`flex h-14 flex-col items-center justify-center gap-0.5 border-t-4 px-0.5 text-center text-xs font-bold leading-tight pad:h-16 pad:text-sm low:h-14 [@media(orientation:landscape)_and_(max-height:579.98px)]:h-11 [@media(orientation:landscape)_and_(max-height:579.98px)]:flex-row [@media(orientation:landscape)_and_(max-height:579.98px)]:gap-1.5 [@media(orientation:landscape)_and_(max-height:579.98px)]:text-sm ${
              on ? "border-primary bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            {p.icon}
            {p.label}
          </button>
        );
      })}
    </nav>
  );
}
