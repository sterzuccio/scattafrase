-- Optional controls scoped to one round. New rounds always start closed.
CREATE TABLE IF NOT EXISTS round_controls (
  round_id TEXT PRIMARY KEY REFERENCES rounds(id) ON DELETE CASCADE,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
  remaining_ms INTEGER CHECK (remaining_ms IS NULL OR remaining_ms > 0),
  reveal_ms INTEGER CHECK (reveal_ms IS NULL OR reveal_ms > 0),
  admissions INTEGER NOT NULL DEFAULT 0 CHECK (admissions IN (0,1)),
  CHECK (paused + admissions <= 1)
);
