import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createManualClock, type ManualClock } from '../../shared/clock'
import { EDITOR_LIMITS, type ImportPolicy, type ImportSessionView } from '../../shared/content/editor'
import { recoverPendingCommit } from '../../server/lib/content/atomic'
import { createContentEditor, type ContentEditor, type EditorTestHooks } from '../../server/lib/content/editor-service'
import { createLiveCatalogs, type LiveCatalogs } from '../../server/lib/content/live'
import { createLogger } from '../../server/lib/logger'

/**
 * Service-level harness for the chunked import and the content
 * migrations: the real editor service on a temporary data directory, without
 * HTTP (the routes are covered by the integration tests over HTTP).
 */

/** Repository examples: the official IT catalog, with `catalogs/` as sibling (7,300 records). */
export const REAL_EXAMPLES_DIR = fileURLToPath(new URL('../../examples', import.meta.url))
/** Two-phrase legacy fixture (no `catalogs/` sibling): fast synthetic runs. */
export const LEGACY_EXAMPLES_DIR = fileURLToPath(new URL('../fixtures/legacy', import.meta.url))

export const ACTOR = 'local' as const

export type Harness = {
  editor: ContentEditor
  live: LiveCatalogs
  clock: ManualClock
  hooks: EditorTestHooks
  dataDir: string
  logs: Array<{ level: string; message: string }>
}

export function createHarness(dataDir: string, options: { examples?: string; importMaxPhrases?: number; recover?: boolean; clock?: ManualClock } = {}): Harness {
  // A restart completes an interrupted commit before the catalogs are loaded (server/lib/startup.ts).
  if (options.recover) recoverPendingCommit(dataDir)
  const live = createLiveCatalogs([
    { origin: 'data', dir: dataDir },
    { origin: 'examples', dir: options.examples ?? LEGACY_EXAMPLES_DIR }
  ])
  const clock = options.clock ?? createManualClock(Date.UTC(2026, 11, 1))
  const logs: Harness['logs'] = []
  const hooks: EditorTestHooks = { commit: {}, imports: {} }
  const editor = createContentEditor({
    live,
    clock,
    logger: createLogger({ level: 'debug', sink: (record) => logs.push({ level: record.level, message: record.message }) }),
    hooks,
    ...(options.importMaxPhrases !== undefined ? { importMaxPhrases: options.importMaxPhrases } : {})
  })
  return { editor, live, clock, hooks, dataDir, logs }
}

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** Starts an import and sends every part (1 MiB each, base64), without finishing. */
export function upload(h: Harness, file: Buffer, options: { language?: string; difficulty?: string; stopAfter?: number; supersede?: boolean } = {}): ImportSessionView {
  const partBytes = EDITOR_LIMITS.importPartBytesMax
  const parts = Math.max(1, Math.ceil(file.length / partBytes))
  let view = h.editor.importStart({
    bytes: file.length,
    sha256: sha(file),
    parts,
    ...(options.language !== undefined ? { language: options.language } : {}),
    ...(options.difficulty !== undefined ? { difficulty: options.difficulty } : {}),
    ...(options.supersede !== undefined ? { supersede: options.supersede } : {})
  })
  const last = Math.min(parts, options.stopAfter ?? parts)
  // Like the client: a file refused by the preflight at some part is not sent any further.
  for (let index = 0; index < last && view.state === 'receiving'; index += 1) view = sendPart(h, view.importId, file, index)
  return view
}

export function sendPart(h: Harness, importId: string, file: Buffer, index: number): ImportSessionView {
  const partBytes = EDITOR_LIMITS.importPartBytesMax
  const data = file.subarray(index * partBytes, (index + 1) * partBytes)
  return h.editor.importPart({ importId, index, sha256: sha(data), data: data.toString('base64') })
}

/** Upload + finish (global preview). */
export function stage(h: Harness, file: Buffer, options: { language?: string; difficulty?: string } = {}): ImportSessionView {
  const sent = upload(h, file, options)
  return h.editor.importFinish({ importId: sent.importId })
}

/** Upload + finish + one confirmed commit. */
export function importFile(h: Harness, file: Buffer, policy: ImportPolicy = 'replace', options: { language?: string; difficulty?: string } = {}): ImportSessionView {
  const staged = stage(h, file, options)
  if (staged.state !== 'ready') throw new Error(`import not ready: ${JSON.stringify(staged.analysis?.errors.slice(0, 3))}`)
  return h.editor.importCommit({ importId: staged.importId, policy }, ACTOR).import
}

// Synthetic content: generated in code, never taken from the editorial catalogs.

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
/** A word of letters for a number (base 26, at least three letters). */
export function wordOf(value: number): string {
  let rest = value
  let word = ''
  do {
    word = LETTERS[rest % 26] + word
    rest = Math.floor(rest / 26)
  } while (rest > 0)
  return word.padStart(3, 'a')
}

export type SyntheticPhrase = { id: string; text: string; tags: string[]; hints: Array<{ id: string; text: string; enabled: boolean }>; enabled: boolean; notes: string | null }

export function syntheticPhrase(index: number, options: { prefix?: string; text?: string; tags?: string[]; hints?: number; unicode?: boolean } = {}): SyntheticPhrase {
  const word = wordOf(index)
  const text = options.text ?? (options.unicode ? `Città ${word} perché Straße ñandú` : `Prova ${word} fine`)
  return {
    id: `${options.prefix ?? 'syn'}-${String(index).padStart(6, '0')}`,
    text,
    tags: options.tags ?? ['prova'],
    hints: Array.from({ length: options.hints ?? 4 }, (_, hint) => ({ id: `h${hint + 1}`, text: `Aiuto ${hint + 1} per ${word}${options.unicode ? ' – è ü ß 漢字' : ''}`, enabled: true })),
    enabled: true,
    notes: null
  }
}

export type BundleGroup = { language: string; difficulty: string; phrases: unknown[] }

export function syntheticBundle(count: number, options: { prefix?: string; language?: string; difficulty?: string; unicode?: boolean; version?: 1 | 2; classification?: Record<string, unknown>; groupSize?: number } = {}) {
  const groupSize = options.groupSize ?? count
  const phrases: BundleGroup[] = []
  for (let start = 0; start < count; start += groupSize) {
    phrases.push({
      language: options.language ?? 'zz',
      difficulty: groupSize === count ? (options.difficulty ?? 'bulk') : `${options.difficulty ?? 'bulk'}-${phrases.length}`,
      phrases: Array.from({ length: Math.min(groupSize, count - start) }, (_, offset) => syntheticPhrase(start + offset, { ...(options.prefix ? { prefix: options.prefix } : {}), ...(options.unicode ? { unicode: true } : {}) }))
    })
  }
  return {
    format: 'scattafrase-content',
    version: options.version ?? 1,
    exportedAt: '2026-12-01T00:00:00.000Z',
    phrases,
    wheels: [],
    ...(options.classification ? { classification: { phrases: options.classification } } : {})
  }
}

export function encode(value: unknown, indented = true): Buffer {
  return Buffer.from(indented ? `${JSON.stringify(value, null, 2)}\n` : JSON.stringify(value), 'utf8')
}

/** Peak RSS of this process so far, in MiB. */
export function peakRssMiB(): number {
  return Math.round((process.resourceUsage().maxRSS / 1024) * 10) / 10
}
