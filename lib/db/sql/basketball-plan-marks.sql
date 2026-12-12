-- The coach's marks on a basketball game's shift plan: locked shifts, players
-- placed by hand, and whether the plan is the coach's own or the app's.
-- See lib/db/src/schema/basketball_rotation.ts (BasketballPlanMarks) and
-- artifacts/baseball-lineup/src/lib/basketball-locks.ts.
-- Additive and safe to re-run. Apply it BEFORE deploying the code that reads it:
-- older code never names this column, so it keeps working once it exists;
-- newer code without the column fails on every basketball lineup read and save.
ALTER TABLE basketball_game_lineups
  ADD COLUMN IF NOT EXISTS plan_marks jsonb;
