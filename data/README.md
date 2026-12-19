# data/

Runtime directory of a **development checkout**. Everything here except this README is ignored by Git (user content, editor metadata, backups and databases can never be committed).

A **release installation** keeps the same layout in an external data directory instead (per-OS default or `--data-dir`, see `docs/INSTALL.md`), so the application folder can be replaced without touching user data.

- **Content JSON** (`phrases/<language>/<difficulty>.json`, `wheels/`, `games/`, `presets/`). The server loads phrases at startup from `phrases/<language>/<difficulty>.json` in the data directory; when the data directory has no valid phrase it falls back to the bundled `examples/phrases`. Invalid files/records are skipped and logged. Phrases, hints and wheels are edited from the **Contenuti** page (`/contenuti`): every save is validated, backed up, written atomically and reloaded without a restart (hand edits still need a restart). `npm run verify` validates any JSON placed here with the same schemas used for `examples/`.
- **SQLite database**: default location `data/scattafrase.sqlite` (configurable with `SCATTAFRASE_DATA_DIR` / `SCATTAFRASE_DB`). Database files (`*.sqlite`, `-wal`, `-shm`) are ignored by Git and must never be committed.

- **Content editor files**: `.editor/meta.json` (data directory managed by the editor, retired ids), `.editor/journal.json` (only while a write is being completed) and dot-prefixed temporary files; `backups/content/<id>/` holds the last 20 automatic content backups (phrases, wheels, editor metadata; never the database). `npm run verify` ignores them.

Usage counters are never written into content JSON: history lives in SQLite.

- **Operator files**: `config.env` (release installations: session secret and optional settings, created once with a generated secret, never overwritten, never included in backups), `backups/data/` (full data backups `scattafrase-data-<id>-<reason>.tar.gz` + `.sha256`: database snapshot, managed content, editor metadata and content backups; reason `manual`, `pre-migration` or `pre-restore`; the last 10 manual/pre-restore are kept, pre-migration backups are never deleted automatically), `.restore-in-progress` (only while a restore swaps files; the server refuses to start while it exists) and `.server.lock` (present only while a server owns the directory). See `docs/OPERATIONS.md`.
