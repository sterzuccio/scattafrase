-- SQLite schema: reference snapshot of the complete schema after
-- every migration in database/migrations/ has been applied.
--
-- Runtime and CLI never execute this file: they apply the versioned migrations
-- (npm run db:migrate). tests/integration/db-schema.test.ts fails if this
-- snapshot and the migrations diverge. Update both together.
--
-- Connection settings applied by the server on every connection:
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- Owned by the migration runner (server/lib/db/migrations.ts).
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- 0001_baseline. Later ALTER TABLE ... ADD COLUMN statements append to these
-- definitions exactly as SQLite stores them: games.lobby_code (0002) after the
-- last baseline column with a leading comma, games.current_round_id and
-- games.planned_rounds (0003) after it, rounds.phrase_text ... timer_remaining_ms
-- (0003), rounds.wheel_json ... last_event_json (0005), rounds.reveal_phase ...
-- reveal_prize (0006) and rounds.flash_phase ... timed_started_at_ms (0007)
-- after rounds.ended_at, before the UNIQUE table constraint.

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'it',
  vowel_cost INTEGER NOT NULL DEFAULT 500 CHECK (vowel_cost >= 0),
  show_hints INTEGER NOT NULL DEFAULT 0 CHECK (show_hints IN (0,1)),
  created_at TEXT NOT NULL,
  ended_at TEXT
, lobby_code TEXT CHECK (lobby_code IS NULL OR (length(lobby_code) = 6 AND lobby_code NOT GLOB '*[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]*')),
  current_round_id TEXT REFERENCES rounds(id) ON DELETE SET NULL,
  planned_rounds INTEGER CHECK (planned_rounds IS NULL OR planned_rounds >= 1)
);

CREATE TABLE IF NOT EXISTS players (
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

CREATE TABLE IF NOT EXISTS rounds (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  mode_id TEXT NOT NULL,
  phrase_id TEXT,
  wheel_id TEXT,
  status TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  phrase_text TEXT,
  category TEXT,
  hints_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(hints_json)),
  selected_hint_id TEXT,
  current_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  revealed_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(revealed_json)),
  used_letters TEXT NOT NULL DEFAULT '',
  timer_duration_ms INTEGER CHECK (timer_duration_ms IS NULL OR timer_duration_ms > 0),
  timer_ends_at_ms INTEGER,
  timer_remaining_ms INTEGER CHECK (timer_remaining_ms IS NULL OR timer_remaining_ms >= 0),
  wheel_json TEXT CHECK (wheel_json IS NULL OR json_valid(wheel_json)),
  duplicate_rule TEXT NOT NULL DEFAULT 'perdi_turno' CHECK (duplicate_rule IN ('avviso', 'perdi_turno')),
  turn_phase TEXT NOT NULL DEFAULT 'awaiting_action' CHECK (turn_phase IN ('awaiting_action', 'awaiting_consonant', 'awaiting_judgement', 'joker_select_tile', 'round_ended')),
  double_armed INTEGER NOT NULL DEFAULT 0 CHECK (double_armed IN (0, 1)),
  pending_sector_id TEXT,
  pending_sector_index INTEGER CHECK (pending_sector_index IS NULL OR pending_sector_index >= 0),
  pending_sector_type TEXT CHECK (pending_sector_type IS NULL OR pending_sector_type IN ('money', 'jackpot')),
  pending_value INTEGER CHECK (pending_value IS NULL OR pending_value >= 0),
  pending_double INTEGER NOT NULL DEFAULT 0 CHECK (pending_double IN (0, 1)),
  winner_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  last_event_json TEXT CHECK (last_event_json IS NULL OR json_valid(last_event_json)),
  reveal_phase TEXT CHECK (reveal_phase IS NULL OR reveal_phase IN ('between_cycles', 'player_turn', 'awaiting_judgement', 'round_ended')),
  reveal_cycle INTEGER NOT NULL DEFAULT 0 CHECK (reveal_cycle >= 0),
  reveal_turn_seconds INTEGER CHECK (reveal_turn_seconds IS NULL OR (reveal_turn_seconds >= 1 AND reveal_turn_seconds <= 600)),
  reveal_queue_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(reveal_queue_json)),
  reveal_queue_pos INTEGER NOT NULL DEFAULT 0 CHECK (reveal_queue_pos >= 0),
  reveal_prize INTEGER CHECK (reveal_prize IS NULL OR (reveal_prize >= 0 AND reveal_prize <= 100000)),
  flash_phase TEXT CHECK (flash_phase IS NULL OR flash_phase IN ('open', 'flashing', 'awaiting_judgement', 'round_ended')),
  flash_count INTEGER NOT NULL DEFAULT 0 CHECK (flash_count >= 0),
  flash_tiles_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flash_tiles_json)),
  flash_seconds INTEGER CHECK (flash_seconds IS NULL OR (flash_seconds >= 1 AND flash_seconds <= 15)),
  flash_prize INTEGER CHECK (flash_prize IS NULL OR (flash_prize >= 0 AND flash_prize <= 100000)),
  flash_steps_json TEXT CHECK (flash_steps_json IS NULL OR json_valid(flash_steps_json)),
  flash_lockouts_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flash_lockouts_json)),
  timed_phase TEXT CHECK (timed_phase IS NULL OR timed_phase IN ('ready', 'running', 'awaiting_judgement', 'round_ended')),
  timed_config_json TEXT CHECK (timed_config_json IS NULL OR json_valid(timed_config_json)),
  timed_phrase_index INTEGER NOT NULL DEFAULT 0 CHECK (timed_phrase_index >= 0),
  timed_next_reveal_at_ms INTEGER,
  timed_reveal_remaining_ms INTEGER CHECK (timed_reveal_remaining_ms IS NULL OR timed_reveal_remaining_ms >= 0),
  tick_base_revision INTEGER CHECK (tick_base_revision IS NULL OR tick_base_revision >= 0),
  tick_revision INTEGER CHECK (tick_revision IS NULL OR tick_revision >= 0),
  timed_started_at_ms INTEGER,
  phrase_language TEXT,
  sources_json TEXT CHECK (sources_json IS NULL OR json_valid(sources_json)),
  UNIQUE(game_id, ordinal)
);

CREATE TABLE IF NOT EXISTS phrase_usage (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  phrase_id TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  first_used_at TEXT,
  last_used_at TEXT,
  PRIMARY KEY(game_id, phrase_id)
);

CREATE TABLE IF NOT EXISTS hint_usage (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  phrase_id TEXT NOT NULL,
  hint_id TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  first_used_at TEXT,
  last_used_at TEXT,
  PRIMARY KEY(game_id, phrase_id, hint_id)
);

CREATE TABLE IF NOT EXISTS actions (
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

CREATE INDEX IF NOT EXISTS idx_actions_game_created ON actions(game_id, created_at);
CREATE INDEX IF NOT EXISTS idx_phrase_usage_phrase ON phrase_usage(phrase_id);
CREATE INDEX IF NOT EXISTS idx_hint_usage_phrase_hint ON hint_usage(phrase_id, hint_id);

-- 0002_lobby_sessions

CREATE UNIQUE INDEX IF NOT EXISTS idx_games_open_lobby_code ON games(lobby_code)
  WHERE lobby_code IS NOT NULL AND ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_players_id_game ON players(id, game_id);

CREATE TABLE IF NOT EXISTS host_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS player_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (player_id, game_id) REFERENCES players(id, game_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_host_sessions_game ON host_sessions(game_id);
CREATE INDEX IF NOT EXISTS idx_player_sessions_player ON player_sessions(player_id);

-- 0004_player_bonuses, rebuilt by 0005_classic_engine with a generic bonus id
-- format (registry membership is checked by the application).

CREATE TABLE IF NOT EXISTS player_bonuses (
  game_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (player_id, bonus_type),
  FOREIGN KEY (player_id, game_id) REFERENCES players(id, game_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_player_bonuses_game ON player_bonuses(game_id);

-- 0005_classic_engine: per-round active bonus set and bonus-sector instances
-- already awarded in the round (one award per instance and round).

CREATE TABLE IF NOT EXISTS round_active_bonuses (
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  PRIMARY KEY (round_id, bonus_type)
);

CREATE TABLE IF NOT EXISTS round_bonus_awards (
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  sector_id TEXT NOT NULL,
  bonus_type TEXT NOT NULL CHECK (length(bonus_type) BETWEEN 1 AND 32 AND bonus_type GLOB '[a-z]*' AND bonus_type NOT GLOB '*[^a-z0-9_]*'),
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  awarded_at TEXT NOT NULL,
  PRIMARY KEY (round_id, sector_id)
);

-- 0007_time_modes: phrases already played in a Timed run (server only; the
-- projections expose the text of solved phrases only).

CREATE TABLE IF NOT EXISTS round_phrases (
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  phrase_id TEXT,
  phrase_text TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('solved', 'skipped', 'unsolved')),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  ended_at TEXT NOT NULL,
  PRIMARY KEY (round_id, seq)
);

-- 0008_content_changes: content editor change log,
-- metadata only (never phrase, solution or hint text).

CREATE TABLE IF NOT EXISTS content_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('phrase:create', 'phrase:update', 'phrase:delete', 'wheel:create', 'wheel:update', 'wheel:delete', 'content:import', 'content:restore')),
  kind TEXT NOT NULL CHECK (kind IN ('phrase', 'wheel', 'content')),
  item_id TEXT CHECK (item_id IS NULL OR length(item_id) BETWEEN 1 AND 200),
  backup_id TEXT NOT NULL CHECK (length(backup_id) BETWEEN 1 AND 64),
  actor TEXT NOT NULL CHECK (actor IN ('local', 'session')),
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json))
);

CREATE INDEX IF NOT EXISTS idx_content_changes_at ON content_changes(at);

-- Optional controls scoped to one round. New rounds always start closed.
CREATE TABLE IF NOT EXISTS round_controls (
  round_id TEXT PRIMARY KEY REFERENCES rounds(id) ON DELETE CASCADE,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
  remaining_ms INTEGER CHECK (remaining_ms IS NULL OR remaining_ms > 0),
  reveal_ms INTEGER CHECK (reveal_ms IS NULL OR reveal_ms > 0),
  admissions INTEGER NOT NULL DEFAULT 0 CHECK (admissions IN (0,1)),
  CHECK (paused + admissions <= 1)
);

-- One persistent automatic director per opted-in game.
CREATE TABLE IF NOT EXISTS automatic_games (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  config_json TEXT NOT NULL,
  stage TEXT,
  due_ms INTEGER,
  suspended_ms INTEGER,
  saved_at_ms INTEGER
);

-- The collection follows the Host to the next game of the same series.
CREATE TABLE IF NOT EXISTS host_plans (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  plans_json TEXT NOT NULL
);
