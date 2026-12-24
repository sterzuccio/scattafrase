import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createDataBackup, DATA_BACKUPS_DIR, DataBackupError, listDataBackups, RESTORE_MARKER_FILE, RestoreInProgressError, restoreDataBackup, verifyDataBackup } from '../../server/lib/ops/data-backup'
import { acquireServerLock } from '../../server/lib/ops/server-lock'
import { useTempDirs } from '../support/temp-dir'

/** C-001 message language, C-002 restore leftovers, C-008 per-kind backup retention. */

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const dbPath = (dataDir: string) => join(dataDir, 'scattafrase.sqlite')
const CHILD = fileURLToPath(new URL('../support/restore-kill-child.mjs', import.meta.url))

function installation(marker: string): string {
  const dataDir = temp.create()
  const db = openDatabase(dbPath(dataDir))
  applyMigrations(db, migrations)
  db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES (?, 'lobby', '2026-10-01T00:00:00.000Z', 'ABCDEF')`).run(marker)
  closeDatabase(db)
  for (const [dir, file] of [['phrases/it', 'facile.json'], ['wheels', 'w.json']] as const) {
    mkdirSync(join(dataDir, dir), { recursive: true })
    writeFileSync(join(dataDir, dir, file), marker)
  }
  return dataDir
}

const gameIds = (dataDir: string) => {
  const db = openDatabase(dbPath(dataDir), { readonly: true })
  try {
    return (db.prepare('SELECT id FROM games ORDER BY id').all() as Array<{ id: string }>).map((row) => row.id)
  } finally {
    closeDatabase(db)
  }
}

const scratch = (dataDir: string) => readdirSync(dataDir).filter((name) => name.startsWith('.restore') && name !== RESTORE_MARKER_FILE)
const kinds = (dataDir: string, reason: string) => listDataBackups(dataDir, migrations.length).filter((item) => item.reason === reason)

/** A backup of state "old", then the data directory changed to "new"; returns the archive. */
function oldBackupThenNew(): { dataDir: string; archive: string } {
  const dataDir = installation('g-old')
  const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
  const db = openDatabase(dbPath(dataDir))
  db.prepare(`DELETE FROM games`).run()
  db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-new', 'lobby', '2026-10-02T00:00:00.000Z', 'ZZZZZZ')`).run()
  closeDatabase(db)
  writeFileSync(join(dataDir, 'wheels', 'w.json'), 'g-new')
  return { dataDir, archive: backup.archive }
}

function killedRestore(dataDir: string, archive: string, killAt: number) {
  return spawnSync(process.execPath, [CHILD, dataDir, archive, String(killAt)], { encoding: 'utf8', timeout: 60_000 })
}

const restore = (dataDir: string, archive: string, log: string[] = []) =>
  restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: archive, appVersion: 't', migrations, log: (line) => log.push(line) })

describe('operator messages are Italian (C-001)', () => {
  it('keeps the technical detail but no English sentence in user-facing errors', () => {
    const { dataDir, archive } = oldBackupThenNew()
    const messages: string[] = []
    const capture = (run: () => unknown) => {
      try {
        run()
      } catch (error) {
        messages.push((error as Error).message)
      }
    }
    capture(() => verifyDataBackup(join(dataDir, 'missing.tar.gz'), { latestSchema: migrations.length }))
    capture(() => verifyDataBackup(archive, { latestSchema: 0 }))
    const lock = acquireServerLock(dataDir, 't')
    capture(() => restore(dataDir, archive))
    lock()
    writeFileSync(join(dataDir, 'phrases', 'stray.txt'), 'x')
    capture(() => restore(dataDir, archive))
    expect(messages).toHaveLength(4)
    for (const message of messages) {
      const prose = message.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '')
      expect(prose, message).not.toMatch(/\b(the|was|is|are|not|could|cannot|please|try|again|missing|damaged|failed|before|stop it|move them|another)\b/i)
    }
    expect(messages[2]).toMatch(/pid \d+/)
    expect(messages[3]).toMatch(/stray\.txt/)
  })
})

describe('restore leftovers (C-002)', () => {
  it('a normal restore leaves no scratch and reports nothing to clean', () => {
    const { dataDir, archive } = oldBackupThenNew()
    const log: string[] = []
    const result = restore(dataDir, archive, log)
    expect(result.cleaned).toEqual([])
    expect(scratch(dataDir)).toEqual([])
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(false)
    expect(log).toEqual([])
    expect(gameIds(dataDir)).toEqual(['g-old'])
  })

  it('child process helper completes a restore when never killed', () => {
    const { dataDir, archive } = oldBackupThenNew()
    const run = killedRestore(dataDir, archive, 0)
    expect(run.status).toBe(0)
    expect(run.stdout).toMatch(/renames=\d+/)
    expect(gameIds(dataDir)).toEqual(['g-old'])
  })

  it.each([1, 3, 5])('SIGKILL before swap step %i: the marker blocks, a second attempt recovers and removes the leftovers', (killAt) => {
    const { dataDir, archive } = oldBackupThenNew()
    const run = killedRestore(dataDir, archive, killAt)
    expect(run.signal).toBe('SIGKILL')
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(true)
    const left = scratch(dataDir)
    expect(left.some((name) => name.startsWith('.restore-staging-') || name.startsWith('.restore-previous-') || name.endsWith('.sqlite'))).toBe(true)
    // The half-swapped state is not saved nor migrated; the marker names the safety copy.
    expect(() => createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })).toThrow(RestoreInProgressError)
    const safety = kinds(dataDir, 'pre-restore')
    expect(safety).toHaveLength(1)

    const log: string[] = []
    const result = restore(dataDir, archive, log)
    expect(result.cleaned.length).toBeGreaterThan(0)
    expect(result.keptLeftovers).toEqual([])
    expect(log.length).toBe(result.cleaned.length)
    expect(log.every((line) => line.startsWith('Pulizia ripristino: rimosso .restore-'))).toBe(true)
    expect(scratch(dataDir)).toEqual([])
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(false)
    expect(gameIds(dataDir)).toEqual(['g-old'])
    expect(readFileSync(join(dataDir, 'wheels', 'w.json'), 'utf8')).toBe('g-old')
    // The pre-restore backup of the state before the interrupted restore is preserved, not duplicated.
    expect(kinds(dataDir, 'pre-restore').map((item) => item.id)).toEqual(safety.map((item) => item.id))
    const undo = verifyDataBackup(safety[0]!.archive, { latestSchema: migrations.length })
    expect(undo.content.some((entry) => entry.path === 'content/wheels/w.json' && entry.content.toString() === 'g-new')).toBe(true)
  })

  it('removes only exactly named scratch, never other files', () => {
    const { dataDir, archive } = oldBackupThenNew()
    const tag = 'a1b2c3d4e5f6'
    mkdirSync(join(dataDir, `.restore-staging-${tag}`))
    writeFileSync(join(dataDir, `.restore-staging-${tag}`, 'x.json'), '{}')
    writeFileSync(join(dataDir, `.restore-${tag}.sqlite`), 'db')
    writeFileSync(join(dataDir, `.restore-previous-${tag}.sqlite-wal`), 'db')
    const unrelated = ['.restore-notes.txt', '.restore-staging-short', `.restore-staging-${tag}.bak`, `restore-staging-${tag}`, `.restore-${tag}.sqlite.keep`, '.restore-previous-ZZZZZZZZZZZZ', 'config.env']
    for (const name of unrelated) writeFileSync(join(dataDir, name), 'mine')
    // A directory where a file is expected and a symlink where a directory is expected are left alone.
    mkdirSync(join(dataDir, `.restore-1a2b3c4d5e6f.sqlite`))
    const target = temp.create()
    symlinkSync(target, join(dataDir, '.restore-previous-f6e5d4c3b2a1'))
    const result = restore(dataDir, archive)
    expect(result.cleaned.sort()).toEqual([`.restore-${tag}.sqlite`, `.restore-previous-${tag}.sqlite-wal`, `.restore-staging-${tag}`].sort())
    const remaining = readdirSync(dataDir)
    for (const name of unrelated) expect(remaining).toContain(name)
    expect(remaining).toContain('.restore-1a2b3c4d5e6f.sqlite')
    expect(remaining).toContain('.restore-previous-f6e5d4c3b2a1')
    expect(readdirSync(target)).toEqual([])
    expect(readFileSync(join(dataDir, 'config.env'), 'utf8')).toBe('mine')
  })

  it('refuses a concurrent restore while the lock is held and touches nothing', () => {
    const { dataDir, archive } = oldBackupThenNew()
    const tag = 'a1b2c3d4e5f6'
    mkdirSync(join(dataDir, `.restore-staging-${tag}`))
    const release = acquireServerLock(dataDir, 't')
    try {
      expect(() => restore(dataDir, archive)).toThrow(DataBackupError)
    } finally {
      release()
    }
    expect(existsSync(join(dataDir, `.restore-staging-${tag}`))).toBe(true)
    expect(gameIds(dataDir)).toEqual(['g-new'])
  })

  it('removes nothing while the restore is not completing (refused archive, marker present)', () => {
    const { dataDir, archive } = oldBackupThenNew()
    expect(killedRestore(dataDir, archive, 3).signal).toBe('SIGKILL')
    const before = readdirSync(dataDir).filter((name) => name !== '.server.lock' && name !== '.server.sock').sort()
    const bad = join(dataDir, 'bad.tar.gz')
    writeFileSync(bad, 'garbage')
    writeFileSync(`${bad}.sha256`, `${'0'.repeat(64)}  bad.tar.gz\n`)
    expect(() => restore(dataDir, bad)).toThrow(DataBackupError)
    expect(readdirSync(dataDir).filter((name) => name !== '.server.lock' && name !== '.server.sock').sort()).toEqual([...before, 'bad.tar.gz', 'bad.tar.gz.sha256'].sort())
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(true)
  })

  it('keeps the copies of the interrupted restore when its safety backup cannot be verified', () => {
    const { dataDir, archive } = oldBackupThenNew()
    expect(killedRestore(dataDir, archive, 3).signal).toBe('SIGKILL')
    const safety = kinds(dataDir, 'pre-restore')[0]!
    // Damage the safety copy: the earlier restore's `.restore-previous-*` is then the only copy of the old state.
    writeFileSync(safety.archive, 'damaged')
    const log: string[] = []
    const result = restore(dataDir, archive, log)
    expect(result.keptLeftovers.some((name) => name.startsWith('.restore-previous-'))).toBe(true)
    expect(result.cleaned.every((name) => !name.startsWith('.restore-previous-'))).toBe(true)
    expect(scratch(dataDir).every((name) => name.startsWith('.restore-previous-'))).toBe(true)
    expect(log.some((line) => line.includes('conservato'))).toBe(true)
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(false)
  })
})

describe('backup retention per kind (C-008)', () => {
  const T0 = Date.parse('2026-11-01T00:00:00.000Z')
  const make = (dataDir: string, reason: 'manual' | 'pre-restore' | 'pre-migration', index: number) =>
    createDataBackup({ dataDir, databasePath: ':memory:', reason, appVersion: 't', now: T0 + index * 1000 })

  it('ten manual backups no longer remove pre-restore archives; each kind keeps its own last ten', () => {
    const dataDir = temp.create()
    const safety = [make(dataDir, 'pre-restore', 0), make(dataDir, 'pre-restore', 1)]
    const migration = make(dataDir, 'pre-migration', 2)
    for (let i = 0; i < 15; i++) make(dataDir, 'manual', 10 + i)
    expect(kinds(dataDir, 'manual')).toHaveLength(10)
    expect(kinds(dataDir, 'pre-restore').map((item) => item.id).sort()).toEqual(safety.map((item) => item.id).sort())
    expect(kinds(dataDir, 'pre-migration').map((item) => item.id)).toEqual([migration.id])
    // The newest ten manual ones stayed.
    expect(kinds(dataDir, 'manual')[0]!.id > kinds(dataDir, 'manual')[9]!.id).toBe(true)
    for (let i = 0; i < 12; i++) make(dataDir, 'pre-restore', 100 + i)
    expect(kinds(dataDir, 'pre-restore')).toHaveLength(10)
    expect(kinds(dataDir, 'manual')).toHaveLength(10)
    expect(kinds(dataDir, 'pre-migration')).toHaveLength(1)
    const files = readdirSync(join(dataDir, DATA_BACKUPS_DIR))
    expect(files.filter((name) => name.endsWith('.sha256'))).toHaveLength(21)
  })

  it('never prunes a kind below its limit and does not prune older archives of another kind when one is created', () => {
    const dataDir = temp.create()
    // Archives written under the old shared window: 8 manual + 8 pre-restore (16 > 10 shared).
    for (let i = 0; i < 8; i++) {
      make(dataDir, 'manual', i * 2)
      make(dataDir, 'pre-restore', i * 2 + 1)
    }
    expect(kinds(dataDir, 'manual')).toHaveLength(8)
    expect(kinds(dataDir, 'pre-restore')).toHaveLength(8)
    make(dataDir, 'manual', 100)
    expect(kinds(dataDir, 'manual')).toHaveLength(9)
    expect(kinds(dataDir, 'pre-restore')).toHaveLength(8)
  })

  it('keeps the pre-restore backup named by a restore marker and the archive being restored', () => {
    const dataDir = temp.create()
    const first = make(dataDir, 'pre-restore', 0)
    writeFileSync(join(dataDir, RESTORE_MARKER_FILE), `${JSON.stringify({ tag: 'a1b2c3d4e5f6', archive: 'x', preRestoreBackup: first.archive.split('/').at(-1) })}\n`)
    for (let i = 1; i <= 12; i++) make(dataDir, 'pre-restore', i)
    const ids = kinds(dataDir, 'pre-restore').map((item) => item.id)
    expect(ids).toContain(first.id)
    expect(ids).toHaveLength(11)
  })
})
