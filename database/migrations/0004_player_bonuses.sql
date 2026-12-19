-- 0004_player_bonuses: bonus inventory read by the Player projection.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here). One row per player and bonus type; the bonus
-- types are the canonical bonus sectors of the wheel. Grants and uses are
-- written by the game engines.

CREATE TABLE player_bonuses (
  game_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  bonus_type TEXT NOT NULL CHECK (bonus_type IN ('joker', 'shield', 'free_vowel', 'double')),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (player_id, bonus_type),
  FOREIGN KEY (player_id, game_id) REFERENCES players(id, game_id) ON DELETE CASCADE
);

CREATE INDEX idx_player_bonuses_game ON player_bonuses(game_id);
