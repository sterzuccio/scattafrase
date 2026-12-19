import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { closeDatabase, openDatabase, withTransaction, type SqliteDatabase } from '../../server/lib/db/connection'
import {
  MigrationError,
  applyMigrations,
  currentSchemaVersion,
  parseMigrations,
  readAppliedMigrations,
  readMigrationDirectory
} from '../../server/lib/db/migrations'
import { useTempDirs } from '../support/temp-dir'

const migrationsDir = fileURLToPath(new URL('../../database/migrations', import.meta.url))
const migrations = parseMigrations(readMigrationDirectory(migrationsDir))
const LATEST_VERSION = migrations.length
const NEXT_FILE_PREFIX = String(LATEST_VERSION + 1).padStart(4, '0')
const MIGRATED_TABLES = [
  'actions',
  'automatic_games',
  'content_changes',
  'games',
  'hint_usage',
  'host_plans',
  'host_sessions',
  'phrase_usage',
  'player_bonuses',
  'player_sessions',
  'players',
  'round_active_bonuses',
  'round_bonus_awards',
  'round_controls',
  'round_phrases',
  'rounds',
  'schema_migrations'
]

const temp = useTempDirs()
const open: SqliteDatabase[] = []

function openTempDatabase(): { db: SqliteDatabase; path: string } {
  const path = join(temp.create(), 'nested', 'scattafrase.sqlite')
  const db = openDatabase(path)
  open.push(db)
  return { db, path }
}

function tableNames(db: SqliteDatabase): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map(
    (row) => row.name
  )
}

function insertGame(db: SqliteDatabase, id: string): void {
  db.prepare("INSERT INTO games (id, status, created_at) VALUES (?, 'lobby', '2026-01-01T00:00:00.000Z')").run(id)
}

afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

describe('SQLite connection', () => {
  it('creates the parent directory and enables WAL + foreign keys', () => {
    const { db, path } = openTempDatabase()
    expect(existsSync(path)).toBe(true)
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000)
  })

  it('supports in-memory databases with foreign keys', () => {
    const db = openDatabase(':memory:')
    open.push(db)
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('read-only connections never create or modify the database', () => {
    const missing = join(temp.create(), 'missing.sqlite')
    expect(() => openDatabase(missing, { readonly: true })).toThrow(/Cannot open SQLite database/)
    expect(existsSync(missing)).toBe(false)

    const { db, path } = openTempDatabase()
    closeDatabase(db)
    const readonly = openDatabase(path, { readonly: true })
    open.push(readonly)
    expect(readAppliedMigrations(readonly)).toEqual([])
    expect(currentSchemaVersion(readonly)).toBe(0)
    expect(tableNames(readonly)).toEqual([])
    expect(() => readonly.exec('CREATE TABLE x (id TEXT)')).toThrow(/readonly/)
  })

  it('fails clearly when the path cannot be opened', () => {
    expect(() => openDatabase(temp.create())).toThrow(/Cannot open SQLite database/)
  })
})

describe('migrations', () => {
  it('applies every migration in order to a fresh database', () => {
    const { db } = openTempDatabase()
    const result = applyMigrations(db, migrations, createManualClock(Date.UTC(2026, 0, 1)))
    expect(result.applied.map((migration) => migration.fileName)).toEqual(['0001_baseline.sql', '0002_lobby_sessions.sql', '0003_round_presentation.sql', '0004_player_bonuses.sql', '0005_classic_engine.sql', '0006_reveal_rounds.sql', '0007_time_modes.sql', '0008_content_changes.sql', '0009_round_controls.sql', '0010_automatic_games.sql', '0011_host_plans.sql', '0012_phrase_languages.sql'])
    expect(result.currentVersion).toBe(LATEST_VERSION)
    expect(tableNames(db)).toEqual(MIGRATED_TABLES)
    expect(readAppliedMigrations(db)).toEqual([
      { version: 1, name: 'baseline', checksum: migrations[0]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 2, name: 'lobby_sessions', checksum: migrations[1]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 3, name: 'round_presentation', checksum: migrations[2]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 4, name: 'player_bonuses', checksum: migrations[3]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 5, name: 'classic_engine', checksum: migrations[4]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 6, name: 'reveal_rounds', checksum: migrations[5]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 7, name: 'time_modes', checksum: migrations[6]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 8, name: 'content_changes', checksum: migrations[7]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 9, name: 'round_controls', checksum: migrations[8]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 10, name: 'automatic_games', checksum: migrations[9]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 11, name: 'host_plans', checksum: migrations[10]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' },
      { version: 12, name: 'phrase_languages', checksum: migrations[11]?.checksum, appliedAt: '2026-01-01T00:00:00.000Z' }
    ])
  })

  it('re-running is a no-op and never duplicates history', () => {
    const { db, path } = openTempDatabase()
    applyMigrations(db, migrations)
    expect(applyMigrations(db, migrations).applied).toEqual([])
    closeDatabase(db)

    const reopened = openDatabase(path)
    open.push(reopened)
    expect(applyMigrations(reopened, migrations).applied).toEqual([])
    expect(readAppliedMigrations(reopened)).toHaveLength(LATEST_VERSION)
    expect(currentSchemaVersion(reopened)).toBe(LATEST_VERSION)
  })

  it('applies only the missing migration when a new one is added', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    const next = parseMigrations([
      ...readMigrationDirectory(migrationsDir),
      { fileName: `${NEXT_FILE_PREFIX}_example.sql`, sql: 'CREATE TABLE example_extension (id TEXT PRIMARY KEY);' }
    ])
    expect(applyMigrations(db, next).applied.map((migration) => migration.version)).toEqual([LATEST_VERSION + 1])
    expect(currentSchemaVersion(db)).toBe(LATEST_VERSION + 1)
  })

  it('rolls back a failing migration completely', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    const broken = parseMigrations([
      ...readMigrationDirectory(migrationsDir),
      { fileName: `${NEXT_FILE_PREFIX}_broken.sql`, sql: 'CREATE TABLE half_done (id TEXT);\nINSERT INTO missing_table VALUES (1);' }
    ])
    expect(() => applyMigrations(db, broken)).toThrow(MigrationError)
    expect(() => applyMigrations(db, broken)).toThrow(new RegExp(`${NEXT_FILE_PREFIX}_broken\\.sql failed and was rolled back`))
    expect(tableNames(db)).not.toContain('half_done')
    expect(currentSchemaVersion(db)).toBe(LATEST_VERSION)
  })

  it('refuses a database whose applied migration differs from the file', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    db.prepare("UPDATE schema_migrations SET checksum = 'tampered' WHERE version = 1").run()
    expect(() => applyMigrations(db, migrations)).toThrow(/modified after being applied/)
  })
})

describe('transactions and integrity on the baseline schema', () => {
  it('commits all writes of a successful transaction', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    withTransaction(db, () => {
      insertGame(db, 'g1')
      insertGame(db, 'g2')
    })
    expect((db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n).toBe(2)
  })

  it('rolls back every write when the transaction throws', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    expect(() =>
      withTransaction(db, () => {
        insertGame(db, 'g1')
        throw new Error('abort')
      })
    ).toThrow('abort')
    expect((db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n).toBe(0)
  })

  it('enforces foreign keys and cascades', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    const insertPlayer = db.prepare(
      "INSERT INTO players (id, game_id, username, username_norm, turn_order, joined_at) VALUES (?, ?, 'Ada', 'ada', 0, '2026-01-01')"
    )
    expect(() => insertPlayer.run('p1', 'missing-game')).toThrow(/FOREIGN KEY/)
    insertGame(db, 'g1')
    insertPlayer.run('p1', 'g1')
    db.prepare("DELETE FROM games WHERE id = 'g1'").run()
    expect((db.prepare('SELECT COUNT(*) AS n FROM players').get() as { n: number }).n).toBe(0)
  })

  it('enforces the canonical CHECK constraints', () => {
    const { db } = openTempDatabase()
    applyMigrations(db, migrations)
    expect(() =>
      db.prepare("INSERT INTO games (id, status, vowel_cost, created_at) VALUES ('g', 'lobby', -1, '2026-01-01')").run()
    ).toThrow(/CHECK/)
  })
})

describe('test database cleanup', () => {
  let leftover = ''

  it('creates database files in an isolated temp directory', () => {
    const { db, path } = openTempDatabase()
    applyMigrations(db, migrations)
    leftover = join(path, '..', '..')
    expect(readdirSync(join(path, '..'))).toEqual(expect.arrayContaining(['scattafrase.sqlite']))
  })

  it('removes the temp directory after the test', () => {
    expect(leftover).not.toBe('')
    expect(existsSync(leftover)).toBe(false)
  })
})
