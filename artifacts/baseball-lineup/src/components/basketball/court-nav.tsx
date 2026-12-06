import { BookOpen, ListOrdered, MoreHorizontal, Users } from "lucide-react";

export type CourtPage = "court" | "players" | "subs" | "plays" | "more";

const CourtIcon = () => (
  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 20v-6h6v6M9 14a3 3 0 0 1 6 0M9 4a3 3 0 0 0 6 0" />
  </svg>
);

const PAGES: { page: CourtPage; label: string; icon: React.ReactNode }[] = [
  { page: "court", label: "Court", icon: <CourtIcon /> },
  { page: "players", label: "Players & fouls", icon: <Users className="h-6 w-6" /> },
  { page: "subs", label: "Subs", icon: <ListOrdered className="h-6 w-6" /> },
  { page: "plays", label: "Plays", icon: <BookOpen className="h-6 w-6" /> },
  { page: "more", label: "More", icon: <MoreHorizontal className="h-6 w-6" /> },
];

/** The court display's bottom bar: always there, on every page. */
export function CourtNav({ page, onPage }: { page: CourtPage; onPage: (page: CourtPage) => void }) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 grid shrink-0 grid-cols-5 border-t bg-background pad:static"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label="Court display"
    >
      {PAGES.map((p) => {
        const on = p.page === page;
        return (
          <button
            key={p.page}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => onPage(p.page)}
            className={`flex h-14 flex-col items-center justify-center gap-0.5 border-t-4 px-0.5 text-center text-xs font-bold leading-tight pad:h-16 pad:text-sm low:h-14 ${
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
