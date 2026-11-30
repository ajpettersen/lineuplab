import { useCallback, useEffect, useRef, useState } from "react";
import { replay, type GameEvent, type GameEventInput, type ScoringState } from "@workspace/scoring";
import { deviceId } from "@/lib/basketball-live-sync";

/**
 * Live pitch-by-pitch scoring for one baseball game.
 *
 * Unlike basketball's second-coach mode (one state blob, version, last
 * write wins — lib/use-live-sync.ts), scoring appends events: at ~90
 * pitches a game, two devices tapping at once must BOTH be recorded, and
 * last-write-wins would quietly drop one. State is replayed from the log
 * by @workspace/scoring, so every device computes the same scoreboard.
 *
 * The device-id and polling conventions are borrowed from basketball so
 * the two live surfaces behave the same way for a coach.
 *
 * Offline: taps apply immediately to local state and queue in
 * localStorage; the queue drains in order when the connection returns.
 * Each queued event carries a clientEventId, so a retry the server
 * already saw appends nothing the second time.
 */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const POLL_MS = 2000;
const queueKey = (gameId: number) => `lineuplab:scoring-queue:${gameId}`;

/** An event waiting to reach the server. `seq` is assigned by the server on append. */
type PendingEvent = { clientEventId: string; type: GameEvent["type"]; payload: Record<string, unknown> };

function loadQueue(gameId: number): PendingEvent[] {
  try {
    const raw = localStorage.getItem(queueKey(gameId));
    return raw ? (JSON.parse(raw) as PendingEvent[]) : [];
  } catch {
    return [];
  }
}

function saveQueue(gameId: number, queue: PendingEvent[]): void {
  try {
    if (queue.length === 0) localStorage.removeItem(queueKey(gameId));
    else localStorage.setItem(queueKey(gameId), JSON.stringify(queue));
  } catch {
    // Storage unavailable (private mode): the queue lives in memory only.
  }
}

/** Provisional events carry the id we generated; confirmed ones may not. */
function clientIdOf(event: GameEvent): string {
  return (event as unknown as { clientEventId?: string }).clientEventId ?? "";
}

function newClientEventId(): string {
  return `${deviceId()}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface LiveScoring {
  state: ScoringState;
  /** Why the last sync attempt failed, for the UI to show. */
  syncError: string | null;
  /** Events still queued locally — shown as "N taps waiting" when offline. */
  pending: number;
  loaded: boolean;
  /** Append an event: applies locally at once, syncs in the background. */
  record: (event: GameEventInput) => void;
  /** Undo the most recent event this device can see. */
  undoLast: () => void;
}

export function useLiveScoring(opts: {
  gameId: number;
  weAreHome: boolean;
  innings: number;
  /** Our batting order, so the engine knows who is up and who is on base. */
  ourOrder?: number[];
  /** Pause polling when the scorekeeper isn't on screen. */
  active?: boolean;
}): LiveScoring {
  const { gameId, weAreHome, innings, ourOrder, active = true } = opts;
  // Confirmed events from the server, plus local ones not yet acknowledged.
  const [confirmed, setConfirmed] = useState<GameEvent[]>([]);
  const [local, setLocal] = useState<GameEvent[]>([]);
  const [pending, setPending] = useState(() => loadQueue(gameId).length);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const lastSeq = useRef(0);
  /** The latest local events, readable inside async work without stale closures. */
  const localRef = useRef<GameEvent[]>([]);
  const queue = useRef<PendingEvent[]>(loadQueue(gameId));
  const draining = useRef(false);
  // Local taps replay after every confirmed event, so they're numbered
  // above any sequence the server will realistically assign. (Negative
  // numbers sort FIRST, which applied an unsent tap to the top of the
  // game.)
  const LOCAL_SEQ_BASE = 1_000_000;
  const localSeq = useRef(LOCAL_SEQ_BASE);

  const drain = useCallback(async () => {
    if (draining.current || queue.current.length === 0) return;
    draining.current = true;
    try {
      while (queue.current.length > 0) {
        const batch = queue.current.slice(0, 20);
        const r = await fetch(`${BASE}/api/games/${gameId}/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ events: batch }),
        });
        if (!r.ok) {
          // Say why. Swallowing this is what made a failed append look
          // like nothing happening at all.
          const body = (await r.json().catch(() => null)) as { error?: string } | null;
          setSyncError(`${r.status}: ${body?.error ?? "the server refused the tap"}`);
          break; // Keep the queue; try again on the next tick.
        }
        setSyncError(null);
        const body = (await r.json().catch(() => null)) as
          | { appended?: Array<{ clientEventId: string; seq: number }> }
          | null;
        queue.current = queue.current.slice(batch.length);
        saveQueue(gameId, queue.current);
        setPending(queue.current.length);
        // Promote the provisional copies to confirmed using the sequence
        // numbers the server just assigned, rather than deleting them and
        // waiting for the next poll — that gap made the screen jump
        // backwards for up to a poll interval after every tap.
        const assigned = new Map((body?.appended ?? []).map((a) => [a.clientEventId, a.seq]));
        const sent = new Set(batch.map((b) => b.clientEventId));
        setLocal((cur) => cur.filter((e) => !sent.has(clientIdOf(e))));
        setConfirmed((cur) => {
          const have = new Set(cur.map((e) => e.seq));
          const promoted = localRef.current
            .filter((e) => sent.has(clientIdOf(e)))
            .map((e) => ({ ...e, seq: assigned.get(clientIdOf(e)) ?? e.seq }))
            .filter((e) => !have.has(e.seq));
          return promoted.length > 0 ? [...cur, ...promoted] : cur;
        });
        for (const seq of assigned.values()) lastSeq.current = Math.max(lastSeq.current, seq);
      }
    } catch (err) {
      // Offline is the common case and not worth shouting about, but a
      // real failure (a thrown TypeError, a blocked request) must surface.
      setSyncError(navigator.onLine ? `Couldn't send: ${(err as Error).message}` : null);
    } finally {
      draining.current = false;
    }
  }, [gameId]);

  // Poll for events from other devices (and our own, once they land).
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await fetch(`${BASE}/api/games/${gameId}/events?since=${lastSeq.current}`);
        if (r.ok) {
          const body = (await r.json()) as { events: GameEvent[] };
          if (body.events.length > 0) {
            setConfirmed((cur) => {
              const have = new Set(cur.map((e) => e.seq));
              const fresh = body.events.filter((e) => !have.has(e.seq));
              return fresh.length > 0 ? [...cur, ...fresh] : cur;
            });
            lastSeq.current = Math.max(lastSeq.current, ...body.events.map((e) => e.seq));
          }
        }
        setLoaded(true);
      } catch {
        setLoaded(true); // Offline — replay what we already have.
      }
      void drain();
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [gameId, active, drain]);

  const record = useCallback(
    (event: GameEventInput) => {
      const clientEventId = newClientEventId();
      const { type, ...rest } = event as { type: GameEvent["type"] } & Record<string, unknown>;
      queue.current = [...queue.current, { clientEventId, type, payload: rest }];
      saveQueue(gameId, queue.current);
      setPending(queue.current.length);
      setLocal((cur) => [...cur, { ...(event as object), seq: localSeq.current++, clientEventId } as unknown as GameEvent]);
      void drain();
    },
    [drain, gameId],
  );

  localRef.current = local;
  const all = [...confirmed, ...local];
  const state = replay(all, { weAreHome, innings, ourOrder });

  const undoLast = useCallback(() => {
    // Prefer the newest local tap (nothing has seen it yet); otherwise
    // tombstone the newest confirmed event so other devices drop it too.
    const target = local.length > 0 ? local[local.length - 1] : confirmed[confirmed.length - 1];
    if (!target) return;
    if (local.length > 0) {
      const dropped = local[local.length - 1] as unknown as { clientEventId: string };
      queue.current = queue.current.filter((q) => q.clientEventId !== dropped.clientEventId);
      saveQueue(gameId, queue.current);
      setPending(queue.current.length);
      setLocal((cur) => cur.slice(0, -1));
      return;
    }
    record({ type: "undo", targetSeq: target.seq });
  }, [confirmed, local, record, gameId]);

  return { state, pending, loaded, syncError, record, undoLast };
}
