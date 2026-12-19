import { z } from 'zod'
import {
  CONTENT_BUNDLE_FORMAT,
  CONTENT_BUNDLE_VERSION,
  CONTENT_SEGMENT_PATTERN,
  EDITOR_LIMITS,
  cleanStoredPhrase,
  cleanStoredWheel,
  phraseFileKey,
  type FieldIssue,
  type StoredPhrase,
  type StoredWheel
} from '../../../shared/content/editor.ts'
import { PhraseSchema, WheelSchema } from '../../../shared/schemas/content.ts'
import { formatIssuePath } from '../data/content-validation.ts'

/**
 * Import and export formats of the content editor.
 *
 * Export: one portable bundle `{ format, version, exportedAt, phrases:
 * [{ language, difficulty, phrases }], wheels }` with the canonical records
 * and their stable ids; never secrets, sessions, the database, game history
 * or local paths. Import accepts that bundle (same format and version) or a
 * single canonical file: a phrase file (array, language and difficulty chosen
 * by the user) or one wheel. Every record is validated with the editor rules;
 * any error rejects the whole import.
 */

export type ParsedImport = {
  kind: 'bundle' | 'phrase_file' | 'wheel_file' | null
  phraseGroups: Array<{ language: string; difficulty: string; phrases: StoredPhrase[] }>
  wheels: StoredWheel[]
  errors: FieldIssue[]
  /** Format or version not supported (vs. invalid records). */
  unsupported: boolean
}

export type ContentBundle = {
  format: typeof CONTENT_BUNDLE_FORMAT
  version: typeof CONTENT_BUNDLE_VERSION
  exportedAt: string
  phrases: Array<{ language: string; difficulty: string; phrases: StoredPhrase[] }>
  wheels: StoredWheel[]
}

const BundleEnvelopeSchema = z.object({ format: z.unknown(), version: z.unknown() })
const BundleSchema = z.strictObject({
  format: z.literal(CONTENT_BUNDLE_FORMAT),
  version: z.literal(CONTENT_BUNDLE_VERSION),
  exportedAt: z.string().max(40).optional(),
  phrases: z.array(z.strictObject({ language: z.string().max(64), difficulty: z.string().max(64), phrases: z.array(z.unknown()) })).max(1_000),
  wheels: z.array(z.unknown()).max(EDITOR_LIMITS.importWheelsMax)
})

function zodIssues(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>, prefix: string): FieldIssue[] {
  return issues.slice(0, 50).map((issue) => {
    const path = formatIssuePath(issue.path)
    return { path: path ? (path.startsWith('[') ? `${prefix}${path}` : `${prefix}.${path}`) : prefix, message: issue.message }
  })
}

function parsePhrases(values: readonly unknown[], prefix: string, errors: FieldIssue[], language: string): StoredPhrase[] {
  const phrases: StoredPhrase[] = []
  values.forEach((value, index) => {
    const at = `${prefix}[${index}]`
    const parsed = PhraseSchema.safeParse(value)
    if (!parsed.success) {
      errors.push(...zodIssues(parsed.error.issues, at))
      return
    }
    const cleaned = cleanStoredPhrase(parsed.data, at, language)
    errors.push(...cleaned.issues)
    phrases.push(cleaned.value)
  })
  return phrases
}

function parseWheel(value: unknown, at: string, errors: FieldIssue[]): StoredWheel | null {
  const parsed = WheelSchema.safeParse(value)
  if (!parsed.success) {
    errors.push(...zodIssues(parsed.error.issues, at))
    return null
  }
  const cleaned = cleanStoredWheel(parsed.data, at)
  errors.push(...cleaned.issues)
  return cleaned.value
}

/** Structural parse and record validation of an import source (no conflict analysis). */
export function parseImportSource(source: unknown, target: { language?: string | undefined; difficulty?: string | undefined }): ParsedImport {
  const errors: FieldIssue[] = []
  const result: ParsedImport = { kind: null, phraseGroups: [], wheels: [], errors, unsupported: false }

  if (Array.isArray(source)) {
    result.kind = 'phrase_file'
    const language = target.language ?? ''
    const difficulty = target.difficulty ?? ''
    if (!CONTENT_SEGMENT_PATTERN.test(language)) errors.push({ path: 'language', message: 'Lingua: scegli un identificativo valido (minuscole, cifre, _ o -).' })
    if (!CONTENT_SEGMENT_PATTERN.test(difficulty)) errors.push({ path: 'difficulty', message: 'Difficoltà: scegli un identificativo valido (minuscole, cifre, _ o -).' })
    if (source.length > EDITOR_LIMITS.importPhrasesMax) errors.push({ path: 'phrases', message: `Al massimo ${EDITOR_LIMITS.importPhrasesMax} frasi per import.` })
    else result.phraseGroups.push({ language, difficulty, phrases: parsePhrases(source, 'phrases', errors, language) })
  } else if (source !== null && typeof source === 'object' && 'format' in source) {
    const envelope = BundleEnvelopeSchema.safeParse(source)
    if (!envelope.success || envelope.data.format !== CONTENT_BUNDLE_FORMAT || envelope.data.version !== CONTENT_BUNDLE_VERSION) {
      result.unsupported = true
      errors.push({ path: 'format', message: `Formato o versione non supportati (atteso "${CONTENT_BUNDLE_FORMAT}" versione ${CONTENT_BUNDLE_VERSION}).` })
      return result
    }
    result.kind = 'bundle'
    const parsed = BundleSchema.safeParse(source)
    if (!parsed.success) {
      errors.push(...zodIssues(parsed.error.issues, 'bundle'))
      return result
    }
    const total = parsed.data.phrases.reduce((sum, group) => sum + group.phrases.length, 0)
    if (total > EDITOR_LIMITS.importPhrasesMax) {
      errors.push({ path: 'phrases', message: `Al massimo ${EDITOR_LIMITS.importPhrasesMax} frasi per import.` })
      return result
    }
    const keys = new Set<string>()
    parsed.data.phrases.forEach((group, index) => {
      const at = `phrases[${index}]`
      if (!CONTENT_SEGMENT_PATTERN.test(group.language)) errors.push({ path: `${at}.language`, message: 'Lingua non valida.' })
      if (!CONTENT_SEGMENT_PATTERN.test(group.difficulty)) errors.push({ path: `${at}.difficulty`, message: 'Difficoltà non valida.' })
      const key = phraseFileKey(group.language, group.difficulty)
      if (keys.has(key)) errors.push({ path: at, message: `File ${key} ripetuto nel pacchetto.` })
      keys.add(key)
      result.phraseGroups.push({ language: group.language, difficulty: group.difficulty, phrases: parsePhrases(group.phrases, `${at}.phrases`, errors, group.language) })
    })
    parsed.data.wheels.forEach((value, index) => {
      const wheel = parseWheel(value, `wheels[${index}]`, errors)
      if (wheel) result.wheels.push(wheel)
    })
  } else if (source !== null && typeof source === 'object' && 'segments' in source) {
    result.kind = 'wheel_file'
    const wheel = parseWheel(source, 'wheel', errors)
    if (wheel) result.wheels.push(wheel)
  } else {
    result.unsupported = true
    errors.push({ path: '', message: 'File non riconosciuto: serve un pacchetto esportato, un file di frasi o una ruota.' })
    return result
  }

  // Ids repeated inside the import itself.
  const phraseIds = new Map<string, string>()
  result.phraseGroups.forEach((group, groupIndex) =>
    group.phrases.forEach((phrase, index) => {
      if (phraseIds.has(phrase.id)) errors.push({ path: `phrases[${groupIndex}][${index}].id`, message: `Identificativo "${phrase.id}" ripetuto nell'import.` })
      phraseIds.set(phrase.id, group.language)
    })
  )
  const wheelIds = new Set<string>()
  result.wheels.forEach((wheel, index) => {
    if (wheelIds.has(wheel.id)) errors.push({ path: `wheels[${index}].id`, message: `Ruota "${wheel.id}" ripetuta nell'import.` })
    wheelIds.add(wheel.id)
  })
  return result
}

export function buildBundle(phrases: ContentBundle['phrases'], wheels: StoredWheel[], now: number): ContentBundle {
  return {
    format: CONTENT_BUNDLE_FORMAT,
    version: CONTENT_BUNDLE_VERSION,
    exportedAt: new Date(now).toISOString(),
    phrases: phrases.map((group) => ({
      language: group.language,
      difficulty: group.difficulty,
      phrases: group.phrases.map((phrase) => ({
        id: phrase.id,
        text: phrase.text,
        tags: [...phrase.tags],
        hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
        enabled: phrase.enabled,
        notes: phrase.notes
      }))
    })),
    wheels: wheels.map((wheel) => ({
      id: wheel.id,
      name: wheel.name,
      segments: wheel.segments.map((segment) => (segment.value === undefined ? { id: segment.id, type: segment.type } : { id: segment.id, type: segment.type, value: segment.value }))
    }))
  }
}
