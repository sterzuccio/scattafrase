-- One persistent automatic director per opted-in game.
CREATE TABLE IF NOT EXISTS automatic_games (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  config_json TEXT NOT NULL,
  stage TEXT,
  due_ms INTEGER,
  suspended_ms INTEGER,
  saved_at_ms INTEGER
);
