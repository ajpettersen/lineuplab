import { useEffect, useState } from "react";
import { format } from "date-fns";
import { GameSound } from "@/components/basketball/watch-sound";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface BoxLine { by: (number | null)[]; total: number }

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
  period: { number: number; label: string; overtime: boolean } | null;
  /** Left on the clock when this was sent. */
  clock: { seconds: number; running: boolean } | null;
  timeout: "us" | "them" | null;
  /** Newest first. us/them is the score after the basket. */
  recent: { id: number; team: "us" | "them"; points: number; period: string; clock: number; us: number; them: number; by: string | null }[];
  /** Our points by player, most first; only baskets the coach said who made. */
  scorers: { name: string; points: number }[];
  /** Points by period. No periods (and every `by` empty) when the score was fixed by hand; null in `by`: not played yet. */
  box: {
    periods: string[];
    us: BoxLine;
    them: BoxLine;
    scorers: (BoxLine & { name: string })[];
    uncredited: BoxLine | null;
  } | null;
  /** When the court display last sent a change. */
  updatedAt: string | null;
  serverTime: string;
}

/** What a season link (GET /api/watch/team/:token) adds: the rest of the schedule. No players in it. */
export interface SeasonSnapshot {
  season: true;
  teamName: string;
  teamShortName: string;
  schedule: {
    opponent: string;
    gameDate: string;
    location: string | null;
    status: "upcoming" | "final" | "cancelled";
    score: { us: number; them: number } | null;
    /** The game shown above. */
    current: boolean;
  }[];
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
export function BasketballWatch({ snapshot: s, receivedAt, overlay, after }: { snapshot: BasketballWatchSnapshot; receivedAt: number; overlay: boolean; after?: React.ReactNode }) {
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
        {live && !s.clock?.running && left > 0 && (s.timeout ? (
          <p className="mx-auto mt-1 w-fit max-w-full rounded-lg bg-amber-300 px-4 py-1.5 leading-tight text-black">
            <span className="block text-2xl font-extrabold tracking-wide">TIMEOUT</span>
            <span className="line-clamp-2 text-base font-semibold [overflow-wrap:anywhere]">{name[s.timeout]}</span>
          </p>
        ) : <p className="text-sm text-white/70">Clock stopped</p>)}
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
        <GameSound snapshot={s} receivedAt={receivedAt} />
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
              {[["scoring", "Scoring"], ["points", "Box score"]].map(([value, label]) => (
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
            <TabsContent value="points">{s.box && <BoxScore box={s.box} name={name} />}</TabsContent>
          </Tabs>
        )}
        {after}
      </div>
    </main>
  );
}

/** The season link's schedule: when and who, and how it ended. */
export function SeasonSchedule({ schedule }: { schedule: SeasonSnapshot["schedule"] }) {
  if (schedule.length < 2) return null;
  return (
    <section aria-label="Schedule" className="space-y-1.5 pt-2">
      <h2 className="px-1 text-base font-semibold text-white/80">Schedule</h2>
      <ol className="divide-y divide-white/10 overflow-hidden rounded-xl bg-white/5">
        {schedule.map((g, i) => (
          <li key={i} className={`flex items-center gap-3 px-3 py-2.5 ${g.current ? "bg-white/10" : ""}`} aria-current={g.current ? "true" : undefined}>
            <span className="w-24 shrink-0 text-sm leading-tight text-white/70">
              {format(new Date(g.gameDate), "EEE MMM d")}
              <span className="block tabular-nums">{format(new Date(g.gameDate), "h:mm a")}</span>
            </span>
            <span className={`min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] ${g.current ? "font-semibold" : ""}`}>
              vs. {g.opponent}
              {g.location && <span className="block text-sm font-normal text-white/70">{g.location}</span>}
            </span>
            <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
              {g.current ? "Above" : g.status === "cancelled" ? "Cancelled" : g.score ? `${g.score.us > g.score.them ? "W" : g.score.us < g.score.them ? "L" : "T"} ${g.score.us}–${g.score.them}` : g.status === "final" ? "Final" : ""}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Points by half or quarter. Only players who have scored: the rest would show who's at the game. */
function BoxScore({ box, name }: { box: NonNullable<BasketballWatchSnapshot["box"]>; name: { us: string; them: string } }) {
  // Quarters with overtime still fit a small phone.
  const many = box.periods.length > 3;
  const col = many ? "w-7" : "w-10";
  const end = many ? "w-11 pr-1" : "w-14 pr-2";
  const num = "py-3 text-center tabular-nums";
  const line = (key: string, label: string, x: BoxLine, style = "") => (
    <tr key={key} className={`border-t border-white/10 ${style}`}>
      <th scope="row" className="py-3 pl-3 pr-1 text-left font-[inherit] leading-tight [overflow-wrap:anywhere]">{label}</th>
      {x.by.map((n, i) => <td key={i} className={`${num} ${col} font-normal ${n ? "" : "text-white/60"}`}>{n ?? "–"}</td>)}
      <td className={`${num} ${end} font-bold`}>{x.total}</td>
    </tr>
  );
  const head = (label: string) => (
    <thead className={`${many ? "text-xs" : "text-sm"} text-white/70`}>
      <tr>
        <th scope="col" className="py-2 pl-3 pr-1 text-left font-medium">{label}</th>
        {box.periods.map((p) => <th key={p} scope="col" className={`${col} py-2 text-center font-medium`}>{p}</th>)}
        <th scope="col" className={`${end} py-2 text-center font-medium`}>Total</th>
      </tr>
    </thead>
  );
  const table = `w-full table-fixed ${box.periods.length > 4 ? "text-sm" : "text-base"}`;
  // Beyond two overtimes it scrolls sideways instead of squeezing the names.
  const minWidth = { minWidth: `${box.periods.length * (many ? 1.75 : 2.5) + 7.75}rem` };
  const credited = box.scorers.reduce((sum, p) => sum + p.total, 0);
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl bg-white/5">
        <table className={table} style={minWidth}>
          {head("Team")}
          <tbody>
            {line("us", name.us, box.us, "font-semibold")}
            {line("them", name.them, box.them)}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto rounded-xl bg-white/5">
        <table className={table} style={minWidth}>
          {head(`${name.us} points`)}
          <tbody>
            {box.scorers.map((p, i) => line(String(i), p.name, p, "font-semibold"))}
            {box.uncredited && line("uncredited", "Not credited", box.uncredited, "text-white/80")}
            {/* A saved result can be lower than what was credited; then there's nothing to add up to. */}
            {box.us.total >= credited && line("total", "Total", box.us, "bg-white/10 font-bold")}
          </tbody>
        </table>
      </div>
    </div>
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
