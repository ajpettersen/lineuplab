import { Fragment, useLayoutEffect, useRef } from "react";
import { fitSheet } from "@/components/basketball/game-sheet-fit";
import {
  periodName,
  formatMinutes,
  SPOT_CODES,
  type BasketballPlayer,
  type CourtSpot,
  type RotationResult,
  type RotationRow,
} from "@/lib/basketball-rotation";

const SPOTS: CourtSpot[] = [1, 2, 3, 4, 5];
/** "Vinnie V" never splits across lines. */
const keepTogether = (name: string) => name.replace(/ /g, "\u00a0");
const list = (names: string[]) => names.map(keepTogether).join(", ");

export interface GameSheetProps {
  title: string;
  result: RotationResult;
  players: BasketballPlayer[];
  /** Each non-flex shift's spot → player id (players who stay keep their spot). */
  spotsByShift: Map<number, Map<CourtSpot, string>>;
  halfMinutes: number;
  shiftMinutes: number;
  absentNames: string[];
  notes?: string | null;
}

/**
 * The printable bench sheet, read at arm's length during a game: one landscape
 * page with a row for each shift. The names in the 1–5 spots are the big thing;
 * whoever just came in is boxed, and the bench starts with who comes out (bold).
 * game-sheet-fit.ts sizes it to the page.
 */
export function GameSheetPrint({ title, result, players, spotsByShift, halfMinutes, shiftMinutes, absentNames, notes }: GameSheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fitSheet(ref.current);
  });

  const byId = new Map(players.map((p) => [p.id, p]));
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const rows = result.halves.flatMap((h) => h.rows);
  const firstFlex = rows.find((r) => r.flex);

  // Flex with nobody picked yet: who should go in.
  const suggestion = (() => {
    if (!firstFlex || firstFlex.pick) return null;
    const lastTwo = rows.filter((r) => !r.flex).slice(-2);
    const on = new Set(lastTwo.flatMap((r) => [...(spotsByShift.get(r.shift)?.values() ?? [])]));
    const satBoth = lastTwo.length === 2 ? result.minutes.filter((m) => !on.has(m.id)) : [];
    const lowest = result.minutes
      .filter((m) => !satBoth.includes(m))
      .sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name))
      .slice(0, Math.max(0, 5 - satBoth.length));
    return { satBoth: satBoth.map((m) => m.name).sort(), lowest: lowest.map((m) => m.name) };
  })();

  // A whole new five doesn't need every box marked.
  const allNew = (row: RotationRow) => {
    const ids = [...(spotsByShift.get(row.shift)?.values() ?? [])];
    return row.shift > 0 && ids.length === 5 && ids.every((id) => row.in.includes(nameOf(id)));
  };
  const anyBoxed = rows.some((r) => (r.flex ? !!r.pick?.in.length : r.shift > 0 && r.in.length > 0 && !allNew(r)));

  const flexRow = (row: RotationRow) => (
    <tr key={row.shift} className="gs-row gs-flex">
      <td className="gs-clock">{row.clock}</td>
      {row.pick ? (
        <>
          <td colSpan={5} className="gs-five"><span>Closing five:</span>{" "}
            {row.pick.names.map((n, i) => (
              <Fragment key={n}>{i > 0 && ", "}<b className={row.pick!.in.includes(n) ? "gs-key" : undefined}>{keepTogether(n)}</b></Fragment>
            ))}
          </td>
          <td className="gs-bench">{row.pick.out.length > 0 && <strong>{list(row.pick.out)}</strong>}</td>
        </>
      ) : (
        <td colSpan={6} className="gs-five"><span>Flex:</span> {suggestion?.satBoth.length ? `${list(suggestion.satBoth)} + your pick` : "your pick"}</td>
      )}
    </tr>
  );

  const shiftRow = (row: RotationRow) => {
    const spots = spotsByShift.get(row.shift) ?? new Map<CourtSpot, string>();
    const out = row.shift === 0 ? [] : row.out;
    const sitting = row.bench.filter((n) => !out.includes(n));
    const whole = allNew(row);
    return (
      <tr key={row.shift} className="gs-row">
        <td className="gs-clock">
          {row.clock}
          {(whole || row.shift === 0) && <span className="gs-tag">{whole ? "All five" : "Start"}</span>}
        </td>
        {SPOTS.map((s) => {
          const id = spots.get(s);
          const name = id ? nameOf(id) : "";
          const isIn = !!id && row.shift > 0 && !whole && row.in.includes(name);
          return (
            <td key={s} className={`gs-spot ${isIn ? "gs-in" : ""}`}>
              <div className="gs-name">{name || "—"}</div>
            </td>
          );
        })}
        <td className="gs-bench">
          {out.length > 0 && <strong>{list(out)}</strong>}
          {out.length > 0 && sitting.length > 0 && ", "}
          {list(sitting)}
        </td>
      </tr>
    );
  };

  return (
    <div className="game-sheet" ref={ref}>
      <h2 className="game-sheet-title">{title}</h2>
      <p className="game-sheet-sub">
        {formatMinutes(halfMinutes)}-min {result.halves.length === 4 ? "quarters" : "halves"}, {formatMinutes(shiftMinutes)}-min shifts.
        {anyBoxed && <> <span className="gs-key">Boxed</span> = just came in.</>}
        {absentNames.length > 0 && <> <strong>Not here:</strong> {list(absentNames)}.</>}
      </p>

      <table className="game-sheet-table">
        <thead>
          <tr>
            <th className="gs-clock">Clock</th>
            {SPOTS.map((s) => <th key={s} className="gs-spot">{s} {SPOT_CODES[s]}</th>)}
            <th className="gs-bench">Bench (bold = coming out)</th>
          </tr>
        </thead>
        {result.halves.map((h) => (
          <tbody key={h.half}>
            <tr className="gs-period"><th colSpan={7}>{periodName(h.half, result.halves.length)}</th></tr>
            {h.rows.map((row) => (row.flex ? flexRow(row) : shiftRow(row)))}
          </tbody>
        ))}
      </table>

      <div className="game-sheet-foot">
        {notes?.trim() && <p><strong>Notes:</strong> {notes.trim()}</p>}
        {suggestion && suggestion.lowest.length > 0 && (
          <p>
            <strong>Flex:</strong> {suggestion.satBoth.length > 0 ? `${list(suggestion.satBoth)} sat the last two shifts. ` : ""}
            Fewest minutes {suggestion.satBoth.length > 0 ? "after that" : "so far"}: {list(suggestion.lowest)}.
          </p>
        )}
        {result.warnings.length > 0 && <p><strong>Check:</strong> {result.warnings.join(" ")}</p>}
        <p>
          <strong>Planned minutes{firstFlex ? " before flex" : ""}:</strong>{" "}
          {result.minutes.map((m) => keepTogether(`${m.name} ${formatMinutes(m.minutes)}`)).join(" · ")}
        </p>
      </div>
    </div>
  );
}
