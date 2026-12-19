import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import {
  FROZEN_ORIGINAL_CHECKSUMS,
  applyMigrations,
  codeChecksumSql,
  sqlCodeOf,
  parseMigrations,
  readAppliedMigrations,
  readMigrationDirectory
} from '../../server/lib/db/migrations'
import { useTempDirs } from '../support/temp-dir'

/**
 * Migrations 0002-0008 had their comments reworded after databases recorded the checksum of the
 * original files. Those databases must keep working; any change to a statement must still fail.
 */
const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})
const sources = readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url)))
const all = parseMigrations(sources)
const create = () => {
  const db = openDatabase(join(temp.create(), 'frozen.sqlite'))
  open.push(db)
  return db
}
/** A database as an earlier build left it: the recorded checksums of 0002-0008 are the original ones. */
const legacyDatabase = () => {
  const db = create()
  applyMigrations(db, all)
  for (const [version, frozen] of Object.entries(FROZEN_ORIGINAL_CHECKSUMS)) db.prepare('UPDATE schema_migrations SET checksum = ? WHERE version = ?').run(frozen.original, Number(version))
  return db
}

describe('frozen original checksums of migrations 0002-0008', () => {
  it('covers exactly versions 2 to 8, with the code checksum of the current files', () => {
    expect(Object.keys(FROZEN_ORIGINAL_CHECKSUMS).map(Number)).toEqual([2, 3, 4, 5, 6, 7, 8])
    for (const migration of all.filter((m) => m.version >= 2 && m.version <= 8)) {
      const frozen = FROZEN_ORIGINAL_CHECKSUMS[migration.version]
      expect(frozen?.original, migration.fileName).toMatch(/^[0-9a-f]{64}$/)
      expect(codeChecksumSql(migration.sql), migration.fileName).toBe(frozen?.codeChecksum)
      expect(migration.checksum, `${migration.fileName} comments were reworded`).not.toBe(frozen?.original)
    }
  })
  it('migrates a fresh database and records the checksum of the current files', () => {
    const db = create()
    expect(applyMigrations(db, all).applied).toHaveLength(all.length)
    expect(readAppliedMigrations(db).map((r) => r.checksum)).toEqual(all.map((m) => m.checksum))
  })
  it('accepts a database that recorded the original checksums and keeps applying new migrations', () => {
    const db = legacyDatabase()
    expect(applyMigrations(db, all).applied).toEqual([])
    const next = parseMigrations([...sources, { fileName: '0013_next.sql', sql: 'CREATE TABLE next_t (id INTEGER PRIMARY KEY);' }])
    expect(applyMigrations(db, next).applied.map((m) => m.version)).toEqual([13])
    // the original checksums are accepted on every later start too
    expect(applyMigrations(db, next).applied).toEqual([])
  })
  it('rejects a modified statement, even when the database recorded the original checksum', () => {
    const db = legacyDatabase()
    const tampered = parseMigrations(sources.map((s) => (s.fileName.startsWith('0005_') ? { ...s, sql: s.sql.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS') } : s)))
    expect(() => applyMigrations(db, tampered)).toThrow(/0005_classic_engine\.sql was modified after being applied/)
  })
  it('keeps the strict checksum for every other version and rejects a wrong recorded one', () => {
    const db = legacyDatabase()
    db.prepare("UPDATE schema_migrations SET checksum = 'deadbeef' WHERE version = 3").run()
    expect(() => applyMigrations(db, all)).toThrow(/0003_round_presentation\.sql was modified/)
    const other = legacyDatabase()
    other.prepare('UPDATE schema_migrations SET checksum = ? WHERE version = 9').run(FROZEN_ORIGINAL_CHECKSUMS[2]!.original)
    expect(() => applyMigrations(other, all)).toThrow(/0009_/)
  })
  it('treats a comment marker inside a string literal or quoted identifier as code', () => {
    expect(sqlCodeOf("SELECT 'a -- b'; -- note")).toBe("SELECT 'a -- b';")
    expect(sqlCodeOf("SELECT 'it''s -- still /* code */';")).toBe("SELECT 'it''s -- still /* code */';")
    expect(sqlCodeOf('SELECT "x -- y" FROM t; /* block */')).toBe('SELECT "x -- y" FROM t;')
    expect(sqlCodeOf('SELECT [a--b], `c/*d*/` FROM t;')).toBe('SELECT [a--b], `c/*d*/` FROM t;')
    expect(codeChecksumSql("SELECT 'a -- b';")).not.toBe(codeChecksumSql("SELECT 'a';"))
  })
  it('ignores comments and blank lines but keeps spacing inside statements significant', () => {
    const base = 'CREATE TABLE t (\n  id INTEGER,\n  name TEXT\n);'
    expect(codeChecksumSql(`-- header\n${base}\n/* trailer\nover lines */\n`)).toBe(codeChecksumSql(base))
    expect(codeChecksumSql(base.replace('\n  id', '  /* inline */\n\n  id'))).toBe(codeChecksumSql(base))
    expect(codeChecksumSql(base.replace('  id', '    id'))).not.toBe(codeChecksumSql(base))
    expect(codeChecksumSql(base.replace('id INTEGER', 'id  INTEGER'))).not.toBe(codeChecksumSql(base))
    expect(codeChecksumSql(base.replace('\n', '\r\n'))).toBe(codeChecksumSql(base))
  })
  it('fails closed on an unterminated literal or comment', () => {
    expect(codeChecksumSql("SELECT 'open;")).toBeNull()
    expect(codeChecksumSql('SELECT 1; /* open')).toBeNull()
    const db = legacyDatabase()
    const broken = parseMigrations(sources.map((s) => (s.fileName.startsWith('0006_') ? { ...s, sql: `${s.sql}\n/* unterminated` } : s)))
    expect(() => applyMigrations(db, broken)).toThrow(/0006_reveal_rounds\.sql was modified after being applied/)
  })
  it('does not accept a statement hidden behind a comment marker inside a string', () => {
    const db = legacyDatabase()
    const sneaky = parseMigrations(sources.map((s) => (s.fileName.startsWith('0004_') ? { ...s, sql: `${s.sql}\nINSERT INTO games(id) VALUES ('x -- y');` } : s)))
    expect(() => applyMigrations(db, sneaky)).toThrow(/0004_player_bonuses\.sql was modified after being applied/)
  })
})
