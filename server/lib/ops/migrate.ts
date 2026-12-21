import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock, type Clock } from '../../../shared/clock.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { applyMigrations, planMigrations, readAppliedMigrations, type Migration, type MigrationResult } from '../db/migrations.ts'
import { createDataBackup, RESTORE_MARKER_FILE, RestoreInProgressError, type CreatedBackup } from './data-backup.ts'

/**
 * Migrations with upgrade safety, shared by the
 * server startup and `npm run db:migrate`.
 *
 * A database that already existed and has pending migrations is backed up in
 * full (database snapshot and managed content) before the first migration
 * runs. If that backup fails nothing is migrated. A new, empty database has
 * nothing to protect and is created directly. Migrations stay forward-only:
 * going back means restoring this backup with the previous release.
 */

export class PreMigrationBackupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'PreMigrationBackupError'
  }
}

export type SafeMigrationResult = MigrationResult & { pending: Migration[]; backup: CreatedBackup | null }

export function migrateWithBackup(
  db: SqliteDatabase,
  options: {
    dataDir: string
    databasePath: string
    /** Whether the database file existed before it was opened. */
    databaseExisted: boolean
    migrations: Migration[]
    appVersion: string
    clock?: Clock
    /** Failure injection (tests only). */
    backup?: typeof createDataBackup
  }
): SafeMigrationResult {
  const clock = options.clock ?? systemClock
  // Never migrate a half-swapped data directory (an interrupted restore must be completed first).
  if (existsSync(join(options.dataDir, RESTORE_MARKER_FILE))) throw new RestoreInProgressError(options.dataDir)
  const applied = readAppliedMigrations(db)
  const pending = planMigrations(options.migrations, applied)
  let backup: CreatedBackup | null = null
  if (options.databaseExisted && applied.length > 0 && pending.length > 0) {
    try {
      backup = (options.backup ?? createDataBackup)({ dataDir: options.dataDir, databasePath: options.databasePath, db, reason: 'pre-migration', appVersion: options.appVersion, now: clock.now() })
    } catch (error) {
      throw new PreMigrationBackupError(`Backup pre-migrazione non riuscito: il database NON è stato migrato (pre-migration backup failed): ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
  return { ...applyMigrations(db, options.migrations, clock), pending, backup }
}
