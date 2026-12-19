-- A basketball team's season follow link (one link for every game).
-- See lib/db/src/schema/season_watch_links.ts. Purely additive: a new
-- table, nothing existing changes. Safe to re-run.
CREATE TABLE IF NOT EXISTS season_watch_links (
  user_id text PRIMARY KEY,
  token text NOT NULL,
  show_names boolean NOT NULL DEFAULT false,
  hidden_game_ids integer[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The name Drizzle gives it, so `db push` sees nothing to change.
  CONSTRAINT season_watch_links_token_unique UNIQUE (token)
);
