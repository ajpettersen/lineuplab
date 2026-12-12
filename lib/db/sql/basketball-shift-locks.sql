-- Locked shifts on a basketball game's lineup. See lib/db/src/schema/basketball_rotation.ts
-- and artifacts/baseball-lineup/src/lib/basketball-locks.ts.
-- Additive and safe to re-run. Apply it BEFORE deploying the code that reads it:
-- older code never names this column, so it keeps working once it exists.
ALTER TABLE basketball_game_lineups
  ADD COLUMN IF NOT EXISTS locked_shifts integer[] NOT NULL DEFAULT '{}';
