CREATE TABLE IF NOT EXISTS poker_state (
  id integer PRIMARY KEY CHECK (id = 1),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  state jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO poker_state (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Every accepted snapshot is retained, including the original import.
CREATE TABLE IF NOT EXISTS poker_revisions (
  revision integer PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  source text NOT NULL CHECK (source IN ('app', 'import')),
  state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
