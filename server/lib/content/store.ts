import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CONTENT_SEGMENT_PATTERN, cleanStoredPhrase, cleanStoredWheel, phraseFileKey, type StoredPhrase, type StoredWheel } from '../../../shared/content/editor.ts'
import { PhraseFileSchema, WheelSchema } from '../../../shared/schemas/content.ts'
import { formatIssuePath } from '../data/content-validation.ts'
import { resolveExistingWithin } from '../data/safe-path.ts'

/**
 * Editable view of the content files of one root.
 *
 * Unlike the runtime catalogs (only playable, enabled records), the editor
 * reads every record of every valid file, disabled ones included, keeps the
 * exact file bytes (revision = content hash) and flags what the game
 * would skip. Files that cannot be read or parsed are reported, never
 * rewritten by the editor.
 */

export type PhraseFile = {
  key: string
  language: string
  difficulty: string
  /** POSIX path relative to the root. */
  path: string
  revision: string
  /** Exact file bytes (copied verbatim when the examples become the data content). */
  bytes: string
  /** Parsed records (null when the file is invalid). */
  phrases: StoredPhrase[] | null
  error: string | null
}

export type WheelFile = {
  /** Wheel id (from the content, or the file name while the file is invalid). */
  id: string
  path: string
  revision: string
  bytes: string
  wheel: StoredWheel | null
  error: string | null
}

export type RootContent = { phraseFiles: PhraseFile[]; wheelFiles: WheelFile[] }

/** Revision of a file's bytes. */
export function revisionOf(bytes: string): string {
  return createHash('sha256').update(bytes, 'utf8').digest('hex').slice(0, 32)
}

/** Canonical bytes written by the editor: two-space JSON with a trailing newline. */
export function serializePhraseFile(phrases: readonly StoredPhrase[]): string {
  return `${JSON.stringify(
    phrases.map((phrase) => ({
      id: phrase.id,
      text: phrase.text,
      tags: phrase.tags,
      hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
      enabled: phrase.enabled,
      notes: phrase.notes
    })),
    null,
    2
  )}\n`
}

export function serializeWheelFile(wheel: StoredWheel): string {
  return `${JSON.stringify(
    {
      id: wheel.id,
      name: wheel.name,
      segments: wheel.segments.map((segment) => (segment.value === undefined ? { id: segment.id, type: segment.type } : { id: segment.id, type: segment.type, value: segment.value }))
    },
    null,
    2
  )}\n`
}

export function phraseFilePath(language: string, difficulty: string): string {
  return `phrases/${language}/${difficulty}.json`
}

export function wheelFilePath(id: string): string {
  return `wheels/${id}.json`
}

function listDir(dir: string): Array<{ name: string; isFile: boolean; isDirectory: boolean }> {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
    return readdirSync(dir, { withFileTypes: true }).map((entry) => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() }))
  } catch {
    return []
  }
}

/** Reasons shown to the editor: never an absolute path nor a quote of the content. */
const UNREADABLE = 'file non leggibile (permessi, collegamento simbolico o percorso non ammesso)'
const INVALID_JSON = 'JSON non valido'

function readBytes(root: string, path: string): { bytes: string } | { error: string } {
  try {
    return { bytes: readFileSync(resolveExistingWithin(root, path), 'utf8') }
  } catch {
    return { error: UNREADABLE }
  }
}

function firstIssue(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): string {
  const issue = issues[0]
  return issue ? `${formatIssuePath(issue.path) || '<root>'}: ${issue.message}` : 'invalid content'
}

/** Reads every phrase and wheel file of a content root, in a stable order. */
export function readRootContent(root: string, options: { wheels?: boolean; phrases?: boolean } = {}): RootContent {
  const phraseFiles: PhraseFile[] = []
  const languages = options.phrases === false ? [] : listDir(join(root, 'phrases'))
    .filter((entry) => entry.isDirectory && CONTENT_SEGMENT_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  for (const language of languages) {
    const files = listDir(join(root, 'phrases', language))
      .filter((entry) => entry.isFile && entry.name.endsWith('.json') && CONTENT_SEGMENT_PATTERN.test(entry.name.slice(0, -5)))
      .map((entry) => entry.name)
      .sort()
    for (const name of files) {
      const difficulty = name.slice(0, -5)
      const path = phraseFilePath(language, difficulty)
      const read = readBytes(root, path)
      const base = { key: phraseFileKey(language, difficulty), language, difficulty, path }
      if ('error' in read) {
        phraseFiles.push({ ...base, revision: revisionOf(''), bytes: '', phrases: null, error: read.error })
        continue
      }
      let json: unknown
      try {
        json = JSON.parse(read.bytes)
      } catch {
        phraseFiles.push({ ...base, revision: revisionOf(read.bytes), bytes: read.bytes, phrases: null, error: INVALID_JSON })
        continue
      }
      const parsed = PhraseFileSchema.safeParse(json)
      phraseFiles.push(
        parsed.success
          ? {
              ...base,
              revision: revisionOf(read.bytes),
              bytes: read.bytes,
              phrases: parsed.data.map((phrase) => ({
                id: phrase.id,
                text: phrase.text,
                tags: [...phrase.tags],
                hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
                enabled: phrase.enabled,
                notes: phrase.notes ?? null
              })),
              error: null
            }
          : { ...base, revision: revisionOf(read.bytes), bytes: read.bytes, phrases: null, error: firstIssue(parsed.error.issues) }
      )
    }
  }

  const wheelFiles: WheelFile[] = []
  if (options.wheels === false) return { phraseFiles, wheelFiles }
  const names = listDir(join(root, 'wheels'))
    .filter((entry) => entry.isFile && entry.name.endsWith('.json') && CONTENT_SEGMENT_PATTERN.test(entry.name.slice(0, -5)))
    .map((entry) => entry.name)
    .sort()
  for (const name of names) {
    const path = `wheels/${name}`
    const fallbackId = name.slice(0, -5)
    const read = readBytes(root, path)
    if ('error' in read) {
      wheelFiles.push({ id: fallbackId, path, revision: revisionOf(''), bytes: '', wheel: null, error: read.error })
      continue
    }
    let json: unknown
    try {
      json = JSON.parse(read.bytes)
    } catch {
      wheelFiles.push({ id: fallbackId, path, revision: revisionOf(read.bytes), bytes: read.bytes, wheel: null, error: INVALID_JSON })
      continue
    }
    const parsed = WheelSchema.safeParse(json)
    if (!parsed.success) {
      wheelFiles.push({ id: fallbackId, path, revision: revisionOf(read.bytes), bytes: read.bytes, wheel: null, error: firstIssue(parsed.error.issues) })
      continue
    }
    if (!CONTENT_SEGMENT_PATTERN.test(parsed.data.id)) {
      wheelFiles.push({ id: fallbackId, path, revision: revisionOf(read.bytes), bytes: read.bytes, wheel: null, error: 'id: wheel ids use lowercase letters, digits, _ or - (max 64)' })
      continue
    }
    const segments = parsed.data.segments.map((segment) => (segment.value === undefined ? { id: segment.id, type: segment.type } : { id: segment.id, type: segment.type, value: segment.value }))
    wheelFiles.push({ id: parsed.data.id, path, revision: revisionOf(read.bytes), bytes: read.bytes, wheel: { id: parsed.data.id, name: parsed.data.name, segments }, error: null })
  }
  return { phraseFiles, wheelFiles }
}

/**
 * Why the game would not use a phrase as it is: the editor rules (same as the
 * runtime catalog plus the editor-only limits) and ids repeated across files. Empty when the
 * phrase is playable or just disabled.
 */
export function phraseProblems(files: readonly PhraseFile[]): Map<string, string[]> {
  const problems = new Map<string, string[]>()
  const owner = new Map<string, string>()
  for (const file of files) {
    if (!file.phrases) continue
    file.phrases.forEach((phrase, index) => {
      const list = cleanStoredPhrase(phrase, `[${index}]`, file.language).issues.map((issue) => issue.message)
      const first = owner.get(phrase.id)
      if (first && first !== file.key) list.push(`Identificativo già usato in ${first}: questa copia è ignorata.`)
      else owner.set(phrase.id, file.key)
      problems.set(`${file.key}#${index}`, list)
    })
  }
  return problems
}

export function wheelProblems(wheel: StoredWheel): string[] {
  return cleanStoredWheel(wheel, 'wheel').issues.map((issue) => issue.message)
}
