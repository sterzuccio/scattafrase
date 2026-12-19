import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { UnsafePathError, resolveWithin } from '../data/safe-path.ts'
import { EDITOR_META_DIR } from './meta.ts'

/**
 * Atomic content writes.
 *
 * One commit replaces or deletes one or more files below the data directory:
 * 1. every new file is written to a temporary file in its target directory
 *    (same filesystem) and fsynced: nothing visible has changed yet, and a
 *    failure here only removes the temporary files;
 * 2. a journal listing every rename/delete is written atomically
 *    (`.editor/journal.json`);
 * 3. the renames/deletes are applied, the directories fsynced, the journal
 *    removed.
 * Each file is replaced by a rename, so a reader never sees a partial JSON
 * file. If the process stops after step 2, `recoverPendingCommit` (startup)
 * completes the journal: the outcome is always the whole old state or the
 * whole new state. Temporary files are dot-files that neither the catalogs
 * nor `npm run verify` read.
 */

export type FileChange = {
  /** POSIX path relative to the data directory. */
  path: string
  /** New content, or null to delete the file. */
  content: string | null
}

export class ContentWriteError extends Error {
  /** True when the journal is still pending (the commit completes at the next start). */
  readonly pending: boolean
  constructor(message: string, options: { cause?: unknown; pending: boolean }) {
    super(message, { cause: options.cause })
    this.name = 'ContentWriteError'
    this.pending = options.pending
  }
}

/** Test hooks (failure injection); never set in production. */
export type CommitHooks = {
  afterStage?(): void
  beforeApply?(index: number): void
  /** Before the in-process completion of an interrupted commit (throwing leaves the journal pending). */
  beforeRecover?(): void
}

export const JOURNAL_FILE = `${EDITOR_META_DIR}/journal.json`
const TEMP_NAME = /^\..+\.[0-9a-f]{16}\.tmp$/

const JournalSchema = z.strictObject({
  format: z.literal('scattafrase-editor-journal'),
  version: z.literal(1),
  operations: z.array(z.strictObject({ target: z.string().min(1), temp: z.string().min(1).nullable() })).max(10_000)
})

function tempPathFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.${randomBytes(8).toString('hex')}.tmp`)
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep)
}

/**
 * Resolves a write target: lexically inside the data directory, parent
 * directories created and still inside it after resolving symlinks, and the
 * target itself never a symlink (fail closed).
 */
function resolveTarget(dataDir: string, path: string): string {
  const target = resolveWithin(dataDir, path)
  const parent = dirname(target)
  const realBase = realpathSync(dataDir)
  // Check the deepest existing ancestor before creating anything below it (a symlinked directory must not lead outside).
  let existing = parent
  while (!existsSync(existing)) existing = dirname(existing)
  const realExisting = realpathSync(existing)
  if (realExisting !== realBase && !isInside(realBase, realExisting)) throw new UnsafePathError('Path resolves outside the data directory')
  mkdirSync(parent, { recursive: true })
  const realParent = realpathSync(parent)
  if (realParent !== realBase && !isInside(realBase, realParent)) throw new UnsafePathError('Path resolves outside the data directory')
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new UnsafePathError('Refusing to replace a symbolic link')
  return target
}

function writeDurable(path: string, content: string): void {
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

/** fsync of a directory entry list; not supported everywhere (e.g. Windows), so best effort. */
function syncDirectory(dir: string): void {
  let fd: number | undefined
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch {
    // Directory fsync is unavailable on this platform: the rename itself is still atomic.
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // Already gone.
  }
}

type Operation = { target: string; temp: string | null }

function applyOperations(operations: Operation[], hooks: CommitHooks | undefined): void {
  for (let index = 0; index < operations.length; index++) {
    hooks?.beforeApply?.(index)
    const operation = operations[index] as Operation
    if (operation.temp) renameSync(operation.temp, operation.target)
    else if (existsSync(operation.target)) unlinkSync(operation.target)
  }
  for (const dir of new Set(operations.map((operation) => dirname(operation.target)))) syncDirectory(dir)
}

/** True while a commit journal waits to be completed (no new write is accepted). */
export function journalPending(dataDir: string): boolean {
  return existsSync(join(dataDir, JOURNAL_FILE))
}

/** Applies `changes` atomically (see module comment). Throws ContentWriteError on failure. */
export function commitFiles(dataDir: string, changes: readonly FileChange[], hooks?: CommitHooks): void {
  if (changes.length === 0) return
  if (journalPending(dataDir)) throw new ContentWriteError('a previous content write is still pending', { pending: true })
  const seen = new Set<string>()
  const operations: Operation[] = []
  try {
    for (const change of changes) {
      const target = resolveTarget(dataDir, change.path)
      if (seen.has(target)) throw new Error(`duplicate change for ${change.path}`)
      seen.add(target)
      let temp: string | null = null
      if (change.content !== null) {
        temp = tempPathFor(target)
        operations.push({ target, temp })
        writeDurable(temp, change.content)
      } else {
        operations.push({ target, temp: null })
      }
    }
    hooks?.afterStage?.()
  } catch (error) {
    for (const operation of operations) if (operation.temp) removeQuietly(operation.temp)
    throw new ContentWriteError(`content write failed before any change: ${messageOf(error)}`, { cause: error, pending: false })
  }

  const journalPath = resolveTarget(dataDir, JOURNAL_FILE)
  const journalTemp = tempPathFor(journalPath)
  try {
    const journal = {
      format: 'scattafrase-editor-journal',
      version: 1,
      operations: operations.map((operation) => ({
        target: toPosix(relative(dataDir, operation.target)),
        temp: operation.temp ? toPosix(relative(dataDir, operation.temp)) : null
      }))
    }
    writeDurable(journalTemp, `${JSON.stringify(journal)}\n`)
    renameSync(journalTemp, journalPath)
    syncDirectory(dirname(journalPath))
  } catch (error) {
    removeQuietly(journalTemp)
    removeQuietly(journalPath)
    for (const operation of operations) if (operation.temp) removeQuietly(operation.temp)
    throw new ContentWriteError(`content write failed before any change: ${messageOf(error)}`, { cause: error, pending: false })
  }

  try {
    applyOperations(operations, hooks)
  } catch (error) {
    // The journal is complete: finish forward now if possible, otherwise at the next start.
    try {
      hooks?.beforeRecover?.()
      recoverPendingCommit(dataDir)
    } catch {
      throw new ContentWriteError(`content write interrupted, completed at the next start: ${messageOf(error)}`, { cause: error, pending: true })
    }
    return
  }
  removeQuietly(journalPath)
  syncDirectory(dirname(journalPath))
}

/**
 * Completes a commit interrupted after its journal was written (startup) and
 * removes stray temporary files. Returns what was done; throws when the
 * journal cannot be applied (the content stays untouched by this call).
 */
export function recoverPendingCommit(dataDir: string): { recovered: boolean; operations: number; strayTemps: number } {
  let recovered = false
  let count = 0
  const journalPath = join(dataDir, JOURNAL_FILE)
  if (existsSync(journalPath)) {
    const parsed = JournalSchema.safeParse(JSON.parse(readFileSync(journalPath, 'utf8')))
    if (!parsed.success) throw new Error('unreadable editor journal')
    const operations: Operation[] = parsed.data.operations.map((operation) => {
      const target = resolveWithin(dataDir, operation.target)
      const temp = operation.temp ? resolveWithin(dataDir, operation.temp) : null
      if (temp && (!TEMP_NAME.test(basename(temp)) || dirname(temp) !== dirname(target))) throw new Error('unexpected journal entry')
      return { target, temp }
    })
    for (const operation of operations) {
      // A temporary file already renamed is simply gone: that step is done.
      if (operation.temp && !existsSync(operation.temp)) continue
      applyOperations([operation], undefined)
    }
    removeQuietly(journalPath)
    syncDirectory(dirname(journalPath))
    recovered = true
    count = operations.length
  }
  return { recovered, operations: count, strayTemps: removeStrayTemps(dataDir) }
}

/** Removes leftover temporary files of an aborted write (only our own naming pattern). */
function removeStrayTemps(dataDir: string): number {
  let removed = 0
  const visit = (dir: string, depth: number): void => {
    if (!existsSync(dir) || depth > 3) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.')) visit(path, depth + 1)
      else if (entry.isFile() && TEMP_NAME.test(entry.name)) {
        removeQuietly(path)
        removed += 1
      }
    }
  }
  for (const dir of ['phrases', 'wheels', EDITOR_META_DIR]) visit(join(dataDir, dir), 0)
  return removed
}

function toPosix(path: string): string {
  return path.split(sep).join('/')
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
