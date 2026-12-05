// Spoken updates on the families' page: a pretend game, updates every 3 seconds, looked at twice a second.
import assert from "node:assert/strict";
import { announce, turnOn, type Announcer, type AnnouncerSnapshot } from "../src/lib/basketball-announcer.ts";

type Basket = { id: number; team: "us" | "them"; points: number; by: string | null };

/** The gym: change it, then let time pass; `heard` is what was said, with the second it was said at. */
function game(over: Partial<AnnouncerSnapshot> = {}, left = 600) {
  const t0 = Date.parse("2026-12-05T15:00:00Z");
  let now = t0;
  let base = { left, at: t0 };
  let running = true;
  let online = true;
  let log: Basket[] = [];
  let nextId = 0;
  let score: { us: number; them: number } | null = null;
  let changed = t0;
  let snap: AnnouncerSnapshot;
  let received = t0;
  let state: Announcer | null = null;
  const heard: [number, string][] = [];
  const fields: Partial<AnnouncerSnapshot> = { status: "live", statusLabel: "1st half", period: { number: 1, label: "1st half", overtime: false }, timeout: null, ...over };
  const clockNow = () => Math.max(0, base.left - (running ? (now - base.at) / 1000 : 0));
  const total = (team: string) => log.reduce((n, b) => n + (b.team === team ? b.points : 0), 0);
  const fetchIt = () => {
    received = now;
    snap = {
      teamName: "Minnetonka 3A", teamShortName: "Minnetonka", opponent: "Lakeville North",
      score: score ?? { us: total("us"), them: total("them") },
      clock: fields.status === "live" ? { seconds: clockNow(), running: running && clockNow() > 0 } : null,
      recent: log.slice(-30).reverse().map((b) => ({ ...b, period: "", clock: 0, us: 0, them: 0 })),
      updatedAt: new Date(changed).toISOString(), serverTime: new Date(now).toISOString(),
      ...fields,
    } as AnnouncerSnapshot;
  };
  fetchIt();
  const g = {
    heard,
    on() { const r = turnOn(snap, received, now); state = r.state; return r.say; },
    /** Seconds pass; returns what was said in them. */
    wait(sec: number, opts: { asleep?: boolean } = {}) {
      const from = heard.length;
      if (opts.asleep) now += sec * 1000;
      else for (let i = 0; i < sec * 2; i++) {
        now += 500;
        if (online && now - received >= 3000) fetchIt();
        const r = announce(state!, snap, received, now);
        state = r.state;
        if (r.say) heard.push([(now - t0) / 1000, r.say]);
      }
      return heard.slice(from).map(([, x]) => x);
    },
    /** The same, without the minutes. */
    news: (sec: number): string[] => g.wait(sec).filter((x) => !/^\d+ minutes? left in/.test(x)),
    set(f: Partial<AnnouncerSnapshot>) { Object.assign(fields, f); changed = now; },
    score(v: { us: number; them: number }) { score = v; changed = now; },
    basket(team: "us" | "them", points: number, by: string | null = null) { log.push({ id: nextId++, team, points, by }); changed = now; return nextId - 1; },
    credit(id: number, by: string | null) { log = log.map((b) => (b.id === id ? { ...b, by } : b)); changed = now; },
    undo(id: number) { log = log.filter((b) => b.id !== id); changed = now; },
    fix(id: number, points: number) { log = log.map((b) => (b.id === id ? { ...b, points } : b)); changed = now; },
    clock(sec: number, run = running) { base = { left: sec, at: now }; running = run; changed = now; },
    stop() { g.clock(clockNow(), false); },
    start() { g.clock(clockNow(), true); fields.timeout = null; },
    period(n: number, label: string, sec: number, overtime = false) { Object.assign(fields, { status: "live", statusLabel: label, period: { number: n, label, overtime }, timeout: null }); g.clock(sec, true); },
    online(v: boolean) { online = v; },
    reset() { log = []; nextId = 0; },
  };
  return g;
}
/** On, with the first few seconds gone by. */
const started = (left = 590, over = {}) => { const g = game(over, left); g.on(); g.wait(3); return g; };
const none: string[] = [];

// Turning it on says where things stand, and nothing that already happened.
{
  const g = game({}, 418);
  g.basket("us", 2, "Luke"); g.basket("them", 3);
  g.score({ us: 2, them: 3 });
  assert.equal(g.on(), "Sound on. Minnetonka 0, Lakeville North 0. 6 minutes 58 seconds left in the first half.", "what the page last got");
  const h = game({ status: "upcoming", statusLabel: "Not started", period: null });
  assert.equal(h.on(), "Sound on. The game hasn't started yet.");
  assert.deepEqual(h.wait(30), none);
  h.period(1, "1st half", 1200);
  assert.deepEqual(h.wait(5), ["The game has started."]);
  assert.equal(game({ status: "final", statusLabel: "Final", period: null }).on(), "Sound on. Final. Minnetonka 0, Lakeville North 0.");
  assert.equal(game({ teamShortName: "Tonka 3A", timeout: "us", clock: { seconds: 60, running: false } }).on(), "Sound on. Tonka 3A, 0, Lakeville North 0. 1 minute left in the first half. Timeout, Tonka 3A.");
  const early = started();
  early.basket("us", 2, "Luke");
  early.wait(10);
  assert.ok(early.on().startsWith("Sound on. Minnetonka 2, Lakeville North 0."));
  assert.deepEqual(early.wait(10), none, "known baskets aren't said again");
}

// A basket waits for the name; without one it's the team's; a late name is not a new basket.
{
  let g = started();
  const id = g.basket("us", 2);
  assert.deepEqual(g.news(4), none);
  g.credit(id, "Luke");
  assert.deepEqual(g.news(4), ["Luke scores two. Minnetonka 2, Lakeville North 0."]);
  g.basket("them", 3);
  assert.deepEqual(g.news(3), ["Lakeville North scores three. Minnetonka 2, Lakeville North 3."]);
  const late = g.basket("us", 1);
  assert.deepEqual(g.news(10), ["Minnetonka scores one. Minnetonka 3, Lakeville North 3."]);
  g.credit(late, "Sam B");
  g.wait(5);
  g.credit(late, "Luke");
  assert.deepEqual(g.news(10), none);
  // Two between updates are said together, in order, with the score once; more than three is just the score.
  g.basket("us", 2, "Luke"); g.basket("them", 2);
  assert.deepEqual(g.news(3), ["Luke scores two. Lakeville North scores two. Minnetonka 5, Lakeville North 5."]);
  g.basket("us", 2); g.basket("them", 2);
  assert.deepEqual(g.news(10), ["Minnetonka scores two. Lakeville North scores two. Minnetonka 7, Lakeville North 7."]);
  for (let i = 0; i < 4; i++) g.basket("them", 1);
  assert.deepEqual(g.news(5), ["Score update. Minnetonka 7, Lakeville North 11."]);
  g = started();
  g.basket("us", 2, "#10");
  assert.deepEqual(g.news(3), ["Number 10 scores two. Minnetonka 2, Lakeville North 0."]);
}

// Undo and corrections.
{
  const g = started();
  g.undo(g.basket("us", 2)); // gone before an update saw it
  assert.deepEqual(g.news(10), none);
  const quick = g.basket("us", 2);
  g.wait(4);
  g.undo(quick);
  assert.deepEqual(g.news(12), none, "taken back before it was said");
  const wrong = g.basket("us", 3);
  g.wait(3);
  g.fix(wrong, 2);
  assert.deepEqual(g.news(9), ["Minnetonka scores two. Minnetonka 2, Lakeville North 0."]);
  g.undo(wrong);
  assert.deepEqual(g.news(10), ["Score correction. Minnetonka 0, Lakeville North 0."]);
  const given = g.basket("us", 2, "Luke");
  g.wait(4);
  g.undo(given); g.basket("them", 2); // ours by mistake
  assert.deepEqual(g.news(10), ["Score correction. Lakeville North scores two. Minnetonka 0, Lakeville North 2."]);
  const three = g.basket("us", 3, "Luke");
  g.wait(4);
  g.fix(three, 2);
  assert.deepEqual(g.news(10), ["Score correction. Minnetonka 2, Lakeville North 2."]);
}

// Each minute while the clock runs, once, however the coach moves it.
{
  let g = started(431);
  g.basket("us", 2, "Luke");
  g.wait(3);
  assert.deepEqual(g.wait(120), ["7 minutes left in the first half. Minnetonka 2, Lakeville North 0.", "6 minutes left in the first half. Minnetonka 2, Lakeville North 0."]);
  const marks = (x: string[]) => x.flatMap((t) => /^(\d+) minutes? left/.exec(t)?.[1] ?? []);
  g = started(425);
  assert.deepEqual(marks(g.wait(10)), ["7"]);
  g.clock(435);
  assert.deepEqual(marks(g.wait(30)), none, "put a few seconds back");
  g.clock(130);
  assert.deepEqual(marks(g.wait(5)), none, "moved past four of them");
  assert.deepEqual(marks(g.wait(10)), ["2"]);
  g.clock(545);
  assert.deepEqual(marks(g.wait(10)), ["9"], "that was a mistake: back up to nine");
  g.clock(62);
  assert.deepEqual(g.wait(70).filter((x) => /left in|scores/.test(x)), ["1 minute left in the first half. Minnetonka 0, Lakeville North 0."]);
  g = started(428);
  g.stop();
  assert.deepEqual(marks(g.wait(60)), none, "stopped");
}

// Stops: a timeout soon, a stopped clock after a few seconds, a quick stop not at all.
{
  const g = started(500);
  g.stop();
  g.wait(3);
  g.start();
  assert.deepEqual(g.news(10), none);
  g.stop();
  const stopped = g.wait(12);
  assert.equal(stopped.length, 1);
  assert.match(stopped[0], /^Clock stopped\. 8 minutes( \d+ seconds?)? left in the first half\.$/);
  g.start();
  assert.deepEqual(g.news(5).filter((x) => x.startsWith("Clock")), ["Clock running."]);
  g.clock(400, false); g.set({ timeout: "them" });
  assert.deepEqual(g.news(30), ["Timeout, Lakeville North. 6 minutes 40 seconds left in the first half. Minnetonka 0, Lakeville North 0."]);
  g.start();
  assert.deepEqual(g.news(5), ["Clock running."]);
  // The whistle first, then the coach calls it: one announcement.
  g.stop(); g.wait(4); g.set({ timeout: "us" });
  const late = g.wait(20);
  assert.equal(late.length, 1);
  assert.match(late[0], /^Timeout, Minnetonka\./);
  // Called off, and the clock sitting at zero, say nothing.
  g.set({ timeout: null });
  assert.deepEqual(g.news(20), none);
  g.clock(0, true);
  assert.deepEqual(g.news(20).filter((x) => x !== "Clock running."), none);
}

// Halftime, the next half, quarters, overtime, final. A last-second basket goes first.
{
  const g = started(5);
  g.basket("us", 2);
  g.set({ status: "break", statusLabel: "Halftime" });
  assert.deepEqual(g.wait(20), ["Minnetonka scores two. Halftime. Minnetonka 2, Lakeville North 0."]);
  g.period(2, "2nd half", 1200);
  assert.deepEqual(g.wait(20), ["The second half is under way."]);
  g.set({ status: "break", statusLabel: "Overtime next" });
  assert.deepEqual(g.wait(5), ["We're going to overtime. Minnetonka 2, Lakeville North 0."]);
  g.period(2, "2nd half", 12);
  assert.deepEqual(g.wait(4).map((x) => x.replace(/\d+ seconds/, "N seconds")), ["Back to the game. N seconds left in the second half."]);
  g.set({ status: "break", statusLabel: "Overtime next" });
  g.wait(5);
  g.period(3, "OT", 180, true);
  assert.deepEqual(g.wait(5), ["Overtime is under way."]);
  assert.deepEqual(g.wait(60), ["2 minutes left in overtime. Minnetonka 2, Lakeville North 0."]);
  g.period(4, "OT2", 178, true);
  assert.deepEqual(g.wait(5), ["The second overtime is under way. Minnetonka 2, Lakeville North 0."], "the break in between was missed");
  g.set({ status: "final", statusLabel: "Final (OT2)", period: null });
  assert.deepEqual(g.wait(60), ["Final. Minnetonka 2, Lakeville North 0."]);
  g.score({ us: 3, them: 0 });
  assert.deepEqual(g.wait(20), ["Score correction. Minnetonka 3, Lakeville North 0."], "the saved result was different");
  const q = started(5, { statusLabel: "Q1", period: { number: 1, label: "Q1", overtime: false } });
  q.set({ status: "break", statusLabel: "End of Q1" });
  assert.deepEqual(q.wait(5), ["End of the first quarter. Minnetonka 0, Lakeville North 0."]);
}

// A dead spot: said once, then only where things stand now.
{
  const g = started(590);
  g.online(false);
  g.basket("us", 2, "Luke");
  for (let i = 0; i < 6; i++) g.basket("them", 2);
  assert.deepEqual(g.wait(150), ["Live updates have stopped. Trying again."], "and no minutes off a clock that may have stopped");
  g.online(true);
  const back = g.wait(10);
  assert.equal(back.length, 1);
  assert.match(back[0], /^Live updates are back\. Minnetonka 2, Lakeville North 12\. 7 minutes \d+ seconds left in the first half\.$/);
  g.basket("us", 3, "Luke");
  assert.deepEqual(g.wait(3), ["Luke scores three. Minnetonka 5, Lakeville North 12."], "then on as usual");
  // A short one says nothing about itself.
  g.online(false); g.wait(12); g.basket("us", 1, "Sam"); g.online(true);
  assert.deepEqual(g.wait(3).filter((x) => !/left/.test(x)), ["Sam scores one. Minnetonka 6, Lakeville North 12."]);
  // The phone was locked: no backlog, just the latest.
  g.wait(200, { asleep: true });
  for (let i = 0; i < 3; i++) g.basket("us", 2, "Luke");
  const woke = g.wait(6);
  assert.equal(woke.length, 1);
  assert.match(woke[0], /^Minnetonka 12, Lakeville North 12\. \d/);
  // Over while away.
  g.wait(300, { asleep: true });
  g.set({ status: "final", statusLabel: "Final", period: null });
  assert.deepEqual(g.wait(30), ["Final. Minnetonka 12, Lakeville North 12."]);
}

// The gym's device goes quiet with its clock running: once. Then a Reset starts over, quietly.
{
  const g = started(1190);
  assert.deepEqual(g.wait(400).filter((x) => /gym/.test(x)).length, 1);
  g.basket("us", 2, "Luke");
  g.wait(5);
  g.reset();
  g.set({ status: "upcoming", statusLabel: "Not started", period: null });
  assert.deepEqual(g.news(10), none);
  g.period(1, "1st half", 1200);
  g.wait(4);
  g.basket("us", 2, "Sam");
  assert.deepEqual(g.wait(3), ["Sam scores two. Minnetonka 2, Lakeville North 0."]);
}
console.log("basketball-announcer: all checks passed");
