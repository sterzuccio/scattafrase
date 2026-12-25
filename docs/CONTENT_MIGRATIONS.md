# Content migrations (2.3)

The 2.3 content model needs **no migration step and writes no content at
startup** (the only file written at the first start is the installation record
`.editor/notices.json`, see below). Existing data directories are read through the overlay rules
(`docs/CONTENT_ARCHITECTURE.md`); files are rewritten only by an explicit
editor operation, which always takes a backup first.

| Starting point | What is on disk | Result with 2.3 |
|---|---|---|
| Fresh installation | nothing | 7,300 official records playable; no content is copied into the data directory |
| 1.x / 2.0 RC2 (editor used) | `phrases/it/*.json` copies of the bundled IT files, `.editor/meta.json` with `managed.phrases` | Untouched copies become official (follow updates); customized records stay `modified`; disabled records stay disabled; deleted official ids stay hidden; personal records stay personal (Classic) |
| Development builds before 2.3.0-rc.1 | as RC2, copies possibly of an earlier IT version | Copies equal to an earlier shipped version follow the current one; customizations keep the owner's text with `updateAvailable` |
| V1-R2 EN/ES/FR/DE imported by hand | `phrases/<lang>/<difficulty>.json` with R2 records | R2 versions listed in `LINEAGE.json` follow V1-R3; the three EN ids retired in R3 (`sf-en-135da8287797a4`, `sf-en-50d0f8a388e0ad`, `sf-en-ec598cd8f2e7cd`) are shown as retired-official and never drawn (their replacements are official); "keep as personal" keeps one as a personal record |
| V1-R3 imported by hand | identical copies | Official records (nothing duplicated) |
| Junior | never shipped before 2.3 | No migration; the three Junior legacy alerts are R2 additions kept in R3 with unchanged text |

The legacy `managed.phrases` flag is ignored for phrases (the official layer is
always present); `managed.wheels` keeps its meaning. Wheels, game history,
evening plans and backups are never touched by loading.

## Information notice after an upgrade

At the first start of 2.3 on a data directory that already held data (a
database, phrases, wheels, backups or editor sidecars), the Host lobby shows a
short notice, once: new official catalogs are available, personal content is
kept, a catalog can be disabled in Content → Catalogs, Junior and Family are an
explicit choice and Italian only. A new installation never shows it. The state
lives in `.editor/notices.json` (never in content files, never sent anywhere);
it is created at the first start and later starts and upgrades keep it. The
notice is served only to the Host session (`GET/POST /api/session/notice`),
can be closed with the button, the close icon or Escape, and never blocks the
lobby.

## Going back to an earlier version

Until the 2.3 editor or importer writes to the data directory, an earlier
release reads it exactly as before. After the first edit or import, the data
directory holds only local changes and personal records: a 2.0 release, which
treats the data directory as the only source of phrases, would then show only
those records. To go back, restore a backup taken before the upgrade (Backups
tab, or a copy of the data directory).

### Safe procedure

A direct downgrade is not supported: an earlier release may not understand
data written by a later one. Going back always goes through a backup:

1. Before upgrading, take a full data backup with the server stopped
   (`docs/OPERATIONS.md`, backup command); keep the archive and its `.sha256`.
2. To go back, stop 2.3 and take one more full backup (it holds what was done
   with 2.3: personal records, classifications, disabled catalogs and
   customizations are part of it).
3. Install the earlier release and restore the backup of step 1 with that
   release's restore command. The restore verifies the checksums, the database
   integrity and the schema; it refuses a backup of a newer schema and changes
   nothing when it fails.
4. Records created with 2.3 can be brought back into the earlier release by
   exporting them from 2.3 before step 2 and importing them afterwards
   (classifications and catalog choices have no meaning there).

A full data backup taken with 2.3 contains `phrases/`, `wheels/`, `games/`,
`presets/`, the editor sidecars (`.editor/meta.json`, `classification.json`,
`overrides.json`), the content backups and the database (games, sessions,
history, saved plans). Restoring it on 2.3 brings every one of them back.

Do not run a 2.0 release and a 2.3 release on the same data directory at the
same time. The 2.3 server keeps the lock file touched every 5 seconds so that an
earlier release recognizes it as in use, but a mixed deployment remains
unsupported.

## Verification

- `tests/integration/content-migration.test.ts`: fixtures built from the public
  catalogs with a test-local lineage (no private register data), digests of the
  whole data directory before/after loading.
- `tests/integration/content-migration-matrix.test.ts`: every starting point
  above plus custom configurations, disabled catalogs and an editor backup
  restore, each opened twice (second start identical, no file written).
- `tests/integration/upgrade-backup-restore.test.ts`: a full backup of a 2.0
  data directory restored on 2.3 and a 2.3 backup restored on 2.3, compared
  table by table and file by file; damaged backups refused without changes.
- `tests/integration/upgrade-notice.test.ts`, `catalog-integrity.test.ts`.
- `tests/integration/content-overlay.test.ts`, `content-import.test.ts`.
- `node scripts/content/catalogs.mjs verify`: digests, counts, lineage and
  category registry.
