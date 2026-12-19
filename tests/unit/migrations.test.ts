import { describe, expect, it } from 'vitest'
import {
  MigrationError,
  checksumSql,
  parseMigrations,
  planMigrations,
  type AppliedMigration,
  type Migration
} from '../../server/lib/db/migrations'

const sql = 'CREATE TABLE t (id INTEGER PRIMARY KEY);'

function applied(migration: Migration): AppliedMigration {
  return { version: migration.version, name: migration.name, checksum: migration.checksum, appliedAt: '2026-01-01T00:00:00.000Z' }
}

describe('parseMigrations', () => {
  it('orders migrations by version regardless of input order', () => {
    const migrations = parseMigrations([
      { fileName: '0002_second.sql', sql },
      { fileName: '0001_first.sql', sql }
    ])
    expect(migrations.map((migration) => migration.fileName)).toEqual(['0001_first.sql', '0002_second.sql'])
    expect(migrations[0]).toMatchObject({ version: 1, name: 'first' })
  })

  it.each(['1_short.sql', '0001-dash.sql', '0001_Upper.sql', '0001_.sql', 'baseline.sql'])('rejects invalid file name %s', (fileName) => {
    expect(() => parseMigrations([{ fileName, sql }])).toThrow(MigrationError)
  })

  it('requires contiguous versions starting at 0001', () => {
    expect(() => parseMigrations([{ fileName: '0002_late.sql', sql }])).toThrow(/expected 0001/)
    expect(() => parseMigrations([{ fileName: '0001_a.sql', sql }, { fileName: '0003_c.sql', sql }])).toThrow(/expected 0002/)
    expect(() => parseMigrations([{ fileName: '0001_a.sql', sql }, { fileName: '0001_b.sql', sql }])).toThrow(MigrationError)
  })

  it.each([
    ['PRAGMA foreign_keys = OFF;'],
    ['BEGIN TRANSACTION;'],
    ['BEGIN;'],
    ['COMMIT;'],
    ['ROLLBACK;'],
    ['ATTACH DATABASE "x" AS y;']
  ])('rejects runner-owned statement: %s', (statement) => {
    expect(() => parseMigrations([{ fileName: '0001_bad.sql', sql: `${sql}\n${statement}` }])).toThrow(/handled by the runner/)
  })

  it('rejects forbidden statements that share a line with valid SQL', () => {
    expect(() => parseMigrations([{ fileName: '0001_bad.sql', sql: 'CREATE TABLE a (x INTEGER); ROLLBACK;' }])).toThrow(/ROLLBACK/)
    expect(() => parseMigrations([{ fileName: '0001_bad.sql', sql: 'CREATE TABLE a (x INTEGER);\n  pragma foreign_keys = off' }])).toThrow(/PRAGMA/)
  })

  it('accepts identifiers and comments that merely start with a forbidden keyword', () => {
    const sqlWithLookalikes = [
      '-- pragmas and commits are handled by the runner',
      '/* PRAGMA in a block comment */',
      'CREATE TABLE audit (',
      '  attached_at TEXT,',
      '  released_at TEXT,',
      '  committed INTEGER,',
      '  vacuumed INTEGER',
      ');'
    ].join('\n')
    expect(() => parseMigrations([{ fileName: '0001_lookalikes.sql', sql: sqlWithLookalikes }])).not.toThrow()
  })

  it('accepts trigger bodies using BEGIN ... END', () => {
    const trigger = 'CREATE TRIGGER trg AFTER INSERT ON t\nBEGIN\n  SELECT 1;\nEND;'
    expect(() => parseMigrations([{ fileName: '0001_trigger.sql', sql: `${sql}\n${trigger}` }])).not.toThrow()
  })

  it('rejects empty migrations', () => {
    expect(() => parseMigrations([{ fileName: '0001_empty.sql', sql: '  \n' }])).toThrow(/empty/)
  })

  it('checksums ignore CRLF vs LF line endings', () => {
    expect(checksumSql('a\r\nb\r\n')).toBe(checksumSql('a\nb\n'))
    expect(checksumSql('a')).not.toBe(checksumSql('b'))
  })
})

describe('planMigrations', () => {
  const available = parseMigrations([
    { fileName: '0001_first.sql', sql },
    { fileName: '0002_second.sql', sql: 'CREATE TABLE u (id INTEGER);' }
  ])
  const [first, second] = available as [Migration, Migration]

  it('plans everything on a fresh database', () => {
    expect(planMigrations(available, [])).toEqual(available)
  })

  it('plans only missing migrations', () => {
    expect(planMigrations(available, [applied(first)])).toEqual([second])
    expect(planMigrations(available, [applied(first), applied(second)])).toEqual([])
  })

  it('refuses a database migrated by a newer build', () => {
    const future: AppliedMigration = { version: 3, name: 'future', checksum: 'x', appliedAt: 'x' }
    expect(() => planMigrations(available, [applied(first), applied(second), future])).toThrow(/does not know/)
  })

  it('refuses an applied migration whose file changed', () => {
    expect(() => planMigrations(available, [{ ...applied(first), checksum: 'tampered' }])).toThrow(/modified after being applied/)
  })

  it('refuses a history with gaps', () => {
    expect(() => planMigrations(available, [applied(second)])).toThrow(/gap/)
  })
})
