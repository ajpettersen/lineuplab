// Spoken game updates for the page families follow along on: what to say, and
// when. Pure, so it can be tested; the speaking is in hooks/use-game-sound.ts.
// Tested in test/basketball-announcer.test.ts.

import type { BasketballWatchSnapshot } from "../components/basketball/watch-game.tsx";

export type AnnouncerSnapshot = Pick<BasketballWatchSnapshot, "teamName" | "teamShortName" | "opponent" | "status" | "statusLabel" | "score" | "period" | "clock" | "timeout" | "recent" | "updatedAt" | "serverTime">;

/** How long a basket waits for the coach to say who scored (the page updates every 3 seconds). */
const NAME_WAIT = 6_500;
/** The clock has to have been stopped this long to be worth saying; a timeout is said sooner. */
const STOP_WAIT = 6_000;
const TIMEOUT_WAIT = 1_500;
/** A changed score waits this long, so taking a basket off and putting the right one on is said once. */
const FIX_WAIT = 4_000;
/** No update from the server for this long: say so once, and nothing more until they're back. */
const LOST = 20_000;
/** The page itself was asleep (locked phone, another app). */
const ASLEEP = 10_000;
/** The gym's device hasn't changed anything for this long while its clock runs. */
const QUIET = 240_000;
/** The clock being off by more than this means the coach moved it. */
const MOVED = 5;

interface Score { us: number; them: number }

export interface Announcer {
  /** The last moment looked at. */
  at: number;
  receivedAt: number;
  status: AnnouncerSnapshot["status"];
  period: number | null;
  label: string;
  /** The score as the listener knows it. */
  told: Score;
  /** Newest basket known about, and those not said yet (oldest first). */
  newest: number;
  pending: { id: number; since: number }[];
  wrongSince: number | null;
  left: number | null;
  running: boolean;
  /** The last minute said this period. */
  minute: number | null;
  stop: { since: number; timeoutSince: number | null; said: "stop" | "us" | "them" | null } | null;
  /** Out of touch since then; the next fresh update gets a summary instead of the backlog. */
  waiting: { since: number; said: boolean } | null;
  quietSaid: boolean;
}

/** Seconds on the clock now; the page counts down between updates. */
export function secondsLeft(s: Pick<AnnouncerSnapshot, "clock">, receivedAt: number, now: number): number {
  return Math.max(0, (s.clock?.seconds ?? 0) - (s.clock?.running ? Math.max(0, now - receivedAt) / 1000 : 0));
}

const ours = (s: AnnouncerSnapshot) => s.teamShortName || s.teamName;
const teamOf = (s: AnnouncerSnapshot, team: "us" | "them") => (team === "us" ? ours(s) : s.opponent);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const same = (a: Score, b: Score) => a.us === b.us && a.them === b.them;
const top = (s: AnnouncerSnapshot) => Math.max(-1, ...s.recent.map((b) => b.id));

function scoreText(s: AnnouncerSnapshot, score: Score): string {
  // "Minnetonka 12", but "Minnetonka 3A, 12".
  const one = (name: string, n: number) => `${name}${/\d\w*\W*$/.test(name) ? "," : ""} ${n}`;
  return `${one(ours(s), score.us)}, ${one(s.opponent, score.them)}.`;
}

function timeText(sec: number): string {
  const total = Math.ceil(sec);
  const m = Math.floor(total / 60);
  return [m ? plural(m, "minute") : "", total % 60 || !m ? plural(total % 60, "second") : ""].filter(Boolean).join(" ");
}

/** "the first half", "the third quarter", "overtime", "the second overtime". */
function periodText(label: string): string {
  const nth = ["", "first", "second", "third", "fourth", "fifth", "sixth"];
  const half = /^(\d)\w\w half$/.exec(label);
  if (half) return `the ${nth[Number(half[1])]} half`;
  const quarter = /^Q(\d)$/.exec(label);
  if (quarter) return `the ${nth[Number(quarter[1])]} quarter`;
  const overtime = /^OT(\d*)$/.exec(label);
  if (overtime) return overtime[1] ? `the ${nth[Number(overtime[1])] ?? "next"} overtime` : "overtime";
  return label;
}
const starts = (text: string) => text[0].toUpperCase() + text.slice(1);

function breakText(label: string): string {
  if (label === "Overtime next") return "We're going to overtime.";
  const end = /^End of (.+)$/.exec(label);
  return end ? `End of ${periodText(end[1])}.` : `${label}.`;
}

function timeLeftText(s: AnnouncerSnapshot, left: number): string {
  return left > 0 && s.period ? `${timeText(left)} left in ${periodText(s.period.label)}.` : "";
}

/** Where the game stands, in a sentence or two. */
export function summary(s: AnnouncerSnapshot, receivedAt: number, now: number): string {
  const score = s.score ? scoreText(s, s.score) : "";
  if (s.status === "cancelled") return "The game was cancelled.";
  if (s.status === "upcoming") return "The game hasn't started yet.";
  if (s.status === "final") return `Final. ${score}`.trim();
  if (s.status === "break") return `${breakText(s.statusLabel)} ${score}`.trim();
  const left = secondsLeft(s, receivedAt, now);
  const stopped = s.clock && !s.clock.running && left > 0 ? (s.timeout ? `Timeout, ${teamOf(s, s.timeout)}.` : "The clock is stopped.") : "";
  return [score, timeLeftText(s, left), stopped].filter(Boolean).join(" ");
}

/** Everything up to this update counts as known. */
export function startAnnouncer(s: AnnouncerSnapshot, receivedAt: number, now: number): Announcer {
  const left = secondsLeft(s, receivedAt, now);
  const stopped = s.status === "live" && !!s.clock && !s.clock.running && left > 0;
  return {
    at: now,
    receivedAt,
    status: s.status,
    period: s.period?.number ?? null,
    label: s.statusLabel,
    told: s.score ?? { us: 0, them: 0 },
    newest: top(s),
    pending: [],
    wrongSince: null,
    left,
    running: !!s.clock?.running,
    minute: null,
    stop: stopped ? { since: now, timeoutSince: null, said: s.timeout ?? "stop" } : null,
    waiting: null,
    quietSaid: false,
  };
}

/** What the listener hears on turning sound on. */
export function turnOn(s: AnnouncerSnapshot, receivedAt: number, now: number): { state: Announcer; say: string } {
  const state = startAnnouncer(s, receivedAt, now);
  if (now - receivedAt < LOST) return { state, say: `Sound on. ${summary(s, receivedAt, now)}` };
  return { state: { ...state, waiting: { since: receivedAt, said: true } }, say: "Sound on. Waiting for live updates." };
}

/** Look at the game again (a few times a second). `say` is null when there's nothing to say. */
export function announce(prev: Announcer, s: AnnouncerSnapshot, receivedAt: number, now: number): { state: Announcer; say: string | null } {
  const fresh = receivedAt !== prev.receivedAt;
  const asleep = now - prev.at >= ASLEEP;

  // Out of touch: no minutes off a clock that may have stopped, and no backlog after.
  if (prev.waiting || asleep || now - receivedAt >= LOST || (fresh && receivedAt - prev.receivedAt >= LOST)) {
    const waiting = prev.waiting ?? { since: asleep ? now : receivedAt, said: false };
    if (fresh && now - receivedAt < LOST) {
      const text = summary(s, receivedAt, now);
      return { state: startAnnouncer(s, receivedAt, now), say: waiting.said ? `Live updates are back. ${text}` : text };
    }
    const tell = !waiting.said && now - waiting.since >= LOST;
    return { state: { ...prev, at: now, waiting: { ...waiting, said: waiting.said || tell } }, say: tell ? "Live updates have stopped. Trying again." : null };
  }

  // Reset on the court display: start over quietly.
  if (s.status === "upcoming" && prev.status !== "upcoming") return { state: startAnnouncer(s, receivedAt, now), say: null };

  const x: Announcer = { ...prev, at: now, receivedAt };
  const say: string[] = [];
  const score = s.score ?? { us: 0, them: 0 };
  const left = secondsLeft(s, receivedAt, now);
  const running = s.status === "live" && !!s.clock?.running && left > 0;
  const period = s.period?.number ?? null;
  const label = s.statusLabel;

  // ── New baskets wait for a name; one taken back meanwhile is never said ──
  if (fresh) {
    if (s.status === "upcoming") x.newest = Math.min(x.newest, top(s)); // a Reset starts the log again
    const added = s.recent.filter((b) => b.id > x.newest).map((b) => b.id).sort((a, b) => a - b);
    x.pending = [...x.pending.filter((p) => s.recent.some((b) => b.id === p.id)), ...added.map((id) => ({ id, since: now }))];
    x.newest = Math.max(x.newest, top(s));
  }
  const basket = (id: number) => s.recent.find((b) => b.id === id)!;
  const turned = s.status !== x.status || period !== x.period || (s.status === "break" && label !== x.label);
  const named = (by: string | null) => (by && by !== "A player" ? by.replace(/^#/, "number ") : null);
  const ready = (p: { id: number; since: number }) => {
    const b = basket(p.id);
    return b.team === "them" || !!named(b.by) || now - p.since >= NAME_WAIT || turned || s.status === "final" || s.status === "break";
  };
  let count = 0;
  while (count < x.pending.length && ready(x.pending[count])) count++;
  const due = x.pending.slice(0, count).map((p) => basket(p.id));
  x.pending = x.pending.slice(count);
  const points = (team: "us" | "them", list: { team: string; points: number }[]) => list.reduce((n, b) => n + (b.team === team ? b.points : 0), 0);
  // The score without the baskets still waiting to be said.
  const waitingFor = x.pending.map((p) => basket(p.id));
  const settled = { us: score.us - points("us", waitingFor), them: score.them - points("them", waitingFor) };
  const expected = { us: x.told.us + points("us", due), them: x.told.them + points("them", due) };
  const wrong = !same(settled, expected);
  x.wrongSince = wrong ? (x.wrongSince ?? now) : null;
  const fix = wrong && (due.length > 0 || turned || now - x.wrongSince! >= FIX_WAIT);
  if (fix) say.push("Score correction.");
  if (due.length > 3) {
    if (!fix) say.push("Score update.");
  } else {
    for (const b of due) say.push(`${starts(named(b.by) ?? teamOf(s, b.team))} scores ${["", "one", "two", "three"][b.points] ?? b.points}.`);
  }
  const scored = due.length > 0 || fix;
  if (scored) {
    x.told = settled;
    x.wrongSince = null;
  }

  // ── Started, halftime, overtime, final ──
  if (turned) {
    const wasPlaying = x.status === "live";
    if (s.status === "final") say.push("Final.");
    else if (s.status === "break") say.push(breakText(label));
    else if (s.status === "cancelled") say.push("The game was cancelled.");
    else if (s.status === "live" && s.period) {
      if (x.status === "upcoming") say.push("The game has started.");
else if (x.status === "final" ? !s.period.overtime : period === x.period) say.push(`Back to the game. ${timeLeftText(s, left)}`.trim());
      else say.push(`${starts(periodText(s.period.label))} is under way.`);
    }
    if (scored || s.status === "final" || s.status === "break" || (s.status === "live" && wasPlaying)) say.push(scoreText(s, x.told));
    Object.assign(x, { status: s.status, period, label, minute: null, stop: null, left, running });
    return { state: x, say: say.join(" ") || null };
  }
  x.label = label;

  // ── Clock stopped, timeout, running again ──
  let stopSaid = false;
  if (s.status === "live" && s.clock && !s.clock.running && left > 0) {
    const stop = x.stop ?? { since: now, timeoutSince: null, said: null };
    x.stop = { ...stop, timeoutSince: s.timeout ? (stop.timeoutSince ?? now) : null };
    if (s.timeout && stop.said !== s.timeout && now - x.stop.timeoutSince! >= TIMEOUT_WAIT) {
      say.push(`Timeout, ${teamOf(s, s.timeout)}. ${timeLeftText(s, left)}`);
      x.stop.said = s.timeout;
      stopSaid = true;
    } else if (!s.timeout && !stop.said && now - stop.since >= STOP_WAIT) {
      say.push(`Clock stopped. ${timeLeftText(s, left)}`);
      x.stop.said = "stop";
    }
  } else if (x.stop) {
    if (running && x.stop.said) say.push("Clock running.");
    x.stop = null;
  }

  // ── Each minute ──
  let minute: number | null = null;
  if (running && x.running && x.left !== null) {
    const moved = x.left - left - (now - prev.at) / 1000;
    // Put well back: the minutes ahead haven't been said for this stretch.
    if (moved < -90) x.minute = null;
    const mark = Math.ceil(left / 60);
    const crossed = x.left > mark * 60 && left <= mark * 60;
    if (Math.abs(moved) <= MOVED && crossed && mark >= 1 && (x.minute === null || mark < x.minute)) minute = mark;
  } else if (!running && x.left !== null && left - x.left > 90) {
    x.minute = null;
  }
  if (minute !== null) {
    x.minute = minute;
    say.push(`${plural(minute, "minute")} left in ${periodText(s.period?.label ?? label)}.`);
  }
  x.left = left;
  x.running = running;
  if (scored || stopSaid || minute !== null) say.push(scoreText(s, x.told));

  // ── The gym's device has gone quiet ──
  const age = s.updatedAt ? Date.parse(s.serverTime) - Date.parse(s.updatedAt) + (now - receivedAt) : 0;
  if (!running || age < QUIET) x.quietSaid = false;
  else if (!x.quietSaid) {
    x.quietSaid = true;
    say.push(`Nothing new from the gym for ${plural(Math.floor(age / 60_000), "minute")}.`);
  }
  return { state: x, say: say.join(" ") || null };
}
