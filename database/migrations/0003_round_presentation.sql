-- 0003_round_presentation: round state read by the Board projection.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here). Mutations of these columns arrive with the
-- phases that own them (Host control plane, game engines).
--
-- rounds.phrase_text is a server-only snapshot of the solution: role
-- projections never copy it. Revealed tiles are code point indexes into the
-- normalized phrase text, so a letter call and a single-tile reveal share one
-- representation.

ALTER TABLE games ADD COLUMN current_round_id TEXT REFERENCES rounds(id) ON DELETE SET NULL;
ALTER TABLE games ADD COLUMN planned_rounds INTEGER CHECK (planned_rounds IS NULL OR planned_rounds >= 1);

ALTER TABLE rounds ADD COLUMN phrase_text TEXT;
ALTER TABLE rounds ADD COLUMN category TEXT;
ALTER TABLE rounds ADD COLUMN hints_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(hints_json));
ALTER TABLE rounds ADD COLUMN selected_hint_id TEXT;
ALTER TABLE rounds ADD COLUMN current_player_id TEXT REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE rounds ADD COLUMN revealed_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(revealed_json));
ALTER TABLE rounds ADD COLUMN used_letters TEXT NOT NULL DEFAULT '';
ALTER TABLE rounds ADD COLUMN timer_duration_ms INTEGER CHECK (timer_duration_ms IS NULL OR timer_duration_ms > 0);
ALTER TABLE rounds ADD COLUMN timer_ends_at_ms INTEGER;
ALTER TABLE rounds ADD COLUMN timer_remaining_ms INTEGER CHECK (timer_remaining_ms IS NULL OR timer_remaining_ms >= 0);
