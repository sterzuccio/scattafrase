-- 0008_content_changes: content editor change log.
-- Applied once by the migration runner inside a transaction (no PRAGMA or
-- transaction control here).
--
-- One row per successful editor write (create, update, delete, import,
-- restore): when, what, which id, the backup taken before it and who acted
-- (`local`: server machine without a password; `session`: editor session).
-- Metadata only: never the text of a phrase, solution or hint. The content
-- itself stays in the JSON files of the data directory.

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
