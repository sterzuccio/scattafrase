-- 0005_classic_engine: Classic engine persistence.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here).
--
-- Turn state of the active round (critical state, never memory only):
-- turn_phase, the armed Double, the pending money/jackpot spin with the
-- concrete sector drawn by the server (and its committed Double), the Hidden
-- Used Letters duplicate rule, the winner, the wheel snapshot and the last
-- engine event (presentation only). Cross-column invariants (a pending spin
-- exists exactly in awaiting_consonant) are checked by the code that writes
-- them and by the read model.
--
-- Bonuses are generic (registry in shared/game/bonuses.ts):
-- the per-round active set and the concrete bonus-sector instances already
-- awarded in the round are rows keyed by registry id, never a column per
-- bonus. The PRIMARY KEY of round_bonus_awards makes a sector instance award
-- at most once per round. player_bonuses is rebuilt (SQLite cannot alter a
-- CHECK) with a generic id format instead of the four built-in ids; registry
-- membership is validated by the application.

ALTER TABLE rounds ADD COLUMN wheel_json TEXT CHECK (wheel_json IS NULL OR json_valid(wheel_json));
ALTER TABLE rounds ADD COLUMN duplicate_rule TEXT NOT NULL DEFAULT 'perdi_turno' CHECK (duplicate_rule IN ('avviso', 'perdi_turno'));
ALTER TABLE rounds ADD COLUMN turn_phase TEXT NOT NULL DEFAULT 'awaiting_action' CHECK (turn_phase IN ('awaiting_action', 'awaiting_consonant', 'awaiting_judgement', 'joker_select_tile', 'round_ended'));
ALTER TABLE rounds ADD COLUMN double_armed INTEGER NOT NULL DEFAULT 0 CHECK (double_armed IN (0, 1));
ALTER TABLE rounds ADD COLUMN pending_sector_id TEXT;
ALTER TABLE rounds ADD COLUMN pending_sector_index INTEGER CHECK (pending_sector_index IS NULL OR pending_sector_index >= 0);
ALTER TABLE rounds ADD COLUMN pending_sector_type TEXT CHECK (pending_sector_type IS NULL OR pending_sector_type IN ('money', 'jackpot'));
ALTER TABLE rounds ADD COLUMN pending_value INTEGER CHECK (pending_value IS NULL OR pending_value >= 0);
ALTER TABLE rounds ADD COLUMN pending_double INTEGER NOT NULL DEFAULT 0 CHECK (pending_double IN (0, 1));
ALTER TABLE rounds ADD COLUMN winner_player_id TEXT REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE rounds ADD COLUMN last_event_json TEXT CHECK (last_event_json IS NULL OR json_valid(last_event_json));

CREATE TABLE round_active_bonuses (
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  PRIMARY KEY (round_id, bonus_type)
);

CREATE TABLE round_bonus_awards (
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  sector_id TEXT NOT NULL,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  awarded_at TEXT NOT NULL,
  PRIMARY KEY (round_id, sector_id)
);

ALTER TABLE player_bonuses RENAME TO player_bonuses_0004;

CREATE TABLE player_bonuses (
  game_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (player_id, bonus_type),
  FOREIGN KEY (player_id, game_id) REFERENCES players(id, game_id) ON DELETE CASCADE
);

INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at)
  SELECT game_id, player_id, bonus_type, quantity, updated_at FROM player_bonuses_0004;

DROP TABLE player_bonuses_0004;

CREATE INDEX idx_player_bonuses_game ON player_bonuses(game_id);
