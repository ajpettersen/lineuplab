// Which spots sub at each shift with the coach's fives, 1–4 at a time (and five at a time with fewer than 10 here).
//
// Whoever goes in takes the spot of who they're in for, and the bench player at
// a spot goes in for the starter there. What can change is WHICH spots sub next:
// 1, 4, 2, 5, 3 around and around unless another choice brings everyone's
// minutes closer together. That can't be told one sub at a time (10 here, 1 at a
// time, the usual order leaves some 10 minutes apart), so the whole rest of the
// game is laid out at once. The Bench Sheet and the live game both use this, and
// the live game keeps the answer (LiveState.turns), so they agree.
//
// Nothing here is random: the same lineup gives the same plan on every device.

export interface TurnsInput {
  /** On court now, at spots 1–5. */
  on: string[];
  /** The bench, whoever is next first. */
  bench: string[];
  /** The spot (1–5) each player has in the coach's fives; the extras have none. */
  homes: Record<string, number>;
  /** The first five: the ones who may cover a spot the second five has nobody at. */
  starters: string[];
  /** Which group each spot 1–5 belongs to, and each player. */
  spotGroups: string[];
  groupOf: Record<string, string>;
  /** Minutes played before the current shift (none = nobody has played). */
  played?: Record<string, number>;
  /** Mid-game: how many shifts ago each player went on or off (none = the game starts here). */
  ago?: Record<string, number>;
  /** Mid-game: just back or just arrived, so in at the next sub. */
  nextIn?: string[];
  /** Minutes of the current shift (what's left of it) and of each one after. */
  lengths: number[];
  /** Subs at a time, 1–4. */
  size: number;
  /** The team's limit: most shifts in a row anyone sits (none = no limit). It comes before even minutes. */
  maxSit?: number;
}

/** The order the spots sub in when minutes don't call for another (spots 1–5 are 0–4 in this file). */
const USUAL = [0, 3, 1, 4, 2];
const SPOTS = [0, 1, 2, 3, 4];
const EPS = 1e-6;
/** How much a long stretch off counts, by default and when that leaves the minutes uneven. A long stretch on: half. */
const LONG = 4;
const LONG_LIGHT = 2;

/** The game up to some shift, one way it could go. */
interface Way {
  at: number[];
  mins: number[];
  /** The shift each spot last changed, and each player last went on or off. */
  changed: number[];
  since: number[];
  cost: number;
  /** Shifts sat past the team's limit so far (each player, each shift over it). */
  over: number;
  from: Way | null;
}
/** Everyone should end with at least `low` minutes and at most `high`. */
interface Aim { low: number; high: number }

/** By place in line, not by name: trading two players who play alike asks the same question again. */
const found = new Map<string, number[][]>();

/** The five at spots 1–5 for the current shift and each one after it. */
export function planTurns(input: TurnsInput): string[][] {
  const ids = [...input.on, ...input.bench];
  const each = ids.map((id) => [input.homes[id] ?? 0, input.starters.includes(id), input.groupOf[id] ?? "", input.played?.[id] ?? 0, input.ago?.[id] ?? null, !!input.nextIn?.includes(id)]);
  const key = JSON.stringify([input.on.length, each, input.spotGroups, !!input.ago, input.lengths, input.size, input.maxSit ?? null]);
  const known = found.get(key);
  if (known) return known.map((five) => five.map((i) => ids[i]));
  const plan = work(input);
  if (found.size >= 100) found.clear();
  found.set(key, plan.map((five) => five.map((id) => ids.indexOf(id))));
  return plan;
}

function work({ on, bench, homes, starters, spotGroups, groupOf, played = {}, ago, nextIn = [], lengths, size, maxSit }: TurnsInput): string[][] {
  const ids = [...on, ...bench];
  const n = ids.length;
  const most = Math.min(Math.floor(size), 4, n - 5);
  if (on.length < 5 || most < 1 || lengths.length < 2) return lengths.map(() => [...on]);
  const everyone = ids.map((_, i) => i);
  const home = ids.map((id) => (homes[id] ? homes[id] - 1 : -1));
  const first = ids.map((id) => starters.includes(id));
  const owners = SPOTS.map((spot) => everyone.filter((i) => home[i] === spot));
  const extras = everyone.filter((i) => home[i] < 0);
  // Off their own spot costs a little, out of their group more.
  const off = ids.map((id, i) => spotGroups.map((g, spot) => {
    const own = home[i] >= 0 ? spotGroups[home[i]] : groupOf[id];
    return own !== g ? 3 : home[i] >= 0 && home[i] !== spot ? 1 : 0;
  }));
  /** Minutes gone by the end of shift t (counting from now). */
  const gone: number[] = [];
  lengths.forEach((x, t) => gone.push((gone[t - 1] ?? 0) + x));
  const total = gone[gone.length - 1];
  const shift = Math.max(...lengths);
  const start = ids.map((id) => played[id] ?? 0);
  const share = (start.reduce((a, b) => a + b, 0) + total * 5) / n;
  const spread = (w: Way) => Math.max(0, Math.max(...w.mins) - Math.min(...w.mins) - shift);
  const sets = subsets(most);
  const due = everyone.filter((i) => i >= 5 && nextIn.includes(ids[i])).slice(0, most);

  // Straight round and round, nobody sits longer than this or stays on longer than that; more costs, more each time.
  const fairSit = Math.ceil((n - 5) / most);
  const fairStay = Math.ceil(5 / most);
  /** The last look: nothing but minutes counts, and `strain` counts who still has to change instead of how soon. */
  let minutesOnly = false;
  let count = false;
  let longCost = most === 1 ? LONG_LIGHT : LONG;
  const longSit = (k: number) => longCost * Math.max(0, k - fairSit);
  const longStay = (k: number) => (longCost / 2) * Math.max(0, k - fairStay);
  // The team's limit on sitting in a row comes first, then even minutes, then the rest.
  // Under round and round (fairSit, below) it can't be kept: as close as it gets is the limit then.
  let limit = maxSit && maxSit > 0 ? Math.max(Math.floor(maxSit), Math.ceil((n - 5) / most)) : Infinity;
  const better = (a: Way, b: Way) =>
    a.over < b.over || (a.over === b.over && (spread(a) < spread(b) - EPS || (spread(a) <= spread(b) + EPS && a.cost < b.cost)));
  // Written with plain loops and reused lists: this runs a few hundred thousand times for one plan.
  const mins: number[] = Array(n).fill(0);
  const isOn: boolean[] = Array(n).fill(false);
  const needs: number[] = Array(n - 5).fill(0);
  const rooms: number[] = Array(5).fill(0);

  /**
   * How hard it still is for everyone to end where they should, going by `mins` and `isOn` at the end of shift t:
   * 40 a shift that can't be made up any more, and a little for each player who has to go on (or off) soon.
   */
  const strain = (t: number, { low, high }: Aim): number => {
    const left = total - gone[t];
    let far = 0;
    let tight = 0;
    let waiting = 0;
    let cover = 0;
    let benched = 0;
    let onNow = 0;
    // Both lists are kept in order as they fill: who needs the most first, who has the least room first.
    for (let i = 0; i < n; i++) {
      const need = low - mins[i];
      const room = high - mins[i];
      if (room < 0) far -= room;
      if (need > left) far += need - left;
      if (home[i] < 0 && room > 0) cover += room < left ? room : left;
      if (isOn[i]) {
        let j = onNow++;
        for (; j > 0 && rooms[j - 1] > room; j--) rooms[j] = rooms[j - 1];
        rooms[j] = room;
      } else {
        let j = benched++;
        for (; j > 0 && needs[j - 1] < need; j--) needs[j] = needs[j - 1];
        needs[j] = need;
      }
    }
    // The ones off come on `most` at each sub, whoever needs the most first; the ones on go off in time.
    for (let j = 0; j < benched && needs[j] > 0; j++) {
      const spare = left - wait(t, j) - needs[j];
      if (spare < 0) far -= spare;
      tight += 1 / (1 + (spare > 0 ? spare : 0) / shift);
      waiting++;
    }
    for (let j = 0; j < onNow; j++) {
      const spare = rooms[j] - wait(t, j);
      if (spare < 0) far -= spare;
      if (rooms[j] < left) {
        tight += 1 / (1 + (spare > 0 ? spare : 0) / shift);
        waiting++;
      }
    }
    // The ones with a spot need this much of what's left there; what they can't fill is for the extras.
    if (paired) {
      let open = 0;
      for (const [a, b] of owners) {
        const need = Math.max(0, low - mins[a]) + Math.max(0, low - mins[b]);
        const room = Math.max(0, high - mins[a]) + Math.max(0, high - mins[b]);
        if (need > left) far += need - left;
        if (need > 0) {
          tight += 1 / (1 + Math.max(0, left - need) / shift);
          waiting++;
        }
        if (room < left) open += left - room;
      }
      if (open > cover) far += open - cover;
    }
    return (far / shift) * 40 + (count ? waiting : tight) * 3;
  };
  const paired = owners.every((own) => own.length === 2);
  /** From the end of shift t to the sub where the j-th in line can go. */
  const wait = (t: number, j: number) => gone[Math.min(t + Math.floor(j / most), gone.length - 1)] - gone[t];

  /** How far everyone is from their share so far, in shifts (squared). */
  const uneven = (t: number) => {
    const part = gone[t] / total;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const x = (mins[i] - start[i] * (1 - part) - share * part) / shift;
      sum += x * x;
    }
    return sum;
  };

  /**
   * Shift by shift, trying the ways on from each of the `keep` best so far. `smooth`: how much being even all
   * along counts, next to being able to end even.
   */
  const search = (aim: Aim, keep: number, smooth: number, cap = limit): Way => {
    let ways: Way[] = [{
      at: [...SPOTS],
      mins: start.map((m, i) => m + (i < 5 ? lengths[0] : 0)),
      changed: SPOTS.map((spot) => (ago ? -(ago[on[spot]] ?? 0) : USUAL.indexOf(spot) - 5)),
      since: everyone.map((i) => (ago ? -(ago[ids[i]] ?? 0) : i < 5 ? 0 : 5 - i)),
      cost: 0,
      over: 0,
      from: null,
    }];
    for (let t = 1; t < lengths.length; t++) {
      const options: { way: Way; set: number[]; ins: number[]; cost: number; past: number; rank: number }[] = [];
      for (const way of ways) {
        const usual = [...SPOTS].sort((a, b) => way.changed[a] - way.changed[b] || USUAL.indexOf(a) - USUAL.indexOf(b));
        const benched = everyone.filter((i) => !way.at.includes(i)).sort((a, b) => way.mins[a] - way.mins[b] || way.since[a] - way.since[b] || a - b);
        let base = way.cost;
        for (const spot of SPOTS) base += off[way.at[spot]][spot];
        for (let i = 0; i < n; i++) {
          mins[i] = way.mins[i];
          isOn[i] = false;
        }
        for (const i of way.at) {
          mins[i] += lengths[t];
          isOn[i] = true;
        }
        const sat = benched.map((i) => t - (ago ? way.since[i] : Math.max(0, way.since[i])) + 1);
        const long = sat.map(longSit);
        // Whoever stays on: this shift would be their (t - since + 1)th.
        const stay = way.at.map((i) => longStay(t - way.since[i] + 1));
        const waiting = long.reduce((a: number, b) => a + b, 0) + stay.reduce((a: number, b) => a + b, 0);
        for (const set of sets) {
          let step = base + waiting + (most - set.length) * 4;
          for (const spot of set) {
            step += (usual.indexOf(spot) < set.length ? 0 : 0.5) + (t - way.since[way.at[spot]] < 2 ? 0.3 : 0);
            step -= off[way.at[spot]][spot] + stay[spot];
          }
          if (set.includes(0) && set.includes(1)) step += 2;
          if (set.includes(3) && set.includes(4)) step += 2;
          for (const ins of fills(set, benched, way, t === 1 ? due.filter((i) => home[i] < 0) : [])) {
            let cost = step;
            if (t === 1) for (const i of due) if (!ins.includes(i)) cost += 100;
            for (let k = 0; k < set.length; k++) {
              const [out, inn] = [way.at[set[k]], ins[k]];
              mins[out] -= lengths[t];
              mins[inn] += lengths[t];
              isOn[out] = false;
              isOn[inn] = true;
              cost += off[inn][set[k]] - long[benched.indexOf(inn)];
            }
            // Over the cap on sitting in a row: this way only if nothing else is left.
            // Past the team's limit counts toward the whole way; past a tighter cap only here.
            let over = 0;
            let past = 0;
            if (cap < Infinity) {
              for (let j = 0; j < benched.length; j++) {
                if (ins.includes(benched[j])) continue;
                if (sat[j] > cap) over += sat[j] - cap;
                if (sat[j] > limit) past += sat[j] - limit;
              }
            }
            options.push({ way, set, ins, cost, past, rank: (minutesOnly ? 0 : cost) + uneven(t) * smooth + strain(t, aim) + (way.over + over) * 1000 });
            for (let k = 0; k < set.length; k++) {
              const [out, inn] = [way.at[set[k]], ins[k]];
              mins[out] += lengths[t];
              mins[inn] -= lengths[t];
              isOn[out] = true;
              isOn[inn] = false;
            }
          }
        }
      }
      options.sort((a, b) => a.rank - b.rank);
      const seen = new Set<string>();
      const next: Way[] = [];
      for (const { way, set, ins, cost, past } of options) {
        const w: Way = { at: [...way.at], mins: [...way.mins], changed: [...way.changed], since: [...way.since], cost, over: way.over + past, from: way };
        set.forEach((spot, k) => {
          w.since[w.at[spot]] = t;
          w.since[ins[k]] = t;
          w.changed[spot] = t;
          w.at[spot] = ins[k];
        });
        for (const i of w.at) w.mins[i] += lengths[t];
        const same = shape(w.at, w.mins);
        if (seen.has(same)) continue;
        seen.add(same);
        next.push(w);
        if (next.length >= keep) break;
      }
      ways = next;
    }
    return ways.reduce((best, w) => (better(w, best) ? w : best));
  };

  /** The most shifts in a row anyone sits in this way, from the start of the game. */
  const longestSit = (w: Way) => {
    const fives: number[][] = [];
    for (let x: Way | null = w; x; x = x.from) fives.unshift(x.at);
    let most = 0;
    for (let i = 0; i < n; i++) {
      let run = 0;
      for (const five of fives) {
        run = five.includes(i) ? 0 : run + 1;
        if (run > most) most = run;
      }
    }
    return most;
  };

  /** Two ways that only differ by which spot (or which extra) is which go on the same from here: one is enough. */
  const shape = (at: number[], mins: number[]) => {
    const m = (i: number) => Math.round(mins[i] * 20);
    const here = SPOTS.map((spot) => {
      const own = owners[spot].map((i) => `${m(i)}${at[spot] === i ? "+" : at.includes(i) ? "*" : ""}${first[i] ? "f" : ""}`).join();
      const cover = owners[spot].includes(at[spot]) ? "" : home[at[spot]] < 0 ? `e${m(at[spot])}` : `o${m(at[spot])}`;
      return `${own}${cover}`;
    }).sort();
    return `${here.join("|")}/${extras.filter((i) => !at.includes(i)).map(m).sort((a, b) => a - b).join()}`;
  };

  /**
   * Who could go in at these spots, the likeliest few ways. For a starter it's always the bench player at that
   * spot; for the bench player, the starter again or an extra. A spot with nobody of its own on the bench is
   * covered by an extra or one of the first five. Someone
   * who hasn't played yet only goes in at their own spot (fewer than 10 here, they may cover others later).
   */
  const fills = (set: number[], benched: number[], way: Way, late: number[]): number[][] => {
    let list: { ins: number[]; score: number }[] = [{ ins: [], score: 0 }];
    for (const spot of set) {
      const own = benched.find((i) => home[i] === spot);
      let can = own !== undefined && first[way.at[spot]] ? [own, ...late] : benched.filter((i) => home[i] < 0 || (own === undefined ? first[i] : home[i] === spot));
      if (can.length === 0) can = benched.filter((i) => way.mins[i] > EPS || home[i] === spot);
      const next: typeof list = [];
      for (const x of list) for (const i of can) {
        if (!x.ins.includes(i)) next.push({ ins: [...x.ins, i], score: x.score + benched.indexOf(i) + off[i][spot] + (way.since[i] > way.since[way.at[spot]] ? 1 : 0) });
      }
      list = next.sort((a, b) => a.score - b.score).slice(0, 6);
    }
    return list.map((x) => x.ins);
  };

  // Everyone within a shift of each other: with shifts all as long, whole shifts; else around their share.
  const level = Math.floor(share / shift + EPS) * shift;
  const below: Aim = { low: share - shift, high: share + EPS };
  const even = Math.abs(share - level) < EPS;
  const exact: Aim = { low: level, high: even ? level : level + shift };
  const around: Aim = even ? { low: level, high: level + shift } : { low: share - shift / 2, high: share + shift / 2 };
  // A quick look first. If that's not even enough, look much further (and from a few sides: aiming a little low
  // sometimes finds what aiming right misses), but not for long where it's nowhere near. Mid-game only the
  // first two.
  // Two quick looks from the start of a game, since the better of the two also has shorter stretches.
  // Mid-game this runs while the coach is tapping, on a phone: two narrower looks only (about a tenth of a second
  // at worst on a Mac, and no less even at the end of a game in tries with players out and back).
  const wide = ago ? 20 : 40;
  let best = search(exact, wide, 0.6);
  const look = (aim: Aim, keep: number, smooth: number, cap = limit) => {
    const w = search(aim, keep, smooth, cap);
    if (better(w, best)) best = w;
  };
  const isUneven = () => spread(best) > EPS;
  if (!ago || isUneven()) look(around, wide, 0.6);
  if (!ago && isUneven()) {
    const [keep, smooth] = spread(best) >= shift * 2.5 ? [100, 0.6] : most === 1 ? [1000, 0.1] : [200, 0.3];
    if (most > 1) {
      longCost = LONG_LIGHT;
      for (const aim of [exact, around]) if (isUneven()) look(aim, 40, 0.6);
    }
    const deep = () => {
      minutesOnly = count = false;
      for (const aim of [around, below, exact]) if (isUneven()) look(aim, keep, smooth);
    };
    const minutes = (looks: [Aim, number, number][]) => {
      minutesOnly = true;
      count = most === 1;
      for (const [aim, wide, smooth] of looks) if (isUneven()) look(aim, wide, smooth);
    };
    if (most === 1) {
      deep();
      minutes([[around, 300, 0], [exact, 1000, 0], [around, 1000, 0], [exact, 1000, 0.1]]);
    } else {
      // More choices each sub, so a wide look takes longer: the short one that only counts minutes goes first.
      minutes([[exact, 100, 1], [around, 100, 1]]);
      deep();
      minutes([[exact, 400, 0.3]]);
    }
  }
  // The team's limit: where it can't be kept, as close as it gets is the limit, and minutes as even as they get
  // within that. Either way a tighter cap sometimes finds more even minutes than the limit itself: a look or two
  // (not mid-game, where the coach is tapping).
  if (limit < Infinity && !ago) {
    const sits = longestSit(best);
    if (sits > limit) {
      limit = sits;
      best = { ...best, over: 0 };
    }
    // (Even one under round and round: being pushed to change sooner sometimes lands on more even minutes.)
    for (let cap = limit - 1, tries = 0; cap >= Math.max(1, fairSit - 1) && tries < 2 && isUneven(); cap--, tries++) {
      for (const aim of [exact, around]) look(aim, wide, 0.6, cap);
    }
  }
  // Then, as even, nobody sitting longer in a row than needed: one shift less at a time, while a look finds it.
  // (Not mid-game: that runs while the coach is tapping.)
  if (!ago && most < n - 5) {
    const was = { minutesOnly, count };
    minutesOnly = count = false;
    for (let cap = longestSit(best) - 1; cap >= fairSit; cap--) {
      const w = search(exact, 60, 0.6, cap);
      if (!(w.over <= best.over && spread(w) <= spread(best) + EPS && longestSit(w) <= cap)) break;
      best = w;
      cap = longestSit(best);
    }
    ({ minutesOnly, count } = was);
  }
  const plan: string[][] = [];
  for (let w: Way | null = best; w; w = w.from) plan.unshift(w.at.map((i) => ids[i]));
  return plan;
}

/** The sets of spots that can change: `most` of them, or one fewer. */
function subsets(most: number): number[][] {
  const all: number[][] = [];
  for (let mask = 1; mask < 32; mask++) {
    const set = USUAL.filter((spot) => mask & (1 << spot));
    if (set.length === most || (set.length === most - 1 && set.length > 0)) all.push(set);
  }
  return all.sort((a, b) => b.length - a.length);
}
