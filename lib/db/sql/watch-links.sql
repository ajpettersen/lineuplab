-- Public watch links and stream URLs. See lib/db/src/schema/games.ts.
-- Safe to re-run.
ALTER TABLE games
  ADD COLUMN IF NOT EXISTS watch_token text,
  ADD COLUMN IF NOT EXISTS watch_show_names boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stream_url text,
  ADD COLUMN IF NOT EXISTS stream_delay_seconds integer NOT NULL DEFAULT 20;

-- A token identifies exactly one game; only set rows take part.
CREATE UNIQUE INDEX IF NOT EXISTS games_watch_token_uidx
  ON games (watch_token) WHERE watch_token IS NOT NULL;

-- Optional code families type to open the watch page (scrypt hash).
ALTER TABLE games ADD COLUMN IF NOT EXISTS watch_code_hash text;

-- Which dugout we're in; set by the calendar sync where the feed says.
ALTER TABLE games ADD COLUMN IF NOT EXISTS home_away text;
