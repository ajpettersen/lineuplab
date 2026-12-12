// Local testing only: the plan section against the real lock helpers, with a
// made-up team and no server. Open /dev/plan-harness.html?periods=2|4&n=9 on
// the dev server. Not part of the app or its build.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/index.css";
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
  settings: { halfMinutes: quarters ? 8 : 20, shiftMinutes: quarters ? 2 : 2.5, guardSpots: 2, frontSpots: 3, flexShifts: 1, subSize: 2, periods: quarters ? 4 : 2, groupLayout: "guards-front", flexMinutes: null },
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
      <PlanSection input={input} rules={rules} nameOf={nameOf} onChange={(next, patch) => { setInput(next); setSaved(JSON.stringify(lineupPatch(patch))); }} />
      <pre data-testid="patch" className="mt-4 whitespace-pre-wrap break-all text-[10px] text-muted-foreground">{saved}</pre>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
