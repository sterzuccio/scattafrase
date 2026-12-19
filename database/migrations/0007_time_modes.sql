-- 0007_time_modes: Flash, Flash Progressive and Timed persistence.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here).
--
-- Flash / Flash Progressive: the phase of the
-- manche (open, flashing, awaiting_judgement, round_ended; NULL for rounds of
-- other modes), the flash counter (Flash: flashes shown; Flash Progressive:
-- current step), the server-selected letter tiles (replayed set or cumulative
-- step order), the flash seconds, the fixed Flash prize, the progressive
-- steps and the players locked out by ERRATA until the next flash/step. The
-- flash window uses the 0003 timer columns (timer_ends_at_ms while flashing);
-- the answering player is rounds.current_player_id, the winner
-- rounds.winner_player_id.
--
-- Timed: the phase of the run (ready, running,
-- awaiting_judgement, round_ended), the rules + phrase filter of the manche,
-- the 1-based index of the current phrase, the next automatic reveal (running)
-- or its frozen remainder (awaiting judgement), the server time the run
-- started (timed_started_at_ms: NULL until AVVIA TEMPO: Board and Player get no phrase,
-- structure or category before it). tick_revision is the game revision produced by the
-- latest autonomous server tick (flash window end, automatic reveal) and
-- tick_base_revision the revision before the uninterrupted chain of ticks
-- ending there: a Player buzz, answer or skip seen at a revision followed
-- only by such ticks is not refused as stale; both
-- are NULL until the first tick. The overall clock uses the
-- 0003 timer columns (running = timer_ends_at_ms, frozen = timer_remaining_ms);
-- the runner is rounds.current_player_id. The phrases already played in the
-- run are in round_phrases (server only: the projections expose the text of
-- solved phrases only).
--
-- Rounds of these modes started before this migration (answered ENGINE_PENDING) are
-- backfilled at the end of this migration.

ALTER TABLE rounds ADD COLUMN flash_phase TEXT CHECK (flash_phase IS NULL OR flash_phase IN ('open', 'flashing', 'awaiting_judgement', 'round_ended'));
ALTER TABLE rounds ADD COLUMN flash_count INTEGER NOT NULL DEFAULT 0 CHECK (flash_count >= 0);
ALTER TABLE rounds ADD COLUMN flash_tiles_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flash_tiles_json));
ALTER TABLE rounds ADD COLUMN flash_seconds INTEGER CHECK (flash_seconds IS NULL OR (flash_seconds >= 1 AND flash_seconds <= 15));
ALTER TABLE rounds ADD COLUMN flash_prize INTEGER CHECK (flash_prize IS NULL OR (flash_prize >= 0 AND flash_prize <= 100000));
ALTER TABLE rounds ADD COLUMN flash_steps_json TEXT CHECK (flash_steps_json IS NULL OR json_valid(flash_steps_json));
ALTER TABLE rounds ADD COLUMN flash_lockouts_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flash_lockouts_json));
ALTER TABLE rounds ADD COLUMN timed_phase TEXT CHECK (timed_phase IS NULL OR timed_phase IN ('ready', 'running', 'awaiting_judgement', 'round_ended'));
ALTER TABLE rounds ADD COLUMN timed_config_json TEXT CHECK (timed_config_json IS NULL OR json_valid(timed_config_json));
ALTER TABLE rounds ADD COLUMN timed_phrase_index INTEGER NOT NULL DEFAULT 0 CHECK (timed_phrase_index >= 0);
ALTER TABLE rounds ADD COLUMN timed_next_reveal_at_ms INTEGER;
ALTER TABLE rounds ADD COLUMN timed_reveal_remaining_ms INTEGER CHECK (timed_reveal_remaining_ms IS NULL OR timed_reveal_remaining_ms >= 0);
ALTER TABLE rounds ADD COLUMN tick_base_revision INTEGER CHECK (tick_base_revision IS NULL OR tick_base_revision >= 0);
ALTER TABLE rounds ADD COLUMN tick_revision INTEGER CHECK (tick_revision IS NULL OR tick_revision >= 0);
ALTER TABLE rounds ADD COLUMN timed_started_at_ms INTEGER;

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

-- Flash rounds started before this migration: an active one is open (nobody
-- answering, no timer, default seconds/prize/steps; its tiles are selected
-- at the first flash); an ended one is marked ended.
UPDATE rounds
  SET flash_phase = CASE WHEN status = 'active' THEN 'open' ELSE 'round_ended' END,
      flash_seconds = 3,
      flash_prize = CASE WHEN mode_id = 'flash' THEN 1000 ELSE NULL END,
      flash_steps_json = CASE WHEN mode_id = 'flash_progressive' THEN '[{"tiles":3,"prize":5000},{"tiles":2,"prize":3000},{"tiles":1,"prize":1500}]' ELSE NULL END,
      current_player_id = CASE WHEN status = 'active' THEN NULL ELSE current_player_id END,
      timer_duration_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_duration_ms END,
      timer_ends_at_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_ends_at_ms END,
      timer_remaining_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_remaining_ms END
  WHERE mode_id IN ('flash', 'flash_progressive');

-- Timed rounds started before this migration: the run is ready (clock not started,
-- current player = runner) with the default rules and the phrase filter of
-- the audited round start; an ended one is marked ended.
UPDATE rounds
  SET timed_phase = CASE WHEN status = 'active' THEN 'ready' ELSE 'round_ended' END,
      timed_phrase_index = 1,
      timed_config_json = json_object(
        'durationSeconds', 90, 'phraseLimit', 5, 'revealSeconds', 5, 'points', 1000, 'bonusSeconds', 0,
        'wrongPenaltySeconds', 5, 'skipAllowed', json('true'), 'skipPenaltySeconds', 5,
        'language', (SELECT json_extract(a.payload_json, '$.language') FROM actions a
                     WHERE a.round_id = rounds.id AND a.action_type IN ('game:start', 'round:start') ORDER BY a.rowid LIMIT 1),
        'difficulty', (SELECT json_extract(a.payload_json, '$.difficulty') FROM actions a
                       WHERE a.round_id = rounds.id AND a.action_type IN ('game:start', 'round:start') ORDER BY a.rowid LIMIT 1),
        'tag', (SELECT json_extract(a.payload_json, '$.tag') FROM actions a
                WHERE a.round_id = rounds.id AND a.action_type IN ('game:start', 'round:start') ORDER BY a.rowid LIMIT 1),
        'allowRepeat', json(CASE WHEN (SELECT json_extract(a.payload_json, '$.allowRepeat') FROM actions a
                                       WHERE a.round_id = rounds.id AND a.action_type IN ('game:start', 'round:start') ORDER BY a.rowid LIMIT 1) = 1
                                 THEN 'true' ELSE 'false' END)
      ),
      timer_duration_ms = CASE WHEN status = 'active' THEN 90000 ELSE timer_duration_ms END,
      timer_ends_at_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_ends_at_ms END,
      timer_remaining_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_remaining_ms END
  WHERE mode_id = 'timed';
