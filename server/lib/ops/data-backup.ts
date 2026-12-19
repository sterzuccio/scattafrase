import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { CONTENT_SEGMENT_PATTERN } from '../../../shared/content/editor.ts'
import { EditorMetaSchema, EDITOR_META_FILE } from '../content/meta.ts'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../db/connection.ts'
import { planMigrations, readAppliedMigrations, type Migration } from '../db/migrations.ts'
import { acquireServerLock, inspectServerLock, ServerLockError } from './server-lock.ts'
import { createTarGz, readTarGz, TarError, type TarEntry } from './tar.ts'

/**
 * Full data backup and offline restore.
 *
 * A backup is one `spinphrase-data-<id>-<reason>.tar.gz` in
 * `<data>/backups/data/` plus a `.sha256` sidecar:
 * - `database.sqlite`: a consistent snapshot of the live database taken
 *   with `VACUUM INTO` (one read transaction, WAL-safe, works while the
 *   server runs; never a copy of the WAL/SHM files), checked with
 *   `PRAGMA integrity_check`;
 * - `content/...`: every managed content file (phrases, wheels, games,
 *   presets, editor metadata, editor content backups), read twice and
 *   compared so a concurrent editor write is never captured half way;
 * - `manifest.json`: format, versions (application and schema, the latter
 *   read from the snapshot itself), reason and the SHA-256 of every file.
 * Never included: `config.env`/`.env` (secrets), the server lock, the editor
 * journal, temporary files, other data backups. Every new archive is read
 * back and verified before it is reported as created.
 *
 * Retention: the last 10 `manual` and `pre-restore` backups; `pre-migration`
 * backups (the way back to a previous release) are never pruned
 * automatically, and a start that retries the same pending migrations on
 * unchanged data reuses the existing one instead of piling up copies.
 *
 * Restore holds the data-directory lock for its whole duration (refused while
 * a server or another tool owns it): archive checksum, safe tar parsing (no
 * traversal, no links), manifest, hashes, database integrity and schema
 * compatibility are all verified before anything is touched; managed folders
 * holding unmanaged files are refused; then the current state is backed up
 * and the managed items are swapped in with renames, rolled back on failure.
 * A marker file makes an interrupted swap visible to the next start.
 * Secrets and the data backups are never touched.
 */

export const DATA_BACKUPS_DIR = 'backups/data'
export const DATA_BACKUP_RETENTION = 10
/** Present only while a restore swaps files; the server refuses to start while it exists. */
export const RESTORE_MARKER_FILE = '.restore-in-progress'

export type RestoreMarker = { preRestoreBackup: string | null }

/** The restore left unfinished in this data directory, or null. */
export function readRestoreMarker(dataDir: string): RestoreMarker | null {
  const path = join(dataDir, RESTORE_MARKER_FILE)
  if (!existsSync(path)) return null
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as { preRestoreBackup?: unknown }
    const name = typeof value.preRestoreBackup === 'string' && ARCHIVE_NAME.test(value.preRestoreBackup) ? value.preRestoreBackup : null
    return { preRestoreBackup: name }
  } catch {
    return { preRestoreBackup: null }
  }
}

export class RestoreInProgressError extends Error {
  constructor(dataDir: string) {
    const marker = readRestoreMarker(dataDir)
    super(
      `An interrupted data restore was found in the data directory: run the restore again with the server stopped (docs/OPERATIONS.md, section 3)${marker?.preRestoreBackup ? `; the state before it is in ${marker.preRestoreBackup}` : ''}.`
    )
    this.name = 'RestoreInProgressError'
  }
}
// Archives written under the earlier naming stay listable and restorable.
const ARCHIVE_PREFIX = 'spinphrase-data-'
const ID_PATTERN = '\\d{8}T\\d{9}Z-[0-9a-f]{6}'
const ARCHIVE_NAME = new RegExp(`^(?:spinphrase|wheel-game)-data-(${ID_PATTERN})-(manual|pre-migration|pre-restore)\\.tar\\.gz$`)
export const BACKUP_ID = new RegExp(`^${ID_PATTERN}$`)
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024
/** Decompressed size allowed per compressed byte (bounds gzip bombs; real backups stay far below). */
const MAX_EXPANSION = 200

export type BackupReason = 'manual' | 'pre-migration' | 'pre-restore'

const ManifestSchema = z.strictObject({
  format: z.literal('wheel-game-data-backup'),
  version: z.literal(1),
  id: z.string().regex(BACKUP_ID),
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  reason: z.enum(['manual', 'pre-migration', 'pre-restore']),
  appVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/),
  schemaVersion: z.number().int().nonnegative(),
  database: z.strictObject({ path: z.literal('database.sqlite'), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().nonnegative() }).nullable(),
  files: z.array(z.strictObject({ path: z.string().min(1).max(250), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().nonnegative() })).max(100_000)
})

export type DataBackupManifest = z.infer<typeof ManifestSchema>

export class DataBackupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DataBackupError'
  }
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

export const archiveName = (id: string, reason: BackupReason) => `${ARCHIVE_PREFIX}${id}-${reason}.tar.gz`

function idMs(id: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id)
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])) : 0
}

function archiveNames(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => ARCHIVE_NAME.test(name)).sort() : []
}

/**
 * New backup id, always after every existing one (names sort in creation
 * order even when the clock went back, e.g. a Raspberry Pi without a clock).
 */
function newId(dir: string, now: number): string {
  const newest = archiveNames(dir).at(-1)
  const ms = Math.max(now, newest ? idMs((ARCHIVE_NAME.exec(newest) as RegExpExecArray)[1] as string) + 1 : 0)
  return `${new Date(ms).toISOString().replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`
}

/** Archive paths a backup may hold; anything else in the managed folders is not Caccia alla Frase data. */
const CONTENT_PATH = /^content\/(phrases\/[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_-]{0,63}\.json|(wheels|games|presets)\/[a-z0-9][a-z0-9_-]{0,63}\.json|\.editor\/meta\.json|backups\/content\/\d{8}T\d{9}Z-[0-9a-f]{6}\/[A-Za-z0-9_./-]+\.json)$/

/** Managed content paths (relative to the data directory), in a stable order. */
export function managedContentPaths(dataDir: string): string[] {
  const out: string[] = []
  const segment = CONTENT_SEGMENT_PATTERN
  const entries = (dir: string) => (existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir, { withFileTypes: true }) : [])
  const json = (name: string) => name.endsWith('.json') && segment.test(name.slice(0, -5))
  for (const language of entries(join(dataDir, 'phrases'))) {
    if (!language.isDirectory() || !segment.test(language.name)) continue
    for (const file of entries(join(dataDir, 'phrases', language.name))) if (file.isFile() && json(file.name)) out.push(`phrases/${language.name}/${file.name}`)
  }
  for (const kind of ['wheels', 'games', 'presets']) {
    for (const file of entries(join(dataDir, kind))) if (file.isFile() && json(file.name)) out.push(`${kind}/${file.name}`)
  }
  if (existsSync(join(dataDir, EDITOR_META_FILE)) && lstatSync(join(dataDir, EDITOR_META_FILE)).isFile()) out.push(EDITOR_META_FILE)
  const contentBackups = join(dataDir, 'backups', 'content')
  for (const backup of entries(contentBackups)) {
    if (!backup.isDirectory() || !/^\d{8}T\d{9}Z-[0-9a-f]{6}$/.test(backup.name)) continue
    const walk = (dir: string, rel: string): void => {
      for (const entry of entries(dir)) {
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) walk(join(dir, entry.name), `${rel}/${entry.name}`)
        else if (entry.isFile() && entry.name.endsWith('.json')) out.push(`${rel}/${entry.name}`)
      }
    }
    walk(join(contentBackups, backup.name), `backups/content/${backup.name}`)
  }
  return out.filter((path) => CONTENT_PATH.test(`content/${path}`)).sort()
}

/** Folders a restore replaces as a whole (the editor metadata file is replaced alone). */
const MANAGED_FOLDERS = ['phrases', 'wheels', 'games', 'presets', 'backups/content']
const MANAGED_ITEMS = [...MANAGED_FOLDERS, EDITOR_META_FILE]

/** Temporary file of an interrupted content editor write (removed by the next server start). */
const EDITOR_TEMP = /^\..+\.[0-9a-f]{16}\.tmp$/
/** Operating-system metadata files, never content. */
const OS_METADATA = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/i
/** Staging folder of an interrupted content-editor backup (`backups/content/.staging-*`). */
const EDITOR_STAGING = /^backups\/content\/\.staging-[^/]+$/

/** Files, links or other entries inside the managed folders that are not managed content (relative paths). */
export function unmanagedEntries(dataDir: string): string[] {
  const managed = new Set(managedContentPaths(dataDir))
  const found: string[] = []
  const walk = (rel: string): void => {
    const path = join(dataDir, rel)
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      // Leftovers of the editor's own interrupted backups are disposable.
      if (EDITOR_STAGING.test(rel)) return
      for (const name of readdirSync(path)) walk(`${rel}/${name}`)
    } else if (!managed.has(rel) && !(stat.isFile() && (EDITOR_TEMP.test(basename(rel)) || OS_METADATA.test(basename(rel))))) {
      found.push(rel)
    }
  }
  for (const folder of MANAGED_FOLDERS) {
    const path = join(dataDir, folder)
    if (!existsSync(path)) continue
    if (!lstatSync(path).isDirectory()) found.push(folder)
    else walk(folder)
  }
  return found.sort()
}

function fingerprint(dataDir: string, paths: readonly string[]): string {
  return paths
    .map((path) => {
      const stat = statSync(join(dataDir, path))
      return `${path}:${stat.ino}:${stat.size}:${stat.mtimeMs}`
    })
    .join('\n')
}

const JOURNAL = join('.editor', 'journal.json')

/** Content files read consistently: no editor write pending and nothing changed while reading (retried). */
function readContentSnapshot(dataDir: string): TarEntry[] {
  const pending = () => existsSync(join(dataDir, JOURNAL))
  for (let attempt = 0; attempt < 5; attempt++) {
    if (pending()) throw new DataBackupError('A content write is still pending (editor journal): restart the server, then back up again.')
    const paths = managedContentPaths(dataDir)
    const before = fingerprint(dataDir, paths)
    const entries = paths.map((path) => ({ path: `content/${path}`, content: readFileSync(join(dataDir, path)) }))
    if (!pending() && fingerprint(dataDir, managedContentPaths(dataDir)) === before) return entries
  }
  throw new DataBackupError('The content kept changing during the backup: try again when nobody is editing.')
}

function writeDurable(path: string, data: Buffer | string): void {
  const fd = openSync(path, 'wx', 0o600)
  try {
    const buffer = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    let offset = 0
    while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Best effort: makes renames inside `dir` durable (not supported everywhere, e.g. Windows). */
function fsyncDir(dir: string): void {
  try {
    const fd = openSync(dir, 'r')
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  } catch {
    // Not supported on this platform.
  }
}

/** Consistent database snapshot (VACUUM INTO a temporary file next to the backups), integrity-checked; schema read from the copy. */
function snapshotDatabase(db: SqliteDatabase, workDir: string): { bytes: Buffer; schemaVersion: number } {
  const target = join(workDir, `.snapshot-${randomBytes(6).toString('hex')}.sqlite`)
  try {
    db.prepare('VACUUM INTO ?').run(target)
    const copy = openDatabase(target, { readonly: true })
    let schemaVersion = 0
    try {
      const result = copy.pragma('integrity_check', { simple: true })
      if (result !== 'ok') throw new DataBackupError('The database snapshot failed the integrity check.')
      try {
        schemaVersion = readAppliedMigrations(copy).reduce((max, migration) => Math.max(max, migration.version), 0)
      } catch {
        schemaVersion = 0
      }
    } finally {
      closeDatabase(copy)
    }
    return { bytes: readFileSync(target), schemaVersion }
  } finally {
    rmSync(target, { force: true })
  }
}

export type CreatedBackup = { id: string; archive: string; checksumFile: string; manifest: DataBackupManifest; reused: boolean }

function verifiedManifest(archivePath: string): DataBackupManifest | null {
  try {
    return verifyDataBackup(archivePath, { latestSchema: Number.MAX_SAFE_INTEGER }).manifest
  } catch {
    return null
  }
}

const sameData = (a: DataBackupManifest, b: Omit<DataBackupManifest, 'id' | 'createdAt' | 'reason' | 'appVersion'>) =>
  a.schemaVersion === b.schemaVersion && JSON.stringify(a.database) === JSON.stringify(b.database) && JSON.stringify(a.files) === JSON.stringify(b.files)

/**
 * Creates a full data backup. `db` is an open connection to the live
 * database (server startup) or null to open it read-only here (CLI); a
 * missing database file gives a backup without database. `protect` lists
 * archives that retention must keep (e.g. the archive being restored).
 */
export function createDataBackup(options: {
  dataDir: string
  databasePath: string
  db?: SqliteDatabase | null
  reason: BackupReason
  appVersion: string
  now?: number
  protect?: string[]
}): CreatedBackup {
  const now = options.now ?? Date.now()
  // A half-swapped data directory is not a state worth saving (the restore keeps its own backup).
  if (options.reason !== 'pre-restore' && existsSync(join(options.dataDir, RESTORE_MARKER_FILE))) throw new RestoreInProgressError(options.dataDir)
  const dir = join(options.dataDir, DATA_BACKUPS_DIR)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let database: Buffer | null = null
  let schemaVersion = 0
  if (options.databasePath !== ':memory:' && (options.db || existsSync(options.databasePath))) {
    const db = options.db ?? openDatabase(options.databasePath, { readonly: true })
    try {
      const snapshot = snapshotDatabase(db, dir)
      database = snapshot.bytes
      schemaVersion = snapshot.schemaVersion
    } finally {
      if (!options.db) closeDatabase(db)
    }
  }
  const content = readContentSnapshot(options.dataDir)
  const data = {
    format: 'wheel-game-data-backup' as const,
    version: 1 as const,
    schemaVersion,
    database: database ? { path: 'database.sqlite' as const, sha256: sha256(database), bytes: database.length } : null,
    files: content.map((entry) => ({ path: entry.path, sha256: sha256(entry.content), bytes: entry.content.length }))
  }

  // A start retrying the same pending migrations on unchanged data keeps the existing pre-migration
  // backup, provided it still verifies completely (otherwise a new one is written).
  if (options.reason === 'pre-migration') {
    const newest = archiveNames(dir).filter((name) => name.endsWith('-pre-migration.tar.gz')).at(-1)
    const existing = newest ? verifiedManifest(join(dir, newest)) : null
    if (newest && existing && sameData(existing, data)) {
      return { id: existing.id, archive: join(dir, newest), checksumFile: join(dir, `${newest}.sha256`), manifest: existing, reused: true }
    }
  }

  const id = newId(dir, now)
  const manifest: DataBackupManifest = { ...data, id, createdAt: new Date(now).toISOString(), reason: options.reason, appVersion: options.appVersion }
  const entries: TarEntry[] = [
    { path: 'manifest.json', content: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
    ...(database ? [{ path: 'database.sqlite', content: database }] : []),
    ...content
  ]
  const archive = createTarGz(entries, Math.floor(now / 1000))
  if (archive.length > MAX_ARCHIVE_BYTES) throw new DataBackupError('The data backup would be larger than 1 GiB: not supported.')
  const name = archiveName(id, options.reason)
  const archivePath = join(dir, name)
  const checksumPath = `${archivePath}.sha256`
  const tmp = join(dir, `.${name}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    writeDurable(tmp, archive)
    renameSync(tmp, archivePath)
    writeDurable(checksumPath, `${sha256(archive)}  ${name}\n`)
    fsyncDir(dir)
  } catch (error) {
    rmSync(tmp, { force: true })
    rmSync(archivePath, { force: true })
    throw new DataBackupError(`Cannot write the data backup: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  // Read back what is on disk: a backup is only reported when it can be restored structurally.
  try {
    verifyDataBackup(archivePath, { latestSchema: Number.MAX_SAFE_INTEGER })
  } catch (error) {
    rmSync(archivePath, { force: true })
    rmSync(checksumPath, { force: true })
    throw new DataBackupError(`The data backup could not be verified after writing: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  pruneDataBackups(options.dataDir, DATA_BACKUP_RETENTION, [archivePath, ...(options.protect ?? [])])
  return { id, archive: archivePath, checksumFile: checksumPath, manifest, reused: false }
}

/**
 * Keeps the most recent `manual` and `pre-restore` backups (with their
 * checksum files); `pre-migration` backups and `protect`ed archives are never
 * removed here.
 */
export function pruneDataBackups(dataDir: string, keep = DATA_BACKUP_RETENTION, protect: readonly string[] = []): number {
  const dir = join(dataDir, DATA_BACKUPS_DIR)
  if (!existsSync(dir)) return 0
  const kept = new Set(protect.map((path) => basename(path)))
  const prunable = archiveNames(dir)
    .filter((name) => !name.endsWith('-pre-migration.tar.gz'))
    .reverse()
  let removed = 0
  for (const name of prunable.slice(keep)) {
    if (kept.has(name)) continue
    rmSync(join(dir, name), { force: true })
    rmSync(join(dir, `${name}.sha256`), { force: true })
    removed++
  }
  // Leftovers of interrupted backups; recent ones may belong to a backup still running.
  const hourAgo = Date.now() - 60 * 60 * 1000
  for (const name of readdirSync(dir)) {
    if (!/^\..*\.tmp$|^\.(snapshot|probe)-[0-9a-f]+\.sqlite$/.test(name)) continue
    try {
      if (statSync(join(dir, name)).mtimeMs < hourAgo) rmSync(join(dir, name), { force: true })
    } catch {
      // Already gone.
    }
  }
  return removed
}

export type ListedBackup = { id: string; archive: string; createdAt: string | null; reason: string; appVersion: string | null; schemaVersion: number | null; valid: boolean; error: string | null }

export function listDataBackups(dataDir: string, latestSchema: number): ListedBackup[] {
  const dir = join(dataDir, DATA_BACKUPS_DIR)
  return archiveNames(dir)
    .reverse()
    .map((name) => {
      const archive = join(dir, name)
      const [, id, reason] = ARCHIVE_NAME.exec(name) as unknown as [string, string, string]
      try {
        const checked = verifyDataBackup(archive, { latestSchema })
        return { id, archive, createdAt: checked.manifest.createdAt, reason, appVersion: checked.manifest.appVersion, schemaVersion: checked.manifest.schemaVersion, valid: true, error: null }
      } catch (error) {
        return { id, archive, createdAt: null, reason, appVersion: null, schemaVersion: null, valid: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
}

/** The archive of backup `id` in this data directory, or null. */
export function findDataBackup(dataDir: string, id: string): string | null {
  const name = archiveNames(join(dataDir, DATA_BACKUPS_DIR)).find((candidate) => (ARCHIVE_NAME.exec(candidate) as RegExpExecArray)[1] === id)
  return name ? join(dataDir, DATA_BACKUPS_DIR, name) : null
}

export type VerifiedBackup = { manifest: DataBackupManifest; database: Buffer | null; content: TarEntry[]; warnings: string[] }

/**
 * Full verification of a backup archive without touching any data:
 * checksum sidecar (required), safe tar parsing with bounded expansion,
 * strict manifest (also against the reason in the file name), exact file set
 * and hashes, content paths, editor metadata and schema version not newer
 * than this application (`latestSchema`). With `database`, the database
 * itself is also opened from a probe copy in `workDir`: integrity check,
 * migrations known to this build, schema version equal to the manifest.
 */
export function verifyDataBackup(archivePath: string, options: { latestSchema: number; database?: { migrations: Migration[]; workDir: string } }): VerifiedBackup {
  const name = basename(archivePath)
  if (!existsSync(archivePath) || !lstatSync(archivePath).isFile()) throw new DataBackupError('Backup archive not found (or not a regular file).')
  if (statSync(archivePath).size > MAX_ARCHIVE_BYTES) throw new DataBackupError('Backup archive too large.')
  const checksumPath = `${archivePath}.sha256`
  if (!existsSync(checksumPath)) throw new DataBackupError(`Missing checksum file ${basename(checksumPath)}: copy it together with the archive.`)
  const archive = readFileSync(archivePath)
  const recorded = readFileSync(checksumPath, 'utf8').trim().split(/\s+/)
  if (recorded[0] !== sha256(archive) || (recorded[1] !== undefined && recorded[1] !== name)) throw new DataBackupError('Backup checksum mismatch: the archive is damaged or altered.')
  let entries: TarEntry[]
  try {
    entries = readTarGz(archive, { maxEntries: 100_002, maxTotalBytes: Math.min(2 * MAX_ARCHIVE_BYTES, archive.length * MAX_EXPANSION + 64 * 1024 * 1024) })
  } catch (error) {
    throw new DataBackupError(`Unsafe or damaged backup archive: ${error instanceof TarError ? error.message : 'unreadable'}`)
  }
  const byPath = new Map(entries.map((entry) => [entry.path, entry]))
  const manifestEntry = byPath.get('manifest.json')
  if (!manifestEntry) throw new DataBackupError('Backup manifest missing.')
  let manifest: DataBackupManifest
  try {
    manifest = ManifestSchema.parse(JSON.parse(manifestEntry.content.toString('utf8')))
  } catch {
    throw new DataBackupError('Backup manifest invalid or altered.')
  }
  const named = ARCHIVE_NAME.exec(name)
  if (named && (named[1] !== manifest.id || named[2] !== manifest.reason)) throw new DataBackupError('Backup file name does not match its manifest.')
  const expected = new Set(['manifest.json', ...(manifest.database ? ['database.sqlite'] : []), ...manifest.files.map((file) => file.path)])
  if (expected.size !== entries.length || entries.some((entry) => !expected.has(entry.path))) throw new DataBackupError('Backup content does not match its manifest.')
  for (const file of manifest.files) {
    if (!CONTENT_PATH.test(file.path)) throw new DataBackupError(`Unexpected path in backup: ${JSON.stringify(file.path)}`)
    const entry = byPath.get(file.path) as TarEntry
    if (entry.content.length !== file.bytes || sha256(entry.content) !== file.sha256) throw new DataBackupError(`Backup file damaged: ${file.path}`)
  }
  // Invalid editor metadata is tolerated like the server does (the editor refuses writes until it is fixed).
  const warnings: string[] = []
  const meta = byPath.get(`content/${EDITOR_META_FILE}`)
  if (meta && !EditorMetaSchema.safeParse(safeJson(meta.content)).success) warnings.push('Editor metadata in the backup is invalid: after a restore the content editor refuses changes until it is fixed.')
  if (manifest.schemaVersion > options.latestSchema) throw new DataBackupError(`Backup from a newer database schema (${manifest.schemaVersion} > ${options.latestSchema}): use the matching or a newer application release.`)
  let database: Buffer | null = null
  if (manifest.database) {
    database = (byPath.get('database.sqlite') as TarEntry).content
    if (database.length !== manifest.database.bytes || sha256(database) !== manifest.database.sha256) throw new DataBackupError('Backup database damaged.')
    if (options.database) checkDatabaseBytes(database, options.database.workDir, options.database.migrations, manifest.schemaVersion)
  }
  return { manifest, database, content: entries.filter((entry) => entry.path.startsWith('content/')), warnings }
}

function safeJson(content: Buffer): unknown {
  try {
    return JSON.parse(content.toString('utf8'))
  } catch {
    return null
  }
}

/** Database bytes checked like a real database: integrity and migrations known to this build. */
function checkDatabaseBytes(bytes: Buffer, workDir: string, migrations: Migration[], expectedSchema: number): void {
  const probe = join(workDir, `.probe-${randomBytes(6).toString('hex')}.sqlite`)
  writeDurable(probe, bytes)
  try {
    const db = openDatabase(probe, { readonly: true })
    try {
      if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new DataBackupError('Backup database failed the integrity check.')
      const applied = readAppliedMigrations(db)
      planMigrations(migrations, applied)
      const version = applied.reduce((max, migration) => Math.max(max, migration.version), 0)
      if (version !== expectedSchema) throw new DataBackupError(`Backup manifest does not match its database (schema ${expectedSchema} declared, ${version} found).`)
    } catch (error) {
      if (error instanceof DataBackupError) throw error
      throw new DataBackupError(`Backup database is not compatible with this release: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      closeDatabase(db)
    }
  } finally {
    rmSync(probe, { force: true })
  }
}

export type RestoreResult = { restored: DataBackupManifest; preRestoreBackup: CreatedBackup | null }

/**
 * Offline restore. Holds the data-directory lock throughout (refused while a
 * server or another tool owns it); every check runs before any change;
 * unmanaged files in the managed folders are refused; the current state is
 * backed up first; the swap is done with renames under a marker file and
 * rolled back on failure.
 */
export function restoreDataBackup(options: {
  dataDir: string
  databasePath: string
  archivePath: string
  appVersion: string
  migrations: Migration[]
  now?: number
  /** Replaceable only to simulate a failure in the middle of the swap (tests). */
  rename?: (from: string, to: string) => void
}): RestoreResult {
  const running = inspectServerLock(options.dataDir)
  if (running.state === 'active') throw new DataBackupError(`A Caccia alla Frase server is running on this data directory${running.info ? ` (pid ${running.info.pid})` : ''}: stop it before restoring.`)
  let releaseLock: () => void
  try {
    releaseLock = acquireServerLock(options.dataDir, options.appVersion)
  } catch (error) {
    throw new DataBackupError(`${error instanceof ServerLockError ? error.message : 'The data directory is busy.'} Stop it before restoring.`, { cause: error })
  }
  try {
    return restoreLocked(options)
  } finally {
    releaseLock()
  }
}

function restoreLocked(options: Parameters<typeof restoreDataBackup>[0]): RestoreResult {
  const rename = options.rename ?? renameSync
  if (options.databasePath === ':memory:') throw new DataBackupError('An in-memory database cannot be restored.')
  const latestSchema = Math.max(0, ...options.migrations.map((migration) => migration.version))
  const dbDir = dirname(options.databasePath)
  mkdirSync(dbDir, { recursive: true })
  const verified = verifyDataBackup(options.archivePath, { latestSchema, database: { migrations: options.migrations, workDir: dbDir } })
  const unmanaged = unmanagedEntries(options.dataDir)
  if (unmanaged.length > 0) {
    const shown = unmanaged.slice(0, 10).map((path) => JSON.stringify(path)).join(', ')
    throw new DataBackupError(`The managed folders contain files that are not Caccia alla Frase content and would be lost: ${shown}${unmanaged.length > 10 ? ` and ${unmanaged.length - 10} more` : ''}. Move them out of the data directory, then restore again.`)
  }

  // Stage everything on the target filesystems before touching the live data.
  const tag = randomBytes(6).toString('hex')
  const staging = join(options.dataDir, `.restore-staging-${tag}`)
  const previous = join(options.dataDir, `.restore-previous-${tag}`)
  const stagedDb = join(dbDir, `.restore-${tag}.sqlite`)
  const previousDb = join(dbDir, `.restore-previous-${tag}.sqlite`)
  const marker = join(options.dataDir, RESTORE_MARKER_FILE)
  mkdirSync(staging, { recursive: true, mode: 0o700 })
  try {
    for (const entry of verified.content) {
      const target = join(staging, entry.path.slice('content/'.length))
      mkdirSync(dirname(target), { recursive: true })
      writeDurable(target, entry.content)
    }
    if (verified.database) writeDurable(stagedDb, verified.database)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    rmSync(stagedDb, { force: true })
    throw new DataBackupError(`Cannot prepare the restore: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }

  let preRestoreBackup: CreatedBackup | null = null
  // After an interrupted restore the current state is half swapped: the backup of the state before it is the one to keep.
  const interrupted = readRestoreMarker(options.dataDir)
  const earlier = interrupted?.preRestoreBackup ? join(options.dataDir, DATA_BACKUPS_DIR, interrupted.preRestoreBackup) : null
  const hasCurrent = existsSync(options.databasePath) || managedContentPaths(options.dataDir).length > 0
  if (interrupted) {
    if (earlier && existsSync(earlier)) {
      const manifest = verifiedManifest(earlier)
      if (manifest) preRestoreBackup = { id: manifest.id, archive: earlier, checksumFile: `${earlier}.sha256`, manifest, reused: true }
    }
  } else if (hasCurrent) {
    try {
      preRestoreBackup = createDataBackup({
        dataDir: options.dataDir,
        databasePath: options.databasePath,
        reason: 'pre-restore',
        appVersion: options.appVersion,
        protect: [options.archivePath],
        ...(options.now !== undefined ? { now: options.now } : {})
      })
    } catch (error) {
      rmSync(staging, { recursive: true, force: true })
      rmSync(stagedDb, { force: true })
      throw new DataBackupError(`Cannot back up the current state before restoring (nothing changed): ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }

  const undo = preRestoreBackup ? ` The current state was saved first in ${basename(preRestoreBackup.archive)}.` : ''
  rmSync(marker, { force: true })
  writeDurable(marker, `${JSON.stringify({ tag, archive: basename(options.archivePath), preRestoreBackup: preRestoreBackup ? basename(preRestoreBackup.archive) : null })}\n`)
  fsyncDir(options.dataDir)
  const moved: Array<{ from: string; to: string }> = []
  const move = (from: string, to: string) => {
    mkdirSync(dirname(to), { recursive: true })
    rename(from, to)
    moved.push({ from, to })
  }
  try {
    mkdirSync(previous, { recursive: true, mode: 0o700 })
    for (const item of MANAGED_ITEMS) if (existsSync(join(options.dataDir, item))) move(join(options.dataDir, item), join(previous, item))
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${options.databasePath}${suffix}`)) move(`${options.databasePath}${suffix}`, `${previousDb}${suffix}`)
    for (const item of MANAGED_ITEMS) if (existsSync(join(staging, item))) move(join(staging, item), join(options.dataDir, item))
    if (verified.database) move(stagedDb, options.databasePath)
    fsyncDir(options.dataDir)
    fsyncDir(dbDir)
  } catch (error) {
    // Put back exactly what was moved, newest first.
    let complete = true
    for (const step of moved.reverse()) {
      try {
        if (existsSync(step.from)) rmSync(step.from, { recursive: true, force: true })
        renameSync(step.to, step.from)
      } catch {
        complete = false
      }
    }
    rmSync(staging, { recursive: true, force: true })
    rmSync(stagedDb, { force: true })
    const detail = error instanceof Error ? error.message : String(error)
    if (!complete) {
      // The marker stays: the server refuses to start until the operator recovers (docs/OPERATIONS.md).
      throw new DataBackupError(`Restore failed and could not be fully rolled back: the previous files are kept in ${basename(previous)}.${undo} ${detail}`, { cause: error })
    }
    rmSync(previous, { recursive: true, force: true })
    rmSync(marker, { force: true })
    throw new DataBackupError(`Restore failed and was rolled back, the data is unchanged.${undo} ${detail}`, { cause: error })
  }
  rmSync(marker, { force: true })
  rmSync(previous, { recursive: true, force: true })
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${previousDb}${suffix}`, { force: true })
  rmSync(staging, { recursive: true, force: true })
  return { restored: verified.manifest, preRestoreBackup }
}
