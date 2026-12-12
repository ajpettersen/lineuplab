import { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { limitReport } from "@/lib/basketball-limits";
import type { RotationInput, RotationResult } from "@/lib/basketball-rotation";
import { rebalanceRules, type TeamRules } from "@/lib/basketball-setup";

/**
 * Says when the planned rotation breaks the team's own limits (Settings →
 * Rotation rules): who, by how much, and what would fix it. Advice only,
 * with nothing to press, and nothing at all when the plan keeps to them.
 * Screen only: it never prints.
 */
export function LimitWarning({ input, result, rules, className = "" }: {
  /** What the plan was built from (used to try fixes before suggesting them). */
  input: RotationInput;
  /** The plan as built from `input`. */
  result: RotationResult | null | undefined;
  rules: TeamRules | undefined;
  className?: string;
}) {
  const report = useMemo(
    () => (result ? limitReport(input, rebalanceRules(rules), result) : null),
    // `result` is rebuilt whenever `input` changes, so it stands in for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result, rules],
  );
  if (!report || report.breaks.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Rotation limits"
      data-testid="limit-warning"
      className={`flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 print:hidden ${className}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1 break-words">
        {report.breaks.map((b) => <p key={b.kind}>{b.text}</p>)}
        {report.advice && <p className="font-medium">{report.advice}</p>}
      </div>
    </div>
  );
}
