import { z } from 'zod'
import { PersonalClassificationSchema, type PersonalClassification } from '../../../shared/content/catalog.ts'
import {
  CONTENT_BUNDLE_FORMAT,
  CONTENT_BUNDLE_VERSIONS,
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
 * or local paths. Version 2 adds an optional `classification: {
 * phrases: { <id>: { audience, ageBand, familyEligible } } }` for personal
 * records; an export without classified personal records stays version 1, so
 * earlier versions can still read it. Import accepts both versions, or a
 * single canonical file: a phrase file (array, language and difficulty chosen
 * by the user) or one wheel. Every record is validated with the editor rules;
 * any error rejects the whole import.
 */

export type ParsedImport = {
  kind: 'bundle' | 'phrase_file' | 'wheel_file' | null
  bundleVersion: number | null
  phraseGroups: Array<{ language: string; difficulty: string; phrases: StoredPhrase[] }>
  wheels: StoredWheel[]
  /** Bundle v2: explicit classification of personal records and of the shipped Junior/Family records. */
  classification: Record<string, PersonalClassification> | null
  /** Bundle v2: ids of official records hidden (deleted in the editor) by the exporting installation. */
  hidden: string[] | null
  errors: FieldIssue[]
  /** Format or version not supported (vs. invalid records). */
  unsupported: boolean
}

export type ImportLimits = { phrases: number; hints: number }

export const DEFAULT_IMPORT_LIMITS: ImportLimits = { phrases: EDITOR_LIMITS.importPhrasesMax, hints: EDITOR_LIMITS.importPhrasesMax * EDITOR_LIMITS.importHintsPerPhrase }

export type ContentBundle = {
  format: typeof CONTENT_BUNDLE_FORMAT
  version: 1 | 2
  exportedAt: string
  phrases: Array<{ language: string; difficulty: string; phrases: StoredPhrase[] }>
  wheels: StoredWheel[]
  classification?: { phrases: Record<string, PersonalClassification> }
  hidden?: { phrases: string[] }
}

const BundleEnvelopeSchema = z.object({ format: z.unknown(), version: z.unknown() })
/** The records of a group are checked one by one below: the list itself is never copied (bounded memory). */
const RecordListSchema = z.custom<unknown[]>((value) => Array.isArray(value), { message: 'Expected array' })
/** Phrase groups (language/difficulty files) per bundle. */
export const BUNDLE_GROUPS_MAX = 1_000
const BundleSchema = z.strictObject({
  format: z.literal(CONTENT_BUNDLE_FORMAT),
  version: z.union([z.literal(1), z.literal(2)]),
  exportedAt: z.string().max(40).optional(),
  phrases: z.array(z.strictObject({ language: z.string().max(64), difficulty: z.string().max(64), phrases: RecordListSchema })).max(BUNDLE_GROUPS_MAX),
  wheels: z.array(z.unknown()).max(EDITOR_LIMITS.importWheelsMax),
  classification: z.strictObject({ phrases: z.record(z.string().min(1).max(200), z.unknown()) }).optional(),
  hidden: z.strictObject({ phrases: z.array(z.string().min(1).max(200)).max(EDITOR_LIMITS.importPhrasesHardMax) }).optional()
})

function zodIssues(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>, prefix: string): FieldIssue[] {
  return issues.slice(0, 50).map((issue) => {
    const path = formatIssuePath(issue.path)
    return { path: path ? (path.startsWith('[') ? `${prefix}${path}` : `${prefix}.${path}`) : prefix, message: issue.message }
  })
}

const MAX_ERRORS = 200

/**
 * Validates and cleans the records of one group. `consume`: each source record
 * is released once cleaned (the source is a parse result owned by the caller),
 * so the raw document and the cleaned records never both exist in full.
 */
function parsePhrases(values: unknown[], prefix: string, errors: FieldIssue[], language: string, consume: boolean): StoredPhrase[] {
  const phrases: StoredPhrase[] = []
  values.forEach((value, index) => {
    if (consume) values[index] = undefined
    const at = `${prefix}[${index}]`
    const parsed = PhraseSchema.safeParse(value)
    if (!parsed.success) {
      if (errors.length < MAX_ERRORS) errors.push(...zodIssues(parsed.error.issues, at))
      return
    }
    const cleaned = cleanStoredPhrase(parsed.data, at, language)
    if (errors.length < MAX_ERRORS) errors.push(...cleaned.issues)
    else if (cleaned.issues.length > 0) errors.push(cleaned.issues[0] as FieldIssue)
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

function limitErrors(phrases: number, hints: number, limits: ImportLimits): FieldIssue[] {
  const errors: FieldIssue[] = []
  if (phrases > limits.phrases) errors.push({ path: 'phrases', message: `Al massimo ${limits.phrases} frasi per import (il file ne contiene ${phrases}).` })
  if (hints > limits.hints) errors.push({ path: 'phrases', message: `Al massimo ${limits.hints} suggerimenti per import (il file ne contiene ${hints}).` })
  return errors
}

function countHints(values: readonly unknown[]): number {
  let hints = 0
  for (const value of values) {
    const list = value && typeof value === 'object' ? (value as { hints?: unknown }).hints : undefined
    if (Array.isArray(list)) hints += list.length
  }
  return hints
}

/**
 * Structural parse and record validation of an import source (no conflict analysis).
 * `consume`: the source is not used afterwards and its records are released while they are validated.
 */
export function parseImportSource(source: unknown, target: { language?: string | undefined; difficulty?: string | undefined }, limits: ImportLimits = DEFAULT_IMPORT_LIMITS, options: { consume?: boolean } = {}): ParsedImport {
  const consume = options.consume === true
  const errors: FieldIssue[] = []
  const result: ParsedImport = { kind: null, bundleVersion: null, phraseGroups: [], wheels: [], classification: null, hidden: null, errors, unsupported: false }

  if (Array.isArray(source)) {
    result.kind = 'phrase_file'
    const language = target.language ?? ''
    const difficulty = target.difficulty ?? ''
    if (!CONTENT_SEGMENT_PATTERN.test(language)) errors.push({ path: 'language', message: 'Lingua: scegli un identificativo valido (minuscole, cifre, _ o -).' })
    if (!CONTENT_SEGMENT_PATTERN.test(difficulty)) errors.push({ path: 'difficulty', message: 'Difficoltà: scegli un identificativo valido (minuscole, cifre, _ o -).' })
    const tooMany = limitErrors(source.length, countHints(source), limits)
    if (tooMany.length > 0) errors.push(...tooMany)
    else result.phraseGroups.push({ language, difficulty, phrases: parsePhrases(source, 'phrases', errors, language, consume) })
  } else if (source !== null && typeof source === 'object' && 'format' in source) {
    const envelope = BundleEnvelopeSchema.safeParse(source)
    if (!envelope.success || envelope.data.format !== CONTENT_BUNDLE_FORMAT || !(CONTENT_BUNDLE_VERSIONS as readonly unknown[]).includes(envelope.data.version)) {
      result.unsupported = true
      errors.push({ path: 'format', message: `Formato o versione non supportati (atteso "${CONTENT_BUNDLE_FORMAT}" versione 1 o 2).` })
      return result
    }
    result.kind = 'bundle'
    const parsed = BundleSchema.safeParse(source)
    if (!parsed.success) {
      errors.push(...zodIssues(parsed.error.issues, 'bundle'))
      return result
    }
    result.bundleVersion = parsed.data.version
    const total = parsed.data.phrases.reduce((sum, group) => sum + group.phrases.length, 0)
    const hints = parsed.data.phrases.reduce((sum, group) => sum + countHints(group.phrases), 0)
    const tooMany = limitErrors(total, hints, limits)
    if (tooMany.length > 0) {
      errors.push(...tooMany)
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
      result.phraseGroups.push({ language: group.language, difficulty: group.difficulty, phrases: parsePhrases(group.phrases, `${at}.phrases`, errors, group.language, consume) })
    })
    parsed.data.wheels.forEach((value, index) => {
      const wheel = parseWheel(value, `wheels[${index}]`, errors)
      if (wheel) result.wheels.push(wheel)
    })
    if (parsed.data.classification) {
      if (parsed.data.version !== 2) errors.push({ path: 'classification', message: 'La classificazione richiede la versione 2 del pacchetto.' })
      const classification: Record<string, PersonalClassification> = {}
      for (const [id, value] of Object.entries(parsed.data.classification.phrases)) {
        const entry = PersonalClassificationSchema.safeParse(value)
        if (!entry.success) errors.push({ path: `classification.phrases.${id}`, message: 'Classificazione non valida (pubblico, fascia e Famiglia: fascia e Famiglia solo per Junior).' })
        else classification[id] = entry.data
      }
      result.classification = classification
    }
    if (parsed.data.hidden) {
      if (parsed.data.version !== 2) errors.push({ path: 'hidden', message: 'Le esclusioni richiedono la versione 2 del pacchetto.' })
      result.hidden = [...new Set(parsed.data.hidden.phrases)]
    }
  } else if (source !== null && typeof source === 'object' && 'segments' in source) {
    result.kind = 'wheel_file'
    const wheel = parseWheel(source, 'wheel', errors)
    if (wheel) result.wheels.push(wheel)
  } else {
    result.unsupported = true
    errors.push({ path: '', message: 'File non riconosciuto: serve un pacchetto esportato, un file di frasi o una ruota.' })
    return result
  }

  // Ids repeated inside the import itself (also across groups and parts of a chunked upload).
  const phraseIds = new Map<string, string>()
  result.phraseGroups.forEach((group, groupIndex) =>
    group.phrases.forEach((phrase, index) => {
      if (phraseIds.has(phrase.id)) errors.push({ path: `phrases[${groupIndex}][${index}].id`, message: `Identificativo "${phrase.id}" ripetuto nell'import.` })
      phraseIds.set(phrase.id, group.language)
    })
  )
  if (result.classification) {
    for (const id of Object.keys(result.classification)) if (!phraseIds.has(id)) errors.push({ path: `classification.phrases.${id}`, message: `Classificazione di "${id}", che non è nel pacchetto.` })
  }
  const wheelIds = new Set<string>()
  result.wheels.forEach((wheel, index) => {
    if (wheelIds.has(wheel.id)) errors.push({ path: `wheels[${index}].id`, message: `Ruota "${wheel.id}" ripetuta nell'import.` })
    wheelIds.add(wheel.id)
  })
  return result
}

export function buildBundle(phrases: ContentBundle['phrases'], wheels: StoredWheel[], now: number, classification: Record<string, PersonalClassification> = {}, hidden: string[] = []): ContentBundle {
  const classified = Object.keys(classification).sort()
  const hiddenIds = [...new Set(hidden)].sort()
  const bundle: ContentBundle = {
    format: CONTENT_BUNDLE_FORMAT,
    version: classified.length > 0 || hiddenIds.length > 0 ? 2 : 1,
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
  if (classified.length > 0) bundle.classification = { phrases: Object.fromEntries(classified.map((id) => [id, classification[id] as PersonalClassification])) }
  if (hiddenIds.length > 0) bundle.hidden = { phrases: hiddenIds }
  return bundle
}
