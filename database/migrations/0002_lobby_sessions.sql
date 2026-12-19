-- 0002_lobby_sessions: lobby code and persistent Host/Player sessions.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here). Session tokens are never stored: only their
-- SHA-256 hex digest (64 characters).

-- Public lobby code: 6 characters from the alphabet
-- without 0 O 1 I L; unique among games that have not ended.
ALTER TABLE games ADD COLUMN lobby_code TEXT
  CHECK (lobby_code IS NULL OR (length(lobby_code) = 6 AND lobby_code NOT GLOB '*[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]*'));

CREATE UNIQUE INDEX idx_games_open_lobby_code ON games(lobby_code)
  WHERE lobby_code IS NOT NULL AND ended_at IS NULL;

-- Parent key for the composite foreign key below: a player session always
-- belongs to the same game as its player.
CREATE UNIQUE INDEX idx_players_id_game ON players(id, game_id);

CREATE TABLE host_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE player_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (player_id, game_id) REFERENCES players(id, game_id) ON DELETE CASCADE
);

CREATE INDEX idx_host_sessions_game ON host_sessions(game_id);
CREATE INDEX idx_player_sessions_player ON player_sessions(player_id);
