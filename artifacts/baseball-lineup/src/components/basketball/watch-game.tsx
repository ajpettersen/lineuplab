import { useEffect, useState } from "react";
import { format } from "date-fns";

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
        {s.scorers.length > 0 && (
          <section aria-labelledby="points">
            <h2 id="points" className="px-1 pb-1.5 text-base font-semibold">{name.us} points</h2>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-xl bg-white/5 px-3 py-2.5">
              {s.scorers.map((x, i) => (
                <li key={i} className="flex min-w-0 items-baseline justify-between gap-2"><span className="min-w-0 [overflow-wrap:anywhere]">{x.name}</span><span className="font-bold tabular-nums">{x.points}</span></li>
              ))}
            </ul>
          </section>
        )}
        {s.recent.length > 0 && (
          <section aria-labelledby="scoring">
            <h2 id="scoring" className="px-1 pb-1.5 text-base font-semibold">Scoring</h2>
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
          </section>
        )}
      </div>
    </main>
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
