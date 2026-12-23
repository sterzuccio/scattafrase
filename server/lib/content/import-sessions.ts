import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { z } from 'zod'
import {
  EDITOR_LIMITS,
  IMPORT_ID_PATTERN,
  type FieldIssue,
  type ImportAnalysis,
  type ImportApplied,
  type ImportPolicy,
  type ImportSessionView,
  type ImportState
} from '../../../shared/content/editor.ts'
import { resolveWithin, UnsafePathError } from '../data/safe-path.ts'
import { EditorError } from './editor-errors.ts'
import { createImportScanner, type ImportScanner, type PreflightLimits, type PreflightSummary } from './import-preflight.ts'
import { EDITOR_META_DIR } from './meta.ts'

/**
 * Private staging of chunked imports: `data/.editor/imports/<id>/`.
 *
 * - `state.json`: declared size and digest, parts received (with their
 *   digests), the analysis and, once committed, the result. The committed state
 *   is written by the same atomic journal commit as the content, so after a
 *   crash the import is either applied and committed or neither.
 * - `parts/<n>.part`: received parts, in order. The file is never copied a
 *   second time on disk: its text is read from the parts (one buffer of the
 *   declared size, SHA-256 and UTF-8 checked on the way) when it is analysed
 *   and when it is committed; the parts are removed after the commit.
 *   (`upload.json`, the assembled copy of earlier versions, is still read.)
 *
 * Every part is also fed to the bounded-memory preflight scanner
 * (`import-preflight.ts`) as it arrives: a file above the limits, a repeated
 * id or a damaged JSON is refused before the file is ever assembled or parsed.
 *
 * Ids are server-generated (32 hex digits), every path is resolved inside the
 * data directory and never through a symbolic link. One import at a time;
 * imports expire after an hour; unfinished imports are removed at startup.
 */

export const IMPORTS_DIR = `${EDITOR_META_DIR}/imports`
const STATE_FILE = 'state.json'
const UPLOAD_FILE = 'upload.json'

const AnalysisSchema = z.custom<ImportAnalysis>((value) => value !== null && typeof value === 'object')
const AppliedSchema = z.custom<ImportApplied>((value) => value !== null && typeof value === 'object')

export const ImportStateFileSchema = z.strictObject({
  format: z.literal('scattafrase-import'),
  version: z.literal(1),
  importId: z.string().regex(IMPORT_ID_PATTERN),
  state: z.enum(['receiving', 'ready', 'invalid', 'committed', 'failed']),
  bytes: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  parts: z.number().int().min(1),
  partDigests: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
  language: z.string().max(64).nullable(),
  difficulty: z.string().max(64).nullable(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  analysis: AnalysisSchema.nullable(),
  result: z.strictObject({ policy: z.enum(['keep', 'replace']), applied: AppliedSchema, backupId: z.string().max(64) }).nullable()
})
export type ImportStateFile = z.infer<typeof ImportStateFileSchema>

export type ImportStoreHooks = {
  /** Before a part or the state is written (failure injection: disk full). */
  beforeImportWrite?(what: 'part' | 'upload' | 'state'): void
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep)
}

/** Directory of an import, created when asked, always inside the real data directory. */
function importDir(dataDir: string, importId: string, create: boolean): string {
  if (!IMPORT_ID_PATTERN.test(importId)) throw new EditorError('IMPORT_NOT_FOUND')
  const dir = resolveWithin(dataDir, `${IMPORTS_DIR}/${importId}`)
  for (const path of [EDITOR_META_DIR, IMPORTS_DIR, `${IMPORTS_DIR}/${importId}`, `${IMPORTS_DIR}/${importId}/parts`]) {
    const absolute = join(dataDir, path)
    if (existsSync(absolute) && lstatSync(absolute).isSymbolicLink()) throw new UnsafePathError('symbolic link in the import staging path')
  }
  if (create) mkdirSync(join(dir, 'parts'), { recursive: true })
  if (existsSync(dir) && !isInside(realpathSync(dataDir), realpathSync(dir))) throw new UnsafePathError('import staging outside the data directory')
  return dir
}

function writeDurable(path: string, content: Buffer | string): void {
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  const fd = openSync(temp, 'wx', 0o600)
  try {
    const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    let offset = 0
    while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temp, path)
}

export function serializeImportState(state: ImportStateFile): string {
  return `${JSON.stringify(state)}\n`
}

/** Relative path (for the atomic journal) of an import state file. */
export function importStatePath(importId: string): string {
  return `${IMPORTS_DIR}/${importId}/${STATE_FILE}`
}

export function viewOf(state: ImportStateFile): ImportSessionView {
  return {
    importId: state.importId,
    state: state.state as ImportState,
    bytes: state.bytes,
    parts: state.parts,
    received: state.partDigests.length,
    createdAt: new Date(state.createdAt).toISOString(),
    expiresAt: new Date(state.expiresAt).toISOString(),
    analysis: state.analysis,
    result: state.result as ImportSessionView['result']
  }
}

export function createImportStore(options: { hooks?: ImportStoreHooks | undefined; limits: PreflightLimits }) {
  const decoders = new Map<string, TextDecoder>()
  /** Preflight scanners of the imports being received, and the summary of the complete ones (in memory only). */
  const scanners = new Map<string, ImportScanner>()
  const summaries = new Map<string, PreflightSummary>()
  const forget = (importId: string): void => {
    decoders.delete(importId)
    scanners.delete(importId)
    summaries.delete(importId)
  }

  const partPath = (dir: string, index: number) => join(dir, 'parts', `${index}.part`)

  const readState = (dataDir: string, importId: string): ImportStateFile | null => {
    const dir = importDir(dataDir, importId, false)
    const path = join(dir, STATE_FILE)
    if (!existsSync(path)) return null
    try {
      const parsed = ImportStateFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
      return parsed.success && parsed.data.importId === importId ? parsed.data : null
    } catch {
      return null
    }
  }

  const writeState = (dataDir: string, state: ImportStateFile): void => {
    options.hooks?.beforeImportWrite?.('state')
    writeDurable(join(importDir(dataDir, state.importId, true), STATE_FILE), serializeImportState(state))
  }

  const remove = (dataDir: string, importId: string): void => {
    forget(importId)
    const dir = importDir(dataDir, importId, false)
    rmSync(dir, { recursive: true, force: true })
  }

  const ids = (dataDir: string): string[] => {
    const base = join(dataDir, IMPORTS_DIR)
    if (!existsSync(base) || lstatSync(base).isSymbolicLink()) return []
    return readdirSync(base).filter((name) => IMPORT_ID_PATTERN.test(name))
  }

  /** Feeds a stored part to the preflight scanner of its import (in order; otherwise the scan is redone at the end). */
  const scan = (importId: string, index: number, bytes: Buffer, last: boolean): void => {
    const scanner = scanners.get(importId)
    if (!scanner) return
    if (scanner.consumed !== index * EDITOR_LIMITS.importPartBytesMax) {
      scanners.delete(importId)
      return
    }
    scanner.push(bytes)
    if (last) {
      summaries.set(importId, scanner.end())
      scanners.delete(importId)
    }
  }

  const store = {
    readState,
    writeState,
    remove,

    /**
     * Removes expired imports, unreadable staging areas and leftovers; at
     * startup also every import that was not committed. Returns how many were removed.
     */
    cleanup(dataDir: string, now: number, startup: boolean): number {
      let removed = 0
      const base = join(dataDir, IMPORTS_DIR)
      if (!existsSync(base) || lstatSync(base).isSymbolicLink()) return 0
      for (const name of readdirSync(base)) {
        const path = join(base, name)
        if (!IMPORT_ID_PATTERN.test(name)) {
          // Not ours (or a temporary file of an interrupted state write).
          if (name.startsWith('.') || name.endsWith('.tmp')) {
            rmSync(path, { recursive: true, force: true })
            removed += 1
          }
          continue
        }
        const state = readState(dataDir, name)
        if (!state || state.expiresAt <= now || (startup && state.state !== 'committed')) {
          remove(dataDir, name)
          removed += 1
        }
      }
      return removed
    },

    /** The current import (not expired): one in progress first, otherwise the latest finished one. */
    active(dataDir: string, now: number): ImportStateFile | null {
      const rank = (state: ImportStateFile) => (state.state === 'committed' || state.state === 'failed' ? 0 : 1)
      let latest: ImportStateFile | null = null
      for (const id of ids(dataDir)) {
        const state = readState(dataDir, id)
        if (!state || state.expiresAt <= now) continue
        if (!latest || rank(state) > rank(latest) || (rank(state) === rank(latest) && state.createdAt > latest.createdAt)) latest = state
      }
      return latest
    },

    start(dataDir: string, input: { bytes: number; sha256: string; parts: number; language: string | null; difficulty: string | null }, now: number): ImportStateFile {
      const expected = Math.ceil(input.bytes / EDITOR_LIMITS.importPartBytesMax)
      if (input.parts !== expected) throw new EditorError('IMPORT_PART_INVALID', { message: `Numero di parti non coerente con la dimensione (attese ${expected}).` })
      const importId = randomBytes(16).toString('hex')
      const state: ImportStateFile = {
        format: 'scattafrase-import',
        version: 1,
        importId,
        state: 'receiving',
        bytes: input.bytes,
        sha256: input.sha256,
        parts: input.parts,
        partDigests: [],
        language: input.language,
        difficulty: input.difficulty,
        createdAt: now,
        expiresAt: now + EDITOR_LIMITS.importExpiryMinutes * 60_000,
        analysis: null,
        result: null
      }
      writeState(dataDir, state)
      decoders.set(importId, new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }))
      scanners.set(importId, createImportScanner(options.limits))
      return state
    },

    /** Stores one part: in order, digest checked, size bounded, UTF-8 checked incrementally. */
    part(dataDir: string, input: { importId: string; index: number; sha256: string; data: string }, now: number): ImportStateFile {
      const state = readState(dataDir, input.importId)
      if (!state || state.expiresAt <= now) throw new EditorError('IMPORT_NOT_FOUND')
      if (state.state !== 'receiving') throw new EditorError('IMPORT_PART_INVALID', { message: 'Il file è già completo.' })
      const bytes = Buffer.from(input.data, 'base64')
      const invalid = (message: string): never => {
        throw new EditorError('IMPORT_PART_INVALID', { message })
      }
      if (bytes.toString('base64') !== input.data.replace(/\s+/g, '')) invalid('Parte non codificata in base64.')
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (digest !== input.sha256) invalid(`Impronta della parte ${input.index} non corrispondente.`)
      // A part already received: a retry with the same bytes is accepted, never written twice.
      if (input.index < state.partDigests.length) {
        if (state.partDigests[input.index] !== digest) invalid(`La parte ${input.index} è già stata ricevuta con un contenuto diverso.`)
        return state
      }
      if (input.index !== state.partDigests.length) invalid(`Parte ${input.index} fuori ordine: attesa la parte ${state.partDigests.length}.`)
      const last = input.index === state.parts - 1
      const expectedSize = last ? state.bytes - EDITOR_LIMITS.importPartBytesMax * (state.parts - 1) : EDITOR_LIMITS.importPartBytesMax
      if (bytes.length !== expectedSize) invalid(`Dimensione della parte ${input.index} non valida (attesi ${expectedSize} byte).`)
      const decoder = decoders.get(state.importId)
      if (decoder) {
        try {
          decoder.decode(bytes, { stream: !last })
        } catch {
          decoders.delete(state.importId)
          invalid('Il file non è testo UTF-8 valido.')
        }
      }
      try {
        options.hooks?.beforeImportWrite?.('part')
        writeDurable(partPath(importDir(dataDir, state.importId, true), input.index), bytes)
        const next: ImportStateFile = { ...state, partDigests: [...state.partDigests, digest] }
        writeState(dataDir, next)
        scan(state.importId, input.index, bytes, last)
        return next
      } catch (error) {
        // The scanner may be ahead of what is stored: the preflight is redone from the stored parts at the end.
        if (!(error instanceof Error && error.name === 'PreflightError')) scanners.delete(state.importId)
        throw error
      }
    },

    /**
     * Preflight summary of a complete upload: the one computed while the parts
     * arrived, otherwise (another process, a resent part) a bounded-memory scan
     * of the stored parts, one part at a time. Throws PreflightError.
     */
    preflight(dataDir: string, state: ImportStateFile): PreflightSummary {
      const known = summaries.get(state.importId)
      if (known) return known
      const dir = importDir(dataDir, state.importId, false)
      const scanner = createImportScanner(options.limits)
      const upload = join(dir, UPLOAD_FILE)
      if (existsSync(upload)) scanner.push(readFileSync(upload))
      else {
        if (state.partDigests.length !== state.parts) throw new EditorError('IMPORT_NOT_READY', { message: `Mancano ${state.parts - state.partDigests.length} parti del file.` })
        for (let index = 0; index < state.parts; index += 1) scanner.push(readFileSync(partPath(dir, index)))
      }
      const summary = scanner.end()
      summaries.set(state.importId, summary)
      return summary
    },

    /**
     * Text of the complete file, read from the stored parts into one buffer of
     * the declared size (no concatenation, no second copy on disk), with the
     * size, the SHA-256 and the UTF-8 encoding of the whole file checked. The
     * buffer is released when this returns: only the text stays.
     * Throws IMPORT_NOT_READY when parts are missing.
     */
    readText(dataDir: string, state: ImportStateFile): { text: string } | { error: FieldIssue } {
      const dir = importDir(dataDir, state.importId, false)
      const upload = join(dir, UPLOAD_FILE)
      let whole: Buffer
      if (existsSync(upload)) whole = readFileSync(upload)
      else {
        if (state.partDigests.length !== state.parts) throw new EditorError('IMPORT_NOT_READY', { message: `Mancano ${state.parts - state.partDigests.length} parti del file.` })
        whole = Buffer.allocUnsafe(state.bytes)
        let filled = 0
        for (let index = 0; index < state.parts; index += 1) {
          const path = partPath(dir, index)
          const size = statSync(path).size
          if (filled + size > state.bytes) return { error: { path: '', message: 'Dimensione del file ricostruito diversa da quella dichiarata.' } }
          const fd = openSync(path, 'r')
          try {
            let read = 0
            while (read < size) {
              const n = readSync(fd, whole, filled + read, size - read, read)
              if (n === 0) break
              read += n
            }
            filled += read
          } finally {
            closeSync(fd)
          }
        }
        if (filled !== state.bytes) return { error: { path: '', message: 'Dimensione del file ricostruito diversa da quella dichiarata.' } }
      }
      if (whole.length !== state.bytes) return { error: { path: '', message: 'Dimensione del file ricostruito diversa da quella dichiarata.' } }
      if (createHash('sha256').update(whole).digest('hex') !== state.sha256) return { error: { path: '', message: 'Impronta SHA-256 del file ricostruito non corrispondente.' } }
      try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(whole) }
      } catch {
        return { error: { path: '', message: 'Il file non è testo UTF-8 valido.' } }
      }
    },

    /** After the commit (or a refusal) only the state is needed: the staged file is removed. */
    dropPayload(dataDir: string, importId: string): void {
      const dir = importDir(dataDir, importId, false)
      rmSync(join(dir, UPLOAD_FILE), { force: true })
      rmSync(join(dir, 'parts'), { recursive: true, force: true })
      forget(importId)
    },

    /** Bytes used by the staging of an import (measurements). */
    size(dataDir: string, importId: string): number {
      let total = 0
      const visit = (path: string): void => {
        if (!existsSync(path)) return
        const stat = statSync(path)
        if (stat.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name))
        else total += stat.size
      }
      visit(importDir(dataDir, importId, false))
      return total
    }
  }
  return store
}

export type ImportStore = ReturnType<typeof createImportStore>
export type { ImportPolicy }
