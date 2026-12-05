import { useEffect, useState } from "react";
import { format } from "date-fns";

/** What GET /api/watch/:token sends for a basketball team. Nothing coach-only is in it. */
export interface BasketballWatchSnapshot {
  sport: "basketball";
  teamShortName: string;
  opponent: string;
  gameDate: string;
  location: string | null;
  phase: "upcoming" | "live" | "break" | "final" | "cancelled";
  /** 1-based; past `periods` it's an overtime. */
  period: number;
  periods: 2 | 4;
  /** In a break with overtime added but not started. */
  overtimeNext: boolean;
  /** Left on the clock when this was sent. */
  clockSec: number;
  running: boolean;
  /** Since the court display last sent anything; null if it never has. */
  updatedSecAgo: number | null;
  score: { us: number; them: number };
  /** Newest first. us/them is the score after the basket. */
  scoring: { id: string; team: "us" | "them"; pts: number; period: number; clockSec: number; player: string | null; us: number; them: number }[];
}

const STALE_SEC = 120;
const LOST_SEC = 20;
const ORDINAL = ["1st", "2nd", "3rd", "4th"];

function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function periodName(period: number, periods: 2 | 4, short = false): string {
  if (period > periods) {
    const n = period - periods;
    return n === 1 ? (short ? "OT" : "Overtime") : short ? `OT${n}` : `Overtime ${n}`;
  }
  return short ? `${ORDINAL[period - 1]}` : `${ORDINAL[period - 1]} ${periods === 4 ? "quarter" : "half"}`;
}

function statusOf(s: BasketballWatchSnapshot): string {
  if (s.phase === "final") return "Final";
  if (s.phase === "cancelled") return "Cancelled";
  if (s.phase === "upcoming") return "Hasn't started";
  if (s.phase === "break") {
    if (s.overtimeNext) return "Overtime next";
    if (s.period * 2 === s.periods) return "Halftime";
    return `End of ${periodName(s.period, s.periods)}`;
  }
  return periodName(s.period, s.periods);
}

/** The basketball page families open: score, clock and who scored. `receivedAt` is when this device got the snapshot. */
export function BasketballWatch({ snapshot: s, receivedAt, overlay }: { snapshot: BasketballWatchSnapshot; receivedAt: number; overlay: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const sinceSec = Math.max(0, (now - receivedAt) / 1000);
  const left = Math.max(0, s.clockSec - (s.running ? sinceSec : 0));
  const live = s.phase === "live";
  const ageSec = s.updatedSecAgo === null ? null : s.updatedSecAgo + sinceSec;

  const board = (
    <section aria-label="Score" className={`rounded-2xl px-3 py-5 text-white sm:px-6 ${overlay ? "bg-black/70" : "bg-[hsl(220,85%,16%)]"}`}>
      <div className="text-center">
        <p className="text-base font-semibold text-white/80">{statusOf(s)}</p>
        {live && (
          <p className="font-numeric text-5xl font-bold leading-tight tabular-nums" aria-label={`${clock(left)} left`}>
            {clock(left)}
          </p>
        )}
        {live && !s.running && <p className="text-sm text-white/70">Clock stopped</p>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Side name={s.teamShortName} score={s.score.us} show={s.phase !== "upcoming" && s.phase !== "cancelled"} />
        <Side name={s.opponent} score={s.score.them} show={s.phase !== "upcoming" && s.phase !== "cancelled"} />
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
        {s.phase === "upcoming" && (
          <p className="text-center text-base text-white/80">
            {format(date, "EEEE, MMMM d 'at' h:mm a")}
            {s.location && <span className="block">{s.location}</span>}
            <span className="mt-2 block text-sm text-white/70">The score shows here when the game starts. You can leave this page open.</span>
          </p>
        )}
        {s.scoring.length > 0 && (
          <section aria-labelledby="scoring">
            <h2 id="scoring" className="px-1 pb-1.5 text-base font-semibold">Scoring</h2>
            <ol className="divide-y divide-white/10 overflow-hidden rounded-xl bg-white/5">
              {s.scoring.map((x) => (
                <li key={x.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="w-16 shrink-0 text-sm leading-tight text-white/70">
                    {periodName(x.period, s.periods, true)}
                    <span className="block tabular-nums">{clock(x.clockSec)}</span>
                  </span>
                  <span className={`w-9 shrink-0 text-lg font-bold tabular-nums ${x.team === "us" ? "text-white" : "text-white/70"}`}>+{x.pts}</span>
                  <span className={`min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] ${x.team === "us" ? "font-semibold" : "text-white/80"}`}>
                    {x.player ?? (x.team === "us" ? s.teamShortName : s.opponent)}
                    {x.player && <span className="block text-sm font-normal text-white/70">{x.team === "us" ? s.teamShortName : s.opponent}</span>}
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

function Side({ name, score, show }: { name: string; score: number; show: boolean }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-between text-center">
      <p className="line-clamp-2 text-lg font-semibold leading-tight [overflow-wrap:anywhere]">{name}</p>
      {show && <p className="font-numeric text-7xl font-bold leading-none tabular-nums">{score}</p>}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-amber-300 px-3 py-2 text-center text-sm font-semibold text-black">{children}</p>;
}
