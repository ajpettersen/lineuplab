-- AI cost by the hour, and the owner alerts already sent. See
-- lib/db/src/schema/ai_token_usage.ts and owner_alerts.ts.
-- Two new tables, nothing existing changes. Safe to re-run.
CREATE TABLE IF NOT EXISTS ai_token_usage (
  hour timestamptz NOT NULL,
  model text NOT NULL,
  calls integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  cached_input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  CONSTRAINT ai_token_usage_hour_model_pk PRIMARY KEY (hour, model)
);

CREATE TABLE IF NOT EXISTS owner_alerts (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS owner_alerts_kind_sent_idx ON owner_alerts (kind, sent_at);
