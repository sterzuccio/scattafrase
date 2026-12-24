import { readyPlans } from '../../app/composables/eveningPlan'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { createBackup as createContentBackup, listBackups as listContentBackups, loadBackup as loadContentBackup } from '../../server/lib/content/backups'
import { emptyEditorMeta, readEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createDataBackup, DATA_BACKUPS_DIR, DataBackupError, listDataBackups, RESTORE_MARKER_FILE, RestoreInProgressError, restoreDataBackup, verifyDataBackup } from '../../server/lib/ops/data-backup'
import { migrateWithBackup } from '../../server/lib/ops/migrate'
import { SERVER_LOCK_FILE, currentBootId, inspectServerLock } from '../../server/lib/ops/server-lock'
import { createTarGz, readTarGz } from '../../server/lib/ops/tar'
import { StartupError, startServerRuntime, type ServerRuntime } from '../../server/lib/startup'
import { useTempDirs } from '../support/temp-dir'

/** Data-directory lock, pre-migration backup, full data backup and offline restore. */

const sources = readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url)))
const migrations = parseMigrations(sources)
const LATEST = migrations.length
const secret = 'test-fixture-not-a-real-secret-Q7w2E9r4T1y6'
const temp = useTempDirs()
const runtimes: ServerRuntime[] = []

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close()
})

function start(dataDir: string, extra: Partial<Parameters<typeof startServerRuntime>[0]> = {}): ServerRuntime {
  const runtime = startServerRuntime({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: dataDir }, mode: 'production', cwd: temp.create(), migrations: sources, appVersion: '1.0.0-rc.1', logSink: () => {}, ...extra })
  runtimes.push(runtime)
  return runtime
}

function stop(runtime: ServerRuntime): void {
  runtime.close()
  runtimes.splice(runtimes.indexOf(runtime), 1)
}

const dbPath = (dataDir: string) => join(dataDir, 'scattafrase.sqlite')

/** An older installation: schema 7 with a game, plus content files and editor metadata. */
function legacyInstallation(): string {
  const dataDir = temp.create()
  const db = openDatabase(dbPath(dataDir))
  applyMigrations(db, migrations.slice(0, 7))
  db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-old', 'lobby', '2026-10-01T00:00:00.000Z', 'ABCDEF')`).run()
  closeDatabase(db)
  mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), JSON.stringify([{ id: 'p1', text: 'IL TEMPO VOLA', tags: ['a'], hints: [], enabled: true, notes: null }]))
  return dataDir
}

const schemaOf = (dataDir: string) => {
  const db = openDatabase(dbPath(dataDir), { readonly: true })
  try {
    return (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }).v
  } finally {
    closeDatabase(db)
  }
}

describe('data-directory lock', () => {
  it('lets one server own a data directory and frees it on close; a stale lock is replaced', () => {
    const dataDir = temp.create()
    const first = start(dataDir)
    expect(inspectServerLock(dataDir).state).toBe('active')
    expect(JSON.parse(readFileSync(join(dataDir, SERVER_LOCK_FILE), 'utf8'))).toMatchObject({ pid: process.pid, hostname: hostname(), appVersion: '1.0.0-rc.1' })
    stop(first)
    expect(existsSync(join(dataDir, SERVER_LOCK_FILE))).toBe(false)

    // A server of this boot and PID namespace that died: on Linux every server records its boot (and PID 1) id, and
    // a record without it is never judged by its pid (another namespace could have written it).
    const bootId = currentBootId()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'x', appVersion: 'old', ...(bootId ? { bootId } : {}) }))
    expect(inspectServerLock(dataDir).state).toBe('stale')
    const second = start(dataDir)
    expect(inspectServerLock(dataDir).state).toBe('active')
    stop(second)
  })

  it('refuses to start while another live process owns the directory, and fails closed on a foreign lock', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.ppid, hostname: hostname(), startedAt: 'x', appVersion: 'other' }))
    expect(() => start(dataDir)).toThrow(StartupError)
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: 1234, hostname: 'another-machine', startedAt: 'x', appVersion: 'other' }))
    expect(inspectServerLock(dataDir).state).toBe('active')
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), 'garbage')
    expect(inspectServerLock(dataDir).state).toBe('active')
  })
})

describe('pre-migration backup', () => {
  it('backs up an existing database before applying pending migrations', () => {
    const dataDir = legacyInstallation()
    const runtime = start(dataDir)
    expect(runtime.schemaVersion).toBe(LATEST)
    const backups = listDataBackups(dataDir, LATEST)
    expect(backups).toHaveLength(1)
    expect(backups[0]).toMatchObject({ valid: true, reason: 'pre-migration', schemaVersion: 7, appVersion: '1.0.0-rc.1' })
    const verified = verifyDataBackup(backups[0]!.archive, { latestSchema: LATEST })
    expect(verified.manifest.files.map((file) => file.path)).toEqual(['content/phrases/it/facile.json'])
    // No backup on a later start without pending migrations, nor on a fresh install.
    stop(runtime)
    stop(start(dataDir))
    expect(listDataBackups(dataDir, LATEST)).toHaveLength(1)
    const fresh = temp.create()
    stop(start(fresh))
    expect(existsSync(join(fresh, DATA_BACKUPS_DIR))).toBe(false)
  })

  it('does not migrate when the backup fails', () => {
    const dataDir = legacyInstallation()
    let error: unknown
    try {
      start(dataDir, {
        preMigrationBackup: () => {
          throw new Error('disk full (simulated)')
        }
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(StartupError)
    expect((error as Error).message).toMatch(/Backup pre-migrazione non riuscito: il database NON è stato migrato/)
    expect(schemaOf(dataDir)).toBe(7)
    expect(inspectServerLock(dataDir).state).toBe('free')
  })
})

describe('full data backup and offline restore', () => {
  it('backs up an empty installation and a populated one (WAL database with the server running)', () => {
    const empty = temp.create()
    const none = createDataBackup({ dataDir: empty, databasePath: dbPath(empty), reason: 'manual', appVersion: 't' })
    expect(none.manifest).toMatchObject({ database: null, files: [], schemaVersion: 0 })
    expect(verifyDataBackup(none.archive, { latestSchema: LATEST }).database).toBeNull()

    const dataDir = temp.create()
    const runtime = start(dataDir)
    runtime.db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g1', 'lobby', '2026-10-11T00:00:00.000Z', 'QWERTY')`).run()
    expect(existsSync(`${dbPath(dataDir)}-wal`)).toBe(true)
    mkdirSync(join(dataDir, 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'wheels', 'standard.json'), '{"id":"standard","name":"S","segments":[{"id":"s1","type":"money","value":1}]}')
    writeFileSync(join(dataDir, 'config.env'), 'NUXT_SESSION_SECRET=should-never-be-in-a-backup\n')
    // Backed up from a second, read-only connection while the server holds the database open.
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: '1.0.0-rc.1' })
    expect(backup.manifest.schemaVersion).toBe(LATEST)
    const entries = readTarGz(readFileSync(backup.archive)).map((entry) => entry.path)
    expect(entries).toEqual(['manifest.json', 'database.sqlite', 'content/wheels/standard.json'])
    expect(readFileSync(backup.archive).includes(Buffer.from('should-never-be-in-a-backup'))).toBe(false)
    expect(readFileSync(backup.checksumFile, 'utf8')).toBe(`${createHash('sha256').update(readFileSync(backup.archive)).digest('hex')}  ${backup.archive.split('/').at(-1)}\n`)
    const verified = verifyDataBackup(backup.archive, { latestSchema: LATEST })
    const restoredDb = join(temp.create(), 'check.sqlite')
    writeFileSync(restoredDb, verified.database as Buffer)
    const check = openDatabase(restoredDb, { readonly: true })
    expect(check.prepare('SELECT id FROM games').all()).toEqual([{ id: 'g1' }])
    closeDatabase(check)
  })

  it('refuses a restore while the server runs, restores with the server stopped and keeps the previous state', () => {
    const dataDir = temp.create()
    let runtime = start(dataDir)
    runtime.db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-before', 'lobby', '2026-10-11T00:00:00.000Z', 'AAAAAA')`).run()
    const plan = readyPlans()[0]!
    runtime.lobby.service.changePlan('g-before', { action: 'save', revision: 0, plan })
    mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), '[]')
    writeFileSync(join(dataDir, 'config.env'), 'NUXT_SESSION_SECRET=keep-me\n')
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    runtime.lobby.service.changePlan('g-before', { action: 'remove', revision: 1, name: plan.name })
    runtime.db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-after', 'lobby', '2026-10-11T00:00:00.000Z', 'BBBBBB')`).run()
    writeFileSync(join(dataDir, 'phrases', 'it', 'nuovo.json'), '[]')

    expect(() => restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })).toThrow(/fermarlo prima di ripristinare/)
    stop(runtime)
    const result = restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(result.preRestoreBackup).not.toBeNull()
    expect(readFileSync(join(dataDir, 'config.env'), 'utf8')).toBe('NUXT_SESSION_SECRET=keep-me\n')
    expect(existsSync(join(dataDir, 'phrases', 'it', 'nuovo.json'))).toBe(false)
    expect(readdirSync(dataDir).filter((name) => name.startsWith('.restore'))).toEqual([])
    runtime = start(dataDir)
    expect(runtime.db.prepare('SELECT id FROM games ORDER BY id').all()).toEqual([{ id: 'g-before' }])
    expect(runtime.lobby.service.plans('g-before')).toEqual({ revision: 1, plans: [plan] })
    stop(runtime)
    // The pre-restore backup holds the state that was replaced.
    const undo = verifyDataBackup(result.preRestoreBackup!.archive, { latestSchema: LATEST })
    expect(undo.content.map((entry) => entry.path).sort()).toEqual(['content/phrases/it/facile.json', 'content/phrases/it/nuovo.json'])
  })

  it('round-trips content, editor metadata and editor content backups', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), '[]')
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    writeFileSync(join(dataDir, '.editor', 'meta.json'), serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: true, wheels: false }, retired: { phrases: ['p-old'], hints: [], wheels: [] } }))
    const contentBackupId = createContentBackup(dataDir, 'test', Date.parse('2026-10-11T10:00:00.000Z'))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(backup.manifest.files.map((file) => file.path)).toEqual(expect.arrayContaining(['content/.editor/meta.json', 'content/phrases/it/facile.json', expect.stringMatching(new RegExp(`^content/backups/content/${contentBackupId}/`))]))

    rmSync(join(dataDir, '.editor'), { recursive: true })
    rmSync(join(dataDir, 'backups', 'content'), { recursive: true })
    rmSync(join(dataDir, 'phrases'), { recursive: true })
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(readFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), 'utf8')).toBe('[]')
    const meta = readEditorMeta(dataDir)
    expect(meta.ok && meta.meta.retired.phrases).toEqual(['p-old'])
    expect(listContentBackups(dataDir).map((item) => item.id)).toEqual([contentBackupId])
    expect(loadContentBackup(dataDir, contentBackupId).files.length).toBeGreaterThan(0)
  })

  it('round-trips the content classification (disabled catalogs, personal audiences) and the official customizations', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    const classification = `${JSON.stringify({ format: 'scattafrase-classification', version: 1, phrases: { 'my-1': { audience: 'junior', ageBand: '6-8', familyEligible: true } }, disabledCatalogs: ['classic-fr'] }, null, 2)}\n`
    const overrides = `${JSON.stringify({ format: 'scattafrase-overrides', version: 1, base: { 'it-facile-000001': '0'.repeat(32) } }, null, 2)}\n`
    writeFileSync(join(dataDir, '.editor', 'classification.json'), classification)
    writeFileSync(join(dataDir, '.editor', 'overrides.json'), overrides)
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(backup.manifest.files.map((file) => file.path)).toEqual(expect.arrayContaining(['content/.editor/classification.json', 'content/.editor/overrides.json']))
    rmSync(join(dataDir, '.editor'), { recursive: true })
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(readFileSync(join(dataDir, '.editor', 'classification.json'), 'utf8')).toBe(classification)
    expect(readFileSync(join(dataDir, '.editor', 'overrides.json'), 'utf8')).toBe(overrides)
  })

  it('a backup without the classification (earlier versions) keeps the current classification and customizations', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), '[]')
    const old = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(old.manifest.files.map((file) => file.path)).not.toContain('content/.editor/classification.json')
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    const classification = `${JSON.stringify({ format: 'scattafrase-classification', version: 1, phrases: {}, disabledCatalogs: ['classic-de'] }, null, 2)}\n`
    writeFileSync(join(dataDir, '.editor', 'classification.json'), classification)
    writeFileSync(join(dataDir, '.editor', 'overrides.json'), '{"format":"scattafrase-overrides","version":1,"base":{}}\n')
    const result = restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: old.archive, appVersion: 't', migrations })
    expect(result.keptCurrent).toEqual(['.editor/classification.json', '.editor/overrides.json'])
    expect(readFileSync(join(dataDir, '.editor', 'classification.json'), 'utf8')).toBe(classification)
    expect(existsSync(join(dataDir, '.editor', 'overrides.json'))).toBe(true)
  })

  it('refuses damaged, altered, unsafe and newer-schema backups without changing anything', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    const archive = readFileSync(backup.archive)
    const reseal = (path: string, bytes: Buffer) => {
      writeFileSync(path, bytes)
      writeFileSync(`${path}.sha256`, `${createHash('sha256').update(bytes).digest('hex')}  ${path.split('/').at(-1)}\n`)
    }
    const variant = (name: string) => join(temp.create(), name)
    const restore = (path: string) => restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: path, appVersion: 't', migrations })

    // Corrupted bytes (sidecar no longer matches).
    const corrupted = variant('scattafrase-data-c.tar.gz')
    writeFileSync(corrupted, Buffer.concat([archive.subarray(0, 40), Buffer.from('xx'), archive.subarray(42)]))
    writeFileSync(`${corrupted}.sha256`, readFileSync(backup.checksumFile))
    expect(() => restore(corrupted)).toThrow(/checksum mismatch/)
    // Missing sidecar.
    const bare = variant('scattafrase-data-b.tar.gz')
    writeFileSync(bare, archive)
    expect(() => restore(bare)).toThrow(/File di controllo .* mancante/)
    // Tampered manifest, resealed with a fresh checksum: manifest/content mismatch.
    const entries = readTarGz(archive)
    const manifest = JSON.parse(entries[0]!.content.toString())
    manifest.files.push({ path: 'content/wheels/extra.json', sha256: '0'.repeat(64), bytes: 1 })
    const tampered = variant('scattafrase-data-t.tar.gz')
    reseal(tampered, createTarGz([{ path: 'manifest.json', content: Buffer.from(JSON.stringify(manifest)) }, ...entries.slice(1)], 0))
    expect(() => restore(tampered)).toThrow(/non corrisponde al suo manifesto/)
    // Altered database bytes behind an unchanged manifest.
    const altered = variant('scattafrase-data-a.tar.gz')
    reseal(altered, createTarGz(entries.map((entry) => (entry.path === 'database.sqlite' ? { path: entry.path, content: Buffer.concat([entry.content, Buffer.from('x')]) } : entry)), 0))
    expect(() => restore(altered)).toThrow(/danneggiato/)
    // Traversal entry (hand-made tar) and a symlink entry.
    const header = (path: string, type: string, link = '') => {
      const block = Buffer.alloc(512)
      block.write(path, 0, 100)
      block.write('0000644\0', 100)
      block.write('0000000\0', 108)
      block.write('0000000\0', 116)
      block.write('00000000000\0', 124)
      block.write('00000000000\0', 136)
      block.fill(0x20, 148, 156)
      block.write(type, 156)
      block.write(link, 157)
      block.write('ustar\0', 257)
      block.write('00', 263)
      let sum = 0
      for (const byte of block) sum += byte
      block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
      return block
    }
    const tar = gunzipSync(archive)
    const withEntry = (block: Buffer) => gzipSync(Buffer.concat([tar.subarray(0, tar.length - 1024), block, Buffer.alloc(1024)]))
    const traversal = variant('scattafrase-data-x.tar.gz')
    reseal(traversal, withEntry(header('../../outside.json', '0')))
    expect(() => restore(traversal)).toThrow(/Archivio di backup non sicuro o danneggiato/)
    const symlink = variant('scattafrase-data-s.tar.gz')
    reseal(symlink, withEntry(header('content/wheels/link.json', '2', '/etc/passwd')))
    expect(() => restore(symlink)).toThrow(/Archivio di backup non sicuro o danneggiato/)
    // A backup from a newer schema.
    const newer = variant('scattafrase-data-n.tar.gz')
    reseal(newer, createTarGz([{ path: 'manifest.json', content: Buffer.from(JSON.stringify({ ...JSON.parse(entries[0]!.content.toString()), schemaVersion: LATEST + 1 })) }, ...entries.slice(1)], 0))
    expect(() => restore(newer)).toThrow(/schema database più recente/)
    // A manifest that understates the schema of its database.
    const understated = variant('scattafrase-data-u.tar.gz')
    reseal(understated, createTarGz([{ path: 'manifest.json', content: Buffer.from(JSON.stringify({ ...JSON.parse(entries[0]!.content.toString()), schemaVersion: LATEST - 1 })) }, ...entries.slice(1)], 0))
    expect(() => restore(understated)).toThrow(/non corrisponde al suo database/)
    // Nothing was touched: no pre-restore backup, the original backup is still the only one.
    expect(listDataBackups(dataDir, LATEST).map((item) => item.id)).toEqual([backup.id])
  })

  it('a restore that fails in the middle of the swap is rolled back and the previous state stays usable', () => {
    const dataDir = temp.create()
    let runtime = start(dataDir)
    runtime.db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-old', 'lobby', '2026-10-11T00:00:00.000Z', 'CCCCCC')`).run()
    mkdirSync(join(dataDir, 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'wheels', 'old.json'), 'old')
    stop(runtime)
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    runtime = start(dataDir)
    runtime.db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-current', 'lobby', '2026-10-11T00:00:00.000Z', 'DDDDDD')`).run()
    writeFileSync(join(dataDir, 'wheels', 'current.json'), 'current')
    stop(runtime)

    // Fail when the staged database is moved into place (the last step), after every other item was swapped.
    let error: unknown
    try {
      restoreDataBackup({
        dataDir,
        databasePath: dbPath(dataDir),
        archivePath: backup.archive,
        appVersion: 't',
        migrations,
        rename: (from, to) => {
          if (to === dbPath(dataDir) && from.includes('.restore-')) throw new Error('simulated I/O error')
          renameSync(from, to)
        }
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DataBackupError)
    expect((error as Error).message).toMatch(/annullato \(rolled back\): i dati sono invariati\. Lo stato attuale è stato salvato prima in scattafrase-data-.*-pre-restore\.tar\.gz\. simulated I\/O error/)
    expect(readdirSync(dataDir).filter((name) => name.startsWith('.restore'))).toEqual([])
    expect(readdirSync(join(dataDir, 'wheels')).sort()).toEqual(['current.json', 'old.json'])
    runtime = start(dataDir)
    expect(runtime.db.prepare('SELECT id FROM games ORDER BY id').all()).toEqual([{ id: 'g-current' }, { id: 'g-old' }])
    stop(runtime)
    // The documented recovery (restore again with the server stopped) succeeds.
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(readdirSync(join(dataDir, 'wheels'))).toEqual(['old.json'])
  })
})

describe('review round 1 regressions', () => {
  const startError = (run: () => unknown): Error => {
    try {
      run()
    } catch (error) {
      return error as Error
    }
    throw new Error('expected a startup error')
  }

  it('a crash loop on a failed migration keeps the backup the previous release can restore', () => {
    const dataDir = legacyInstallation()
    const broken = [...sources, { fileName: String(LATEST + 1).padStart(4,'0') + '_broken.sql', sql: 'CREATE TABLE broken (' }]
    for (let attempt = 0; attempt < 4; attempt++) {
      expect(startError(() => start(dataDir, { migrations: broken }))).toBeInstanceOf(StartupError)
    }
    // Latest committed, next failed: one backup of the schema-7 state, one of the latest state, no pile-up.
    expect(schemaOf(dataDir)).toBe(LATEST)
    const preMigration = () => listDataBackups(dataDir, LATEST).filter((backup) => backup.reason === 'pre-migration')
    expect(preMigration().map((backup) => backup.schemaVersion).sort((a,b) => Number(a)-Number(b))).toEqual([7, LATEST])
    // Retention never removes pre-migration backups, however many manual backups follow.
    for (let i = 0; i < 12; i++) createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(preMigration()).toHaveLength(2)
    expect(listDataBackups(dataDir, LATEST).filter((backup) => backup.reason === 'manual')).toHaveLength(10)
  })

  it('backup ids keep their order when the clock goes back, and a new backup is never pruned', () => {
    const dataDir = temp.create()
    const now = Date.parse('2026-10-11T12:00:00.000Z')
    for (let i = 0; i < 10; i++) createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't', now: now + i })
    const behind = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'pre-restore', appVersion: 't', now: now - 60 * 60 * 1000 })
    expect(existsSync(behind.archive)).toBe(true)
    expect(listDataBackups(dataDir, LATEST)[0]?.id).toBe(behind.id)
  })

  it('restoring the oldest kept backup never deletes it, also when the restore fails', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    const oldest = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    for (let i = 0; i < 9; i++) createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(() =>
      restoreDataBackup({
        dataDir,
        databasePath: dbPath(dataDir),
        archivePath: oldest.archive,
        appVersion: 't',
        migrations,
        rename: () => {
          throw new Error('simulated EBUSY')
        }
      })
    ).toThrow(/annullato \(rolled back\): i dati sono invariati/)
    expect(existsSync(oldest.archive)).toBe(true)
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: oldest.archive, appVersion: 't', migrations })
    expect(existsSync(oldest.archive)).toBe(true)
  })

  it('refuses a restore that would delete files the backup does not manage', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    mkdirSync(join(dataDir, 'games', 'archive'), { recursive: true })
    writeFileSync(join(dataDir, 'games', 'archive', 'season1.csv'), 'mine')
    mkdirSync(join(dataDir, 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'wheels', 'NOTES.txt'), 'mine')
    expect(() => restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })).toThrow(/"games\/archive\/season1.csv", "wheels\/NOTES.txt".*Spostarli fuori/)
    expect(readFileSync(join(dataDir, 'games', 'archive', 'season1.csv'), 'utf8')).toBe('mine')
    expect(listDataBackups(dataDir, LATEST)).toHaveLength(1)
  })

  it('holds the lock during the restore: a server cannot start in the middle of it', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    let midSwap: unknown = 'not reached'
    restoreDataBackup({
      dataDir,
      databasePath: dbPath(dataDir),
      archivePath: backup.archive,
      appVersion: 't',
      migrations,
      rename: (from, to) => {
        if (midSwap === 'not reached') midSwap = startError(() => start(dataDir))
        renameSync(from, to)
      }
    })
    expect(midSwap).toBeInstanceOf(StartupError)
    expect((midSwap as Error).message).toMatch(/Un altro server ScattaFrase sta usando questa directory dati/)
    expect(inspectServerLock(dataDir).state).toBe('free')
    stop(start(dataDir))
  })

  it('an interrupted restore blocks the next start until a restore completes', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    // As left by a power loss in the middle of the swap.
    writeFileSync(join(dataDir, RESTORE_MARKER_FILE), '{}')
    expect(startError(() => start(dataDir)).message).toMatch(/interrupted data restore/)
    expect(inspectServerLock(dataDir).state).toBe('free')
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(existsSync(join(dataDir, RESTORE_MARKER_FILE))).toBe(false)
    stop(start(dataDir))
  })

  it('backs up only managed content names, so every backup it reports can be verified', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, 'backups', 'content', '20261011T100000000Z-abcdef', 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'backups', 'content', '20261011T100000000Z-abcdef', 'wheels', 'standard.json'), '{}')
    writeFileSync(join(dataDir, 'backups', 'content', '20261011T100000000Z-abcdef', 'wheels', 'standard+copy.json'), '{}')
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(backup.manifest.files.map((file) => file.path)).toEqual(['content/backups/content/20261011T100000000Z-abcdef/wheels/standard.json'])
    expect(verifyDataBackup(backup.archive, { latestSchema: LATEST }).content).toHaveLength(1)
  })

  it('in a release installation the server needs the validated data directory of the tooling', () => {
    const app = temp.create()
    writeFileSync(join(app, 'RELEASE.json'), '{}')
    const dataDir = temp.create()
    const run = (env: Record<string, string>) => startError(() => startServerRuntime({ env: { NUXT_SESSION_SECRET: secret, ...env }, mode: 'production', cwd: app, migrations: sources, logSink: () => {} }))
    expect(run({}).message).toMatch(/bootstrap\/start/)
    expect(run({ SCATTAFRASE_DATA_DIR: join(app, 'data') }).message).toMatch(/fuori dalla cartella/)
    expect(run({ SCATTAFRASE_DATA_DIR: dataDir }).message).toMatch(/config\.env manca/)
    writeFileSync(join(dataDir, 'config.env'), `NUXT_SESSION_SECRET=${secret}\n`)
    expect(run({ SCATTAFRASE_DATA_DIR: dataDir, SCATTAFRASE_DB: join(dataDir, 'x.sqlite') }).message).toMatch(/SCATTAFRASE_DB non è ammesso/)
    writeFileSync(join(dataDir, 'config.env'), `SCATTAFRASE_DB=/elsewhere.sqlite\n`)
    expect(run({ SCATTAFRASE_DATA_DIR: dataDir }).message).toMatch(/non deve impostare SCATTAFRASE_DB/)
    writeFileSync(join(dataDir, 'config.env'), `NUXT_SESSION_SECRET=${secret}\n`)
    const runtime = startServerRuntime({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: dataDir }, mode: 'production', cwd: app, migrations: sources, logSink: () => {} })
    runtimes.push(runtime)
    expect(runtime.schemaVersion).toBe(LATEST)
  })
})

describe('review round 2 regressions', () => {
  const startError = (run: () => unknown): Error => {
    try {
      run()
    } catch (error) {
      return error as Error
    }
    throw new Error('expected a startup error')
  }

  it('invalid editor metadata never blocks a backup or an upgrade (the server tolerates it too)', () => {
    const dataDir = legacyInstallation()
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    writeFileSync(join(dataDir, '.editor', 'meta.json'), JSON.stringify({ ...emptyEditorMeta(), extra: true }))
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    expect(verifyDataBackup(backup.archive, { latestSchema: LATEST }).warnings).toEqual([expect.stringMatching(/I metadati dell.editor nel backup non sono validi/)])
    const runtime = start(dataDir)
    expect(runtime.schemaVersion).toBe(LATEST)
    stop(runtime)
  })

  it('a pre-migration backup is reused only if it still verifies completely', () => {
    const dataDir = legacyInstallation()
    const broken = [...sources, { fileName: String(LATEST + 1).padStart(4,'0') + '_broken.sql', sql: 'CREATE TABLE broken (' }]
    startError(() => start(dataDir, { migrations: broken }))
    startError(() => start(dataDir, { migrations: broken }))
    const atLatest = () => listDataBackups(dataDir, LATEST + 1).filter((backup) => backup.reason === 'pre-migration' && backup.schemaVersion === LATEST)
    expect(atLatest()).toHaveLength(1)
    // A crash emptied its checksum file: the next attempt writes a new, valid one instead of reusing it.
    writeFileSync(`${atLatest()[0]!.archive}.sha256`, '')
    startError(() => start(dataDir, { migrations: broken }))
    const preMigration = listDataBackups(dataDir, LATEST + 1).filter((backup) => backup.reason === 'pre-migration')
    // Schema 7, the damaged schema-8 one (kept, never pruned) and a new valid schema-8 one.
    expect(preMigration).toHaveLength(3)
    expect(preMigration.filter((backup) => backup.valid).map((backup) => backup.schemaVersion).sort((a,b) => Number(a)-Number(b))).toEqual([7, LATEST])
  })

  it('an interrupted restore blocks manual backups and migrations, and a new restore keeps the earlier pre-restore backup', () => {
    const dataDir = legacyInstallation()
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    const before = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'pre-restore', appVersion: 't' })
    writeFileSync(join(dataDir, RESTORE_MARKER_FILE), JSON.stringify({ tag: 'x', archive: 'a', preRestoreBackup: before.archive.split('/').at(-1) }))
    expect(() => createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })).toThrow(RestoreInProgressError)
    const db = openDatabase(dbPath(dataDir))
    try {
      expect(() => migrateWithBackup(db, { dataDir, databasePath: dbPath(dataDir), databaseExisted: true, migrations, appVersion: 't' })).toThrow(/interrupted data restore.*lo stato precedente è nel backup scattafrase-data-.*-pre-restore\.tar\.gz/)
    } finally {
      closeDatabase(db)
    }
    expect(schemaOf(dataDir)).toBe(7)
    expect(startError(() => start(dataDir)).message).toMatch(/lo stato precedente è nel backup scattafrase-data-/)
    const result = restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(result.preRestoreBackup?.archive).toBe(before.archive)
    expect(listDataBackups(dataDir, LATEST).filter((item) => item.reason === 'pre-restore')).toHaveLength(1)
    stop(start(dataDir))
  })

  it('operating-system metadata and editor staging leftovers do not block a restore', () => {
    const dataDir = temp.create()
    stop(start(dataDir))
    mkdirSync(join(dataDir, 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'wheels', 'mia.json'), '{"v":1}')
    const backup = createDataBackup({ dataDir, databasePath: dbPath(dataDir), reason: 'manual', appVersion: 't' })
    writeFileSync(join(dataDir, 'wheels', '.DS_Store'), 'x')
    writeFileSync(join(dataDir, 'wheels', 'Thumbs.db'), 'x')
    mkdirSync(join(dataDir, 'backups', 'content', '.staging-20261011T100000000Z-abcdef', 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'backups', 'content', '.staging-20261011T100000000Z-abcdef', 'wheels', 'mia.json'), '{}')
    restoreDataBackup({ dataDir, databasePath: dbPath(dataDir), archivePath: backup.archive, appVersion: 't', migrations })
    expect(readFileSync(join(dataDir, 'wheels', 'mia.json'), 'utf8')).toBe('{"v":1}')
  })

  it('in a release installation the operator sees the release message first, even without a session secret', () => {
    const app = temp.create()
    writeFileSync(join(app, 'RELEASE.json'), '{}')
    const error = startError(() => startServerRuntime({ env: {}, mode: 'production', cwd: app, migrations: sources, logSink: () => {} }))
    expect(error.message).toMatch(/avviare il server con bootstrap\/start/)
  })
})

