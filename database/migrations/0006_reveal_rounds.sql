-- 0006_reveal_rounds: Reveal Rounds ("Scopri e indovina") persistence.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here).
--
-- Critical state of a reveal round (never memory only): the phase
-- (between_cycles, player_turn, awaiting_judgement, round_ended; NULL for
-- rounds of other modes), the number of cycles started, the seconds chosen
-- for the current/last cycle (proposed again for the next one), the turn
-- order of the current cycle with the current position, and the fixed prize
-- of the manche. The per-player timer uses the
-- existing timer columns of 0003 (running = timer_ends_at_ms; frozen while a
-- player answers = timer_remaining_ms); the current
-- player is rounds.current_player_id and the winner rounds.winner_player_id.
-- Existing reveal_rounds rounds are backfilled at the end of this migration.

ALTER TABLE rounds ADD COLUMN reveal_phase TEXT CHECK (reveal_phase IS NULL OR reveal_phase IN ('between_cycles', 'player_turn', 'awaiting_judgement', 'round_ended'));
ALTER TABLE rounds ADD COLUMN reveal_cycle INTEGER NOT NULL DEFAULT 0 CHECK (reveal_cycle >= 0);
ALTER TABLE rounds ADD COLUMN reveal_turn_seconds INTEGER CHECK (reveal_turn_seconds IS NULL OR (reveal_turn_seconds >= 1 AND reveal_turn_seconds <= 600));
ALTER TABLE rounds ADD COLUMN reveal_queue_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(reveal_queue_json));
ALTER TABLE rounds ADD COLUMN reveal_queue_pos INTEGER NOT NULL DEFAULT 0 CHECK (reveal_queue_pos >= 0);
ALTER TABLE rounds ADD COLUMN reveal_prize INTEGER CHECK (reveal_prize IS NULL OR (reveal_prize >= 0 AND reveal_prize <= 100000));

-- Reveal rounds started before this migration (answered ENGINE_PENDING) become
-- playable: an active one waits for its first cycle with nobody in turn and
-- the default prize; an ended one is marked ended.
UPDATE rounds
  SET reveal_phase = CASE WHEN status = 'active' THEN 'between_cycles' ELSE 'round_ended' END,
      reveal_prize = 1000,
      current_player_id = CASE WHEN status = 'active' THEN NULL ELSE current_player_id END,
      timer_duration_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_duration_ms END,
      timer_ends_at_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_ends_at_ms END,
      timer_remaining_ms = CASE WHEN status = 'active' THEN NULL ELSE timer_remaining_ms END
  WHERE mode_id = 'reveal_rounds';
