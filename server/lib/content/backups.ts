import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { CONTENT_SEGMENT_PATTERN, type BackupSummary } from '../../../shared/content/editor.ts'
import { PhraseFileSchema, WheelSchema } from '../../../shared/schemas/content.ts'
import { resolveWithin } from '../data/safe-path.ts'
import { ClassificationFileSchema } from '../../../shared/content/catalog.ts'
import { CLASSIFICATION_FILE, OVERRIDES_FILE, OverridesFileSchema } from './classification.ts'
import { EDITOR_META_FILE, EditorMetaSchema } from './meta.ts'

/**
 * Content backups.
 *
 * Before every successful write the managed content of the data directory
 * (every phrase file, every wheel file, the editor metadata and the
 * classification/override sidecars) is copied to
 * `backups/content/<id>/` with a manifest of SHA-256 hashes. The backup
 * directory is assembled under a temporary name and renamed when complete,
 * so a listed backup is never partial. The most recent 20 are kept. Only
 * Content: never the SQLite database, sessions or secrets.
 */

export const BACKUP_RETENTION = 20
export const BACKUPS_DIR = 'backups/content'
const BACKUP_ID = /^\d{8}T\d{9}Z-[0-9a-f]{6}$/
const MANAGED_PATH = new RegExp(`^(phrases/${CONTENT_SEGMENT_PATTERN.source.slice(1, -1)}/${CONTENT_SEGMENT_PATTERN.source.slice(1, -1)}\\.json|wheels/${CONTENT_SEGMENT_PATTERN.source.slice(1, -1)}\\.json|\\.editor/meta\\.json|\\.editor/classification\\.json|\\.editor/overrides\\.json)$`)

const ManifestSchema = z.strictObject({
  format: z.literal('scattafrase-content-backup'),
  version: z.literal(1),
  id: z.string().regex(BACKUP_ID),
  createdAt: z.string().max(40),
  reason: z.string().max(40),
  files: z
    .array(
      z.strictObject({
        path: z.string().regex(MANAGED_PATH),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        bytes: z.number().int().nonnegative(),
        /** False for a content file that was already unreadable when backed up: restored as it was, never trusted as content. */
        valid: z.boolean()
      })
    )
    .max(10_000)
})

export type BackupFile = { path: string; content: string }

/** Every managed content file of the data directory (relative POSIX path + bytes). */
export function listManagedFiles(dataDir: string): BackupFile[] {
  const files: BackupFile[] = []
  const read = (path: string): void => {
    const absolute = join(dataDir, path)
    if (lstatSync(absolute).isSymbolicLink()) return
    files.push({ path, content: readFileSync(absolute, 'utf8') })
  }
  const segment = CONTENT_SEGMENT_PATTERN
  const dirEntries = (dir: string) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
  for (const language of dirEntries(join(dataDir, 'phrases'))) {
    if (!language.isDirectory() || !segment.test(language.name)) continue
    for (const file of dirEntries(join(dataDir, 'phrases', language.name))) {
      if (file.isFile() && file.name.endsWith('.json') && segment.test(file.name.slice(0, -5))) read(`phrases/${language.name}/${file.name}`)
    }
  }
  for (const file of dirEntries(join(dataDir, 'wheels'))) {
    if (file.isFile() && file.name.endsWith('.json') && segment.test(file.name.slice(0, -5))) read(`wheels/${file.name}`)
  }
  for (const sidecar of [EDITOR_META_FILE, CLASSIFICATION_FILE, OVERRIDES_FILE]) if (existsSync(join(dataDir, sidecar))) read(sidecar)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

/** True when the bytes are a valid file of their managed kind (phrase file, wheel file, editor metadata). */
export function isValidManagedFile(path: string, content: string): boolean {
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch {
    return false
  }
  if (path.startsWith('phrases/')) return PhraseFileSchema.safeParse(json).success
  if (path.startsWith('wheels/')) return WheelSchema.safeParse(json).success
  if (path === CLASSIFICATION_FILE) return ClassificationFileSchema.safeParse(json).success
  if (path === OVERRIDES_FILE) return OverridesFileSchema.safeParse(json).success
  return EditorMetaSchema.safeParse(json).success
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function writeDurable(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, 'wx', 0o644)
  try {
    const buffer = Buffer.from(content, 'utf8')
    let offset = 0
    while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

let lastBackupMs = 0

/** Sortable, strictly increasing id: `20261011T061210123Z-a1b2c3`. */
function newBackupId(now: number): string {
  const ms = Math.max(now, lastBackupMs + 1)
  lastBackupMs = ms
  return `${new Date(ms).toISOString().replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`
}

/** Copies the current managed content to a new backup and returns its id. */
export function createBackup(dataDir: string, reason: string, now: number): string {
  const files = listManagedFiles(dataDir)
  const id = newBackupId(now)
  const base = resolveWithin(dataDir, BACKUPS_DIR)
  mkdirSync(base, { recursive: true })
  const staging = join(base, `.staging-${id}`)
  try {
    for (const file of files) writeDurable(join(staging, file.path), file.content)
    const manifest = {
      format: 'scattafrase-content-backup',
      version: 1,
      id,
      createdAt: new Date(now).toISOString(),
      reason,
      files: files.map((file) => ({ path: file.path, sha256: sha256(file.content), bytes: Buffer.byteLength(file.content, 'utf8'), valid: isValidManagedFile(file.path, file.content) }))
    }
    writeDurable(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    renameSync(staging, join(base, id))
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return id
}

function backupIds(dataDir: string): string[] {
  const base = join(dataDir, BACKUPS_DIR)
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && BACKUP_ID.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse()
}

/** Keeps the most recent `BACKUP_RETENTION` backups (and drops abandoned staging directories). */
export function pruneBackups(dataDir: string): number {
  const base = join(dataDir, BACKUPS_DIR)
  if (!existsSync(base)) return 0
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith('.staging-')) rmSync(join(base, entry.name), { recursive: true, force: true })
  }
  const stale = backupIds(dataDir).slice(BACKUP_RETENTION)
  for (const id of stale) rmSync(join(base, id), { recursive: true, force: true })
  return stale.length
}

export type LoadedBackup = { id: string; createdAt: string; reason: string; files: BackupFile[] }

/**
 * Reads and fully checks a backup: manifest format, managed paths only, every
 * file present with the recorded hash, and every file recorded as valid still
 * valid. A file that was already unreadable in the data directory when the
 * backup was taken is restored byte for byte (the catalogs skip it, as they
 * did then); the editor metadata must always be valid. Throws when anything
 * is wrong (a corrupt backup is never restored); errors never quote content.
 */
export function loadBackup(dataDir: string, id: string): LoadedBackup {
  if (!BACKUP_ID.test(id)) throw new Error('invalid backup id')
  const dir = resolveWithin(dataDir, `${BACKUPS_DIR}/${id}`)
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) throw new BackupMissingError()
  let manifestJson: unknown
  try {
    manifestJson = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    throw new Error('unreadable backup manifest')
  }
  const parsedManifest = ManifestSchema.safeParse(manifestJson)
  if (!parsedManifest.success) throw new Error('unexpected backup manifest format')
  const manifest = parsedManifest.data
  if (manifest.id !== id) throw new Error('backup id mismatch')
  const files: BackupFile[] = manifest.files.map((entry) => {
    const path = join(dir, entry.path)
    if (lstatSync(path).isSymbolicLink()) throw new Error('symbolic link in backup')
    const content = readFileSync(path, 'utf8')
    if (sha256(content) !== entry.sha256) throw new Error(`hash mismatch for ${entry.path}`)
    const mustBeValid = entry.valid || entry.path === EDITOR_META_FILE
    if (mustBeValid && !isValidManagedFile(entry.path, content)) throw new Error(`invalid content in ${entry.path}`)
    return { path: entry.path, content }
  })
  return { id, createdAt: manifest.createdAt, reason: manifest.reason, files }
}

export class BackupMissingError extends Error {
  constructor() {
    super('backup not found')
    this.name = 'BackupMissingError'
  }
}

/** Backups, most recent first; a damaged one is listed as not valid. */
export function listBackups(dataDir: string): BackupSummary[] {
  return backupIds(dataDir).map((id) => {
    try {
      const backup = loadBackup(dataDir, id)
      return { id, createdAt: backup.createdAt, reason: backup.reason, files: backup.files.length, valid: true }
    } catch {
      return { id, createdAt: '', reason: '', files: 0, valid: false }
    }
  })
}
