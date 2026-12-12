// Local testing only: the plan section against the real lock helpers, with a
// made-up team and no server. Open /dev/plan-harness.html?periods=2|4&n=9 on
// the dev server. Also: sub=1..5, rule=1 (Avery and Emery never together),
// ro=1 (read-only coach), live=N (game in progress after N subs). Not part of
// the app or its build.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/index.css";
import { LivePlanSection } from "../src/components/basketball/live-plan-section";
import { makeSub, setClock, startClock, startState, stopClock, swapPlayers, takeOut, onCourtIds, bench, type LiveState } from "../src/lib/basketball-live";
import { PlanSection } from "../src/components/basketball/plan-section";
import { lineupPatch } from "../src/lib/basketball-locks";
import type { RotationInput } from "../src/lib/basketball-rotation";
import { DEFAULT_REBALANCE_RULES } from "../src/lib/basketball-rebalance";

const q = new URLSearchParams(location.search);
const quarters = q.get("periods") === "4";
const n = Number(q.get("n") ?? 9);
const NAMES = ["Avery", "Blake", "Casey", "Drew", "Emery", "Finley", "Gray", "Harper", "Indy", "Jules", "Kai", "Logan", "Morgan", "Noel"].slice(0, n);
const guards = Math.round(n * 0.45);
const players = NAMES.map((name, i) => ({ id: String(i + 1), name, role: i < guards ? "guard" : "front", big: i === n - 1, position: null }));
const start: RotationInput = {
  players,
  settings: { halfMinutes: quarters ? 8 : 20, shiftMinutes: quarters ? 2 : 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: Number(q.get("sub") ?? 2), periods: quarters ? 4 : 2, groupLayout: "guards-front", flexMinutes: null },
  order: players.map((p) => p.id),
  absentIds: [],
  pairing: { neverTogether: q.get("rule") ? [["1", "5"]] : [], atLeastOne: [] },
  customShifts: null,
} as unknown as RotationInput;
const rules = { ...DEFAULT_REBALANCE_RULES, neverTogether: q.get("rule") ? [["1", "5"]] : [] };
const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? id;

function Harness() {
  const [input, setInput] = useState(start);
  const [saved, setSaved] = useState("nothing yet");
  return (
    <div className="mx-auto max-w-4xl p-3">
      <PlanSection readOnly={q.get("ro") === "1"} input={input} rules={rules} nameOf={nameOf} onChange={(next, patch) => { setInput(next); setSaved(JSON.stringify(lineupPatch(patch))); }} />
      <pre data-testid="patch" className="mt-4 whitespace-pre-wrap break-all text-[10px] text-muted-foreground">{saved}</pre>
    </div>
  );
}

function liveStart(): LiveState {
  const T0 = 1_000_000;
  let s = stopClock(startClock(startState(start), T0), T0);
  // Each sub at its planned time: the clock is moved there first.
  for (let i = 0; i < Number(q.get("live")); i++) s = makeSub(setClock(s, T0, (start.settings.halfMinutes - (i + 1) * start.settings.shiftMinutes) * 60), T0);
  return s;
}
function LiveHarness() {
  const [state, setState] = useState(liveStart);
  const [said, setSaid] = useState("nothing yet");
  const T = 1_000_000;
  const mark = (s: LiveState) => JSON.stringify({ lockedShifts: s.lockedShifts ?? [], handMoves: s.handMoves ?? [], floor: onCourtIds(s).map(nameOf), out: s.outIds.map(nameOf), subsMade: s.subsMade });
  return (
    <div className="mx-auto max-w-4xl p-3">
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <button className="rounded border px-2 py-1" onClick={() => setState((s) => makeSub(s, T))}>test: Sub now</button>
        <button className="rounded border px-2 py-1" onClick={() => setState((s) => swapPlayers(s, T, onCourtIds(s)[0], bench(s)[0]))}>test: unplanned sub</button>
        <button className="rounded border px-2 py-1" onClick={() => setState((s) => takeOut(s, T, q.get("out") ?? "4"))}>test: player out</button>
      </div>
      <LivePlanSection readOnly={q.get("ro") === "1"} state={state} rules={rules} nameOf={nameOf} onChange={(change, describe) => { setState((s) => change(s, T)); setSaid(describe); }} />
      <pre data-testid="patch" className="mt-4 whitespace-pre-wrap break-all text-[10px] text-muted-foreground">{mark(state)}</pre>
      <pre data-testid="said" className="text-[10px] text-muted-foreground">{said}</pre>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(q.get("live") !== null ? <LiveHarness /> : <Harness />);
