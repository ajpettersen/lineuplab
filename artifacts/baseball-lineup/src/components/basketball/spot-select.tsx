import { SPOT_CODES, type CourtSpot } from "@/lib/basketball-rotation";

/** A player's spot on the floor; pick another to move them (whoever has it takes theirs). */
export function SpotSelect({ spot, name, onChange, className = "" }: { spot: CourtSpot; name: string; onChange: (spot: CourtSpot) => void; className?: string }) {
  return (
    <select
      value={spot}
      onChange={(e) => onChange(Number(e.target.value) as CourtSpot)}
      aria-label={`${name}'s spot on the floor`}
      className={`h-10 w-[4.75rem] shrink-0 cursor-pointer rounded-md border-2 border-primary/40 bg-background pl-1 text-base font-bold text-foreground ${className}`}
    >
      {([1, 2, 3, 4, 5] as CourtSpot[]).map((s) => (
        <option key={s} value={s}>{s} {SPOT_CODES[s]}</option>
      ))}
    </select>
  );
}
