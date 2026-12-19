import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { letterIndexes, catalogText } from '../../../shared/game/phrase.ts'
import { PhraseFileSchema } from '../../../shared/schemas/content.ts'
import { formatIssuePath, type ContentIssue } from '../data/content-validation.ts'
import { resolveExistingWithin } from '../data/safe-path.ts'
// Runtime issues are logged: a JSON error is reported without quoting the file (it may contain a solution).
import { safeErrorMessage } from './editor-errors.ts'

/**
 * Runtime phrase catalog.
 *
 * Phrases are read once at startup from `phrases/<language>/<difficulty>.json`
 * below the first content root that provides at least one valid phrase: the
 * data directory, then the bundled `examples/` (useful out of the box and in
 * tests). Language and difficulty come from the path ("Frasi"). Invalid
 * files and records are skipped and reported, so the Host can keep playing
 * with the valid ones. Usage counters live in SQLite, never in the JSON.
 */

export type CatalogHint = { id: string; text: string; enabled: boolean }

export type CatalogPhrase = {
  id: string
  language: string
  difficulty: string
  /** Normalized text (`catalogText`): the solution, server-only. */
  text: string
  tags: string[]
  hints: CatalogHint[]
}

export type ContentOrigin = 'data' | 'examples'

export type PhraseCatalog = {
  origin: ContentOrigin | 'none'
  /** Enabled, valid phrases only. */
  phrases: CatalogPhrase[]
  issues: ContentIssue[]
  byId(id: string): CatalogPhrase | undefined
}

/** Same bounds as the Host intents (`shared/game/intents.ts`), so every loaded item is selectable. */
const SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_TAG_LENGTH = 100
const MAX_HINT_ID_LENGTH = 100

function listEntries(dir: string, label: string, issues: ContentIssue[]) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    issues.push({ file: label, path: '', message: `cannot read directory: ${error instanceof Error ? error.message : String(error)}` })
    return []
  }
}

function readRoot(root: string, label: string): { phrases: CatalogPhrase[]; issues: ContentIssue[] } {
  const phrases: CatalogPhrase[] = []
  const issues: ContentIssue[] = []
  const phrasesDir = join(root, 'phrases')
  try {
    if (!existsSync(phrasesDir) || !statSync(phrasesDir).isDirectory()) return { phrases, issues }
  } catch {
    return { phrases, issues }
  }
  const seen = new Map<string, string>()
  const languages = listEntries(phrasesDir, `${label}/phrases`, issues)
    .filter((entry) => entry.isDirectory() && SEGMENT.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  for (const language of languages) {
    const files = listEntries(join(phrasesDir, language), `${label}/phrases/${language}`, issues)
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && SEGMENT.test(entry.name.slice(0, -5)))
      .map((entry) => entry.name)
      .sort()
    for (const fileName of files) {
      const relative = `phrases/${language}/${fileName}`
      const file = `${label}/${relative}`
      let json: unknown
      try {
        json = JSON.parse(readFileSync(resolveExistingWithin(root, relative), 'utf8'))
      } catch (error) {
        issues.push({ file, path: '', message: `cannot read JSON: ${safeErrorMessage(error)}` })
        continue
      }
      const parsed = PhraseFileSchema.safeParse(json)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) issues.push({ file, path: formatIssuePath(issue.path), message: issue.message })
        continue
      }
      const difficulty = fileName.slice(0, -5)
      parsed.data.forEach((phrase, index) => {
        const owner = seen.get(phrase.id)
        if (owner) {
          issues.push({ file, path: `[${index}].id`, message: `phrase id "${phrase.id}" is also used in ${owner}` })
          return
        }
        seen.set(phrase.id, file)
        const text = catalogText(phrase.text, language)
        if (letterIndexes(text).length === 0) {
          issues.push({ file, path: `[${index}].text`, message: 'phrase has no letters to guess' })
          return
        }
        if (phrase.tags.some((tag) => tag.length > MAX_TAG_LENGTH) || phrase.hints.some((hint) => hint.id.length > MAX_HINT_ID_LENGTH)) {
          issues.push({ file, path: `[${index}]`, message: `tags and hint ids must be at most ${MAX_TAG_LENGTH} characters` })
          return
        }
        if (!phrase.enabled) return
        phrases.push({
          id: phrase.id,
          language,
          difficulty,
          text,
          tags: [...phrase.tags],
          hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled }))
        })
      })
    }
  }
  return { phrases, issues }
}

/**
 * `pinned`: once the editor has made the data directory the
 * editable source of phrases, that root is used even when it has no phrase, so
 * the bundled examples never come back after the owner deletes everything.
 */
export function loadPhraseCatalog(roots: ReadonlyArray<{ origin: ContentOrigin; dir: string }>, options: { pinned?: ContentOrigin } = {}): PhraseCatalog {
  const issues: ContentIssue[] = []
  const pinned = roots.find((root) => root.origin === options.pinned)
  if (pinned) {
    const result = readRoot(pinned.dir, pinned.origin)
    return catalogOf(pinned.origin, result.phrases, result.issues)
  }
  for (const root of roots) {
    const result = readRoot(root.dir, root.origin)
    issues.push(...result.issues)
    if (result.phrases.length > 0) return catalogOf(root.origin, result.phrases, issues)
  }
  return catalogOf('none', [], issues)
}

function catalogOf(origin: PhraseCatalog['origin'], phrases: CatalogPhrase[], issues: ContentIssue[]): PhraseCatalog {
  const index = new Map(phrases.map((phrase) => [phrase.id, phrase]))
  return { origin, phrases, issues, byId: (id) => index.get(id) }
}
