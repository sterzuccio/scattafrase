-- The collection follows the Host to the next game of the same series.
CREATE TABLE IF NOT EXISTS host_plans (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  plans_json TEXT NOT NULL
);
