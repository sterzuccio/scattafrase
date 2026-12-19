-- 0001_baseline: canonical baseline schema imported from the v0.0.0-foundation
-- database/schema.sql. Applied once by the migration runner inside a transaction.
-- Connection PRAGMAs (foreign_keys, WAL) and the schema_migrations table are
-- owned by the runner, not by migration files.

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'it',
  vowel_cost INTEGER NOT NULL DEFAULT 500 CHECK (vowel_cost >= 0),
  show_hints INTEGER NOT NULL DEFAULT 0 CHECK (show_hints IN (0,1)),
  created_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  username_norm TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  eliminated INTEGER NOT NULL DEFAULT 0 CHECK (eliminated IN (0,1)),
  connected INTEGER NOT NULL DEFAULT 1 CHECK (connected IN (0,1)),
  score INTEGER NOT NULL DEFAULT 0,
  round_score INTEGER NOT NULL DEFAULT 0,
  turn_order INTEGER NOT NULL,
  joined_at TEXT NOT NULL,
  UNIQUE(game_id, username_norm)
);

CREATE TABLE rounds (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  mode_id TEXT NOT NULL,
  phrase_id TEXT,
  wheel_id TEXT,
  status TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  UNIQUE(game_id, ordinal)
);

CREATE TABLE phrase_usage (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  phrase_id TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  first_used_at TEXT,
  last_used_at TEXT,
  PRIMARY KEY(game_id, phrase_id)
);

CREATE TABLE hint_usage (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  phrase_id TEXT NOT NULL,
  hint_id TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  first_used_at TEXT,
  last_used_at TEXT,
  PRIMARY KEY(game_id, phrase_id, hint_id)
);

CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  round_id TEXT REFERENCES rounds(id) ON DELETE SET NULL,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  reversible INTEGER NOT NULL DEFAULT 0 CHECK (reversible IN (0,1)),
  undone_by_action_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_actions_game_created ON actions(game_id, created_at);
CREATE INDEX idx_phrase_usage_phrase ON phrase_usage(phrase_id);
CREATE INDEX idx_hint_usage_phrase_hint ON hint_usage(phrase_id, hint_id);
