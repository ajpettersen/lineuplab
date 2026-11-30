-- Live scoring event log. See lib/db/src/schema/game_events.ts.
-- Safe to re-run.
CREATE TABLE IF NOT EXISTS game_events (
  id serial PRIMARY KEY,
  game_id integer NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  seq integer NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_by_user_id text,
  client_event_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One event per slot per game: two devices can't both take seq 41.
CREATE UNIQUE INDEX IF NOT EXISTS game_events_game_id_seq_uidx
  ON game_events (game_id, seq);

-- A retried append from the same device is ignored rather than doubled.
CREATE UNIQUE INDEX IF NOT EXISTS game_events_client_event_uidx
  ON game_events (game_id, client_event_id);

CREATE INDEX IF NOT EXISTS game_events_game_id_idx ON game_events (game_id);
