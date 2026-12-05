import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** What GET /api/watch/:token sends for a basketball team (api-server lib/basketballWatch.ts). Nothing coach-only is in it. */
export interface BasketballWatchSnapshot {
  sport: "basketball";
  teamName: string;
  teamShortName: string;
  opponent: string;
  gameDate: string;
  location: string | null;
  status: "upcoming" | "live" | "break" | "final" | "cancelled";
  statusLabel: string;
  score: { us: number; them: number } | null;
  /** Left on the clock when this was sent. */
  clock: { seconds: number; running: boolean } | null;
  timeout: "us" | "them" | null;
  /** Newest first. us/them is the score after the basket. */
  recent: { id: number; team: "us" | "them"; points: number; period: string; clock: number; us: number; them: number; by: string | null }[];
  /** Our points by player, most first; only baskets the coach said who made. */
  scorers: { name: string; points: number }[];
  /** When the court display last sent a change. */
  updatedAt: string | null;
  serverTime: string;
}

const STALE_SEC = 120;
const LOST_SEC = 20;

const TAB_KEY = "lineuplab:watch-tab";
/** The tab this person picked, kept through a reload. */
function savedTab(): string {
  try {
    return sessionStorage.getItem(TAB_KEY) === "points" ? "points" : "scoring";
  } catch {
    return "scoring";
  }
}

function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The basketball page families open: score, clock and who scored. `receivedAt` is when this device got the snapshot. */
export function BasketballWatch({ snapshot: s, receivedAt, overlay }: { snapshot: BasketballWatchSnapshot; receivedAt: number; overlay: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const [tab, setTab] = useState(savedTab);
  const pickTab = (t: string) => {
    setTab(t);
    try { sessionStorage.setItem(TAB_KEY, t); } catch { /* private mode: it just starts on Scoring next time */ }
  };
  const sinceSec = Math.max(0, (now - receivedAt) / 1000);
  const left = Math.max(0, (s.clock?.seconds ?? 0) - (s.clock?.running ? sinceSec : 0));
  const live = s.status === "live" && !!s.clock;
  const ageSec = s.updatedAt ? (Date.parse(s.serverTime) - Date.parse(s.updatedAt)) / 1000 + sinceSec : null;
  const name = { us: s.teamShortName || s.teamName, them: s.opponent };

  const board = (
    <section aria-label="Score" className={`rounded-2xl px-3 py-5 text-white sm:px-6 ${overlay ? "bg-black/70" : "bg-[hsl(220,85%,16%)]"}`}>
      <div className="text-center">
        <p className="text-base font-semibold text-white/80">{s.status === "upcoming" ? "Hasn't started" : s.statusLabel}</p>
        {live && (
          <p className="font-numeric text-5xl font-bold leading-tight tabular-nums" aria-label={`${clock(left)} left`}>
            {clock(left)}
          </p>
        )}
        {live && !s.clock?.running && left > 0 && <p className="text-sm text-white/70">{s.timeout ? `Timeout, ${name[s.timeout]}` : "Clock stopped"}</p>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Side name={name.us} score={s.score?.us} />
        <Side name={name.them} score={s.score?.them} />
      </div>
    </section>
  );
  if (overlay) return <div className="p-3">{board}</div>;

  const date = new Date(s.gameDate);
  return (
    <main
      className="min-h-[100dvh] bg-[hsl(220,30%,10%)] p-3 text-white"
      style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))", paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto w-full max-w-xl space-y-3">
        {board}
        <div role="status">
          {sinceSec > LOST_SEC ? (
            <Notice>Can't reach the game right now. Trying again…</Notice>
          ) : live && ageSec !== null && ageSec >= STALE_SEC ? (
            <Notice>Last updated {Math.floor(ageSec / 60)} min ago</Notice>
          ) : null}
        </div>
        {s.status === "upcoming" && (
          <p className="text-center text-base text-white/80">
            {format(date, "EEEE, MMMM d 'at' h:mm a")}
            {s.location && <span className="block">{s.location}</span>}
            <span className="mt-2 block text-sm text-white/70">The score shows here when the game starts. You can leave this page open.</span>
          </p>
        )}
        {(s.recent.length > 0 || s.scorers.length > 0) && (
          <Tabs value={tab} onValueChange={pickTab}>
            <TabsList className="grid h-auto w-full grid-cols-2 rounded-xl bg-white/10 p-1 text-white/80">
              {[["scoring", "Scoring"], ["points", "Points"]].map(([value, label]) => (
                <TabsTrigger key={value} value={value} className="min-h-12 rounded-lg text-base font-semibold data-[state=active]:bg-white data-[state=active]:text-[hsl(220,85%,16%)]">{label}</TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="scoring">
              <ol className="divide-y divide-white/10 overflow-hidden rounded-xl bg-white/5">
                {s.recent.map((x) => (
                  <li key={x.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="w-16 shrink-0 text-sm leading-tight text-white/70">
                      {x.period}
                      <span className="block tabular-nums">{clock(x.clock)}</span>
                    </span>
                    <span className={`w-9 shrink-0 text-lg font-bold tabular-nums ${x.team === "us" ? "text-white" : "text-white/70"}`}>+{x.points}</span>
                    <span className={`min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] ${x.team === "us" ? "font-semibold" : "text-white/80"}`}>
                      {x.by ?? name[x.team]}
                      {x.by && <span className="block text-sm font-normal text-white/70">{name[x.team]}</span>}
                    </span>
                    <span className="shrink-0 text-base font-semibold tabular-nums">{x.us}–{x.them}</span>
                  </li>
                ))}
              </ol>
            </TabsContent>
            <TabsContent value="points"><Points snapshot={s} team={name.us} /></TabsContent>
          </Tabs>
        )}
      </div>
    </main>
  );
}

/** Our points by player. Only players who have scored: the rest would show who's at the game. */
function Points({ snapshot: s, team }: { snapshot: BasketballWatchSnapshot; team: string }) {
  const total = s.score?.us ?? 0;
  const credited = s.scorers.reduce((sum, x) => sum + x.points, 0);
  const row = "flex min-h-12 items-center justify-between gap-3 px-4 py-2";
  return (
    <ul aria-label={`${team} points`} className="divide-y divide-white/10 overflow-hidden rounded-xl bg-white/5 text-lg">
      {s.scorers.map((x, i) => (
        <li key={i} className={`${row} font-semibold`}><span className="min-w-0 [overflow-wrap:anywhere]">{x.name}</span><span className="tabular-nums">{x.points}</span></li>
      ))}
      {total > credited && <li className={`${row} text-white/80`}><span>Not credited</span><span className="tabular-nums">{total - credited}</span></li>}
      {/* A saved result can be lower than what was credited; then there's nothing to add up to. */}
      {total >= credited && <li className={`${row} bg-white/10 font-bold`}><span className="min-w-0 [overflow-wrap:anywhere]">{team} total</span><span className="tabular-nums">{total}</span></li>}
    </ul>
  );
}

function Side({ name, score }: { name: string; score: number | undefined }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-between text-center">
      <p className="line-clamp-2 text-lg font-semibold leading-tight [overflow-wrap:anywhere]">{name}</p>
      {score !== undefined && <p className="font-numeric text-7xl font-bold leading-none tabular-nums">{score}</p>}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-amber-300 px-3 py-2 text-center text-sm font-semibold text-black">{children}</p>;
}
