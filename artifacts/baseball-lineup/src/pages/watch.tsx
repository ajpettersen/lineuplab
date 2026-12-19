import { useEffect, useRef, useState } from "react";
import { useRoute, useSearch } from "wouter";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BasketballWatch, SeasonSchedule, type BasketballWatchSnapshot, type SeasonSnapshot } from "@/components/basketball/watch-game";

/**
 * The page families open. Public, no sign-in, optionally behind a code.
 *
 * Two shapes, same data:
 *   - normal: the stream embedded with the scoreboard under it;
 *   - ?overlay=1: just the scoreboard on a transparent background, for
 *     OBS to layer over the camera so the score is burned into the video.
 *
 * Two kinds of link: a game's own (/watch/:token), and a basketball team's
 * season link (/watch/team/:token), which shows whichever game is live, else
 * the next one, else the last one, with the schedule under it.
 *
 * The scoreboard is held back by the game's `streamDelaySeconds`, because
 * YouTube runs 10-30s behind and an instant score spoils every play
 * before the video gets there.
 */
const POLL_MS = 3000;
/** Basketball only: give up on one update and ask again. */
const GIVE_UP_MS = 8000;

type Snapshot = {
  teamShortName: string;
  opponent: string;
  innings: number;
  scored: boolean;
  state: {
    inning: number;
    half: "top" | "bottom";
    outs: number;
    balls: number;
    strikes: number;
    bases: [boolean, boolean, boolean];
    us: number;
    them: number;
    complete: boolean;
  };
  pitcher: string | null;
  pitchCount: number | null;
  atBat: string | null;
  playByPlay: Array<{ seq: number; inning: number; half: "top" | "bottom"; ours: boolean; text: string }>;
  streamUrl: string | null;
  streamDelaySeconds: number;
};

/** YouTube and Facebook watch URLs → their embed form. */
function embedUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return `https://www.youtube.com/embed/${url.pathname.slice(1)}`;
    if (host.endsWith("youtube.com")) {
      const v = url.searchParams.get("v");
      if (v) return `https://www.youtube.com/embed/${v}`;
      if (url.pathname.startsWith("/live/")) return `https://www.youtube.com/embed/${url.pathname.split("/")[2]}`;
      if (url.pathname.startsWith("/embed/")) return url.toString();
      return null;
    }
    if (host.endsWith("facebook.com") || host === "fb.watch") {
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(raw)}&autoplay=1`;
    }
    return null;
  } catch {
    return null;
  }
}

export default function Watch() {
  const [, params] = useRoute("/watch/:token");
  const [, seasonParams] = useRoute("/watch/team/:token");
  const season = !!seasonParams;
  const token = seasonParams?.token ?? params?.token ?? "";
  const overlay = new URLSearchParams(useSearch()).get("overlay") === "1";
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [basketball, setBasketball] = useState<{ snapshot: BasketballWatchSnapshot & Partial<SeasonSnapshot>; receivedAt: number } | null>(null);
  /** A season link for a team with no games on the schedule yet. */
  const [noGames, setNoGames] = useState<SeasonSnapshot | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [missing, setMissing] = useState(false);
  // Snapshots wait here until they're as old as the stream's lag.
  const delayed = useRef<Array<{ at: number; snapshot: Snapshot }>>([]);

  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let hoops = false;
    const tick = async () => {
      // A request that hangs in a dead spot would hold up every one after it.
      const request = new AbortController();
      const giveUp = hoops ? setTimeout(() => request.abort(), GIVE_UP_MS) : undefined;
      try {
        const r = await fetch(season ? `/api/watch/team/${token}` : `/api/watch/${token}`, { signal: request.signal });
        if (r.status === 401) setNeedsCode(true);
        else if (r.status === 404) setMissing(true);
        else if (r.ok) {
          setNeedsCode(false);
          const raw = (await r.json()) as Snapshot | (BasketballWatchSnapshot & Partial<SeasonSnapshot>) | (SeasonSnapshot & { sport: "basketball"; noGames: true });
          if ("sport" in raw && raw.sport === "basketball") {
            hoops = true;
            if ("noGames" in raw && raw.noGames) {
              setNoGames(raw);
              setBasketball(null);
            } else {
              setNoGames(null);
              setBasketball({ snapshot: raw as BasketballWatchSnapshot & Partial<SeasonSnapshot>, receivedAt: Date.now() });
            }
            if (!stopped) timer = setTimeout(tick, POLL_MS);
            return;
          }
          const body = raw as Snapshot;
          // OBS burns the score in at capture time, so no delay there.
          const lag = overlay ? 0 : (body.streamUrl ? body.streamDelaySeconds : 0) * 1000;
          delayed.current.push({ at: Date.now() + lag, snapshot: body });
          const now = Date.now();
          const ready = delayed.current.filter((d) => d.at <= now);
          if (ready.length > 0) {
            setSnapshot(ready[ready.length - 1]!.snapshot);
            delayed.current = delayed.current.filter((d) => d.at > now);
          }
        }
      } catch {
        // Keep showing the last scoreboard; try again on the next tick.
      } finally {
        clearTimeout(giveUp);
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [token, overlay, season]);

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      const r = await fetch(`/api/watch/${token}/open`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (!r.ok) {
        setError("That code doesn't match.");
        return;
      }
      setNeedsCode(false);
    } catch {
      setError("Couldn't check that right now.");
    } finally {
      setChecking(false);
    }
  };

  if (missing) {
    return <Centered>This link isn't active. Ask your coach for a new one.</Centered>;
  }

  if (needsCode) {
    return (
      <Centered>
        <form onSubmit={submitCode} className="w-full max-w-xs space-y-3">
          <h1 className="text-center text-lg font-semibold">Enter the team code</h1>
          <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code from your coach" autoFocus data-testid="input-watch-code" />
          {error && <p className="text-center text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={checking || !code.trim()} data-testid="button-watch-open">
            {checking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Watch the game
          </Button>
        </form>
      </Centered>
    );
  }

  if (noGames) {
    return (
      <Centered>
        <div className="max-w-xs space-y-2 text-center">
          <h1 className="text-lg font-semibold">{noGames.teamName}</h1>
          <p className="text-muted-foreground">No games on the schedule yet. Keep this link: games show up here as the coach adds them.</p>
        </div>
      </Centered>
    );
  }

  if (basketball) {
    const s = basketball.snapshot;
    return (
      <BasketballWatch
        // A season link can move on to the next game: start that one fresh (its spoken updates too).
        key={`${s.gameDate}|${s.opponent}`}
        {...basketball}
        overlay={overlay}
        after={s.schedule ? <SeasonSchedule schedule={s.schedule} /> : null}
      />
    );
  }

  if (!snapshot) return <Centered><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></Centered>;

  const board = <Scoreboard snapshot={snapshot} overlay={overlay} />;
  if (overlay) {
    // Transparent so OBS can key it over the camera.
    return <div className="p-3">{board}</div>;
  }

  const embed = snapshot.streamUrl ? embedUrl(snapshot.streamUrl) : null;
  return (
    <div
      className="min-h-[100dvh] bg-[hsl(220,30%,10%)] p-3 text-white"
      style={{
        // No app shell on this page, so it clears the status bar itself.
        paddingTop: "max(0.75rem, env(safe-area-inset-top))",
        paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="mx-auto w-full max-w-3xl space-y-3">
        {embed && (
          <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
            <iframe
              src={embed}
              title="Live stream"
              className="h-full w-full"
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          </div>
        )}
        {board}
        {snapshot.atBat && !snapshot.state.complete && (
          <p className="text-center text-sm text-white/70">
            At bat: <span className="font-semibold text-white">{snapshot.atBat}</span>
          </p>
        )}
        {snapshot.playByPlay?.length > 0 && (
          <ol className="divide-y divide-white/10 overflow-hidden rounded-xl bg-white/5">
            {snapshot.playByPlay.map((line) => (
              <li key={line.seq} className="flex gap-3 px-3 py-2 text-sm">
                <span className="w-12 shrink-0 font-numeric text-xs tabular-nums text-white/50">
                  {line.half === "top" ? "T" : "B"}
                  {line.inning}
                </span>
                <span className={line.ours ? "text-white" : "text-white/75"}>{line.text}</span>
              </li>
            ))}
          </ol>
        )}
        {snapshot.streamUrl && !embed && (
          <a href={snapshot.streamUrl} target="_blank" rel="noopener noreferrer" className="block text-center text-sm text-white/70 underline">
            Watch the stream
          </a>
        )}
        {!snapshot.scored && (
          <p className="text-center text-sm text-white/60">Nobody is scoring this game yet.</p>
        )}
      </div>
    </div>
  );
}

function Scoreboard({ snapshot, overlay }: { snapshot: Snapshot; overlay: boolean }) {
  const s = snapshot.state;
  const [first, second, third] = s.bases;
  const diamond = (on: boolean) => `h-3 w-3 rotate-45 rounded-[2px] ${on ? "bg-amber-400" : "bg-white/20"}`;
  return (
    <div className={`rounded-xl px-4 py-3 ${overlay ? "bg-black/70 backdrop-blur" : "bg-[hsl(220,85%,16%)]"} text-white`}>
      <div className="flex items-center justify-between gap-4">
        <Side name={snapshot.teamShortName} runs={s.us} />
        <div className="text-center">
          <div className="text-[11px] uppercase tracking-widest text-white/60">
            {s.complete ? "Final" : `${s.half === "top" ? "Top" : "Bot"} ${s.inning}`}
          </div>
          {!s.complete && (
            <>
              <div className="font-numeric text-xl tabular-nums">{s.balls}-{s.strikes}</div>
              <div className="text-[11px] text-white/60">{s.outs} out{s.outs === 1 ? "" : "s"}</div>
            </>
          )}
          <div className="mt-1 flex items-center justify-center gap-1">
            <span className={diamond(third)} />
            <span className={diamond(second)} />
            <span className={diamond(first)} />
          </div>
        </div>
        <Side name={snapshot.opponent} runs={s.them} alignRight />
      </div>
      {snapshot.pitcher && (
        <div className="mt-2 text-center text-xs text-white/60">
          P: {snapshot.pitcher}
          {snapshot.pitchCount != null && ` · ${snapshot.pitchCount} pitches`}
        </div>
      )}
    </div>
  );
}

function Side({ name, runs, alignRight }: { name: string; runs: number; alignRight?: boolean }) {
  return (
    <div className={`min-w-0 ${alignRight ? "text-right" : ""}`}>
      <div className="truncate text-sm text-white/70">{name}</div>
      <div className="font-numeric text-3xl font-bold tabular-nums">{runs}</div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6 text-foreground">{children}</div>;
}
