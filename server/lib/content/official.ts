import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { AGE_BANDS, OFFICIAL_CATALOG_IDS, textKey, type AgeBand, type Audience, type OfficialCatalogId } from '../../../shared/content/catalog.ts'
import { CONTENT_BUNDLE_FORMAT, phraseFileKey, type StoredPhrase } from '../../../shared/content/editor.ts'
import { canonicalAnswer, catalogText, letterIndexes } from '../../../shared/game/phrase.ts'
import { PhraseFileSchema } from '../../../shared/schemas/content.ts'
import { formatIssuePath, type ContentIssue } from '../data/content-validation.ts'
import { safeErrorMessage } from './editor-errors.ts'
import { contentFingerprint, emptyLineage, LINEAGE_FILE, LineageSchema, type Lineage } from './lineage.ts'

/**
 * Official layer: the read-only catalogs shipped with the app.
 *
 * - Classic IT: `examples/phrases/<language>/<difficulty>.json` (original
 *   source since 1.0; the 0400e83a bundle digest stays reproducible);
 * - Classic EN/ES/FR/DE: `catalogs/classic/scattafrase-content.<lang>.json`
 *   (`scattafrase-content` v1 bundles, byte-identical to the V1-R3 delivery);
 * - Junior IT: `catalogs/junior/it/{<difficulty>.json, METADATA.json,
 *   FAMILY.json}`. The classification comes only from METADATA; FAMILY must
 *   be exactly the ids with `familyEligible`; any inconsistency rejects the
 *   whole Junior catalog (conservative) and quarantines its ids.
 *
 * The layer is never written. It is cached per process and re-read only when
 * one of its files changes (size or mtime), so an editor reload costs only the
 * data directory.
 */

const SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_TAG_LENGTH = 100
const MAX_HINT_ID_LENGTH = 100

export type OfficialRecord = {
  id: string
  language: string
  difficulty: string
  /** Canonical stored shape (defaults applied), exactly as shipped. */
  stored: StoredPhrase
  catalog: OfficialCatalogId
  audience: Audience
  ageBand: AgeBand | null
  familyEligible: boolean
  /** `contentFingerprint` of the shipped version. */
  fingerprint: string
  /** Normalized solution (`catalogText`). */
  text: string
  textKey: string
}

export type OfficialCatalogStatus = {
  id: OfficialCatalogId
  /** `missing`: not shipped in this installation (e.g. a test fixture); `rejected`: inconsistent, never loaded. */
  status: 'ok' | 'rejected' | 'missing'
  phrases: number
  hints: number
  languages: string[]
  difficulties: string[]
  issue: string | null
}

export type OfficialLayer = {
  records: OfficialRecord[]
  byId: ReadonlyMap<string, OfficialRecord>
  catalogs: OfficialCatalogStatus[]
  /** Ids of a rejected catalog: never playable, not even from a local copy. */
  quarantined: ReadonlySet<string>
  lineage: Lineage
  /** Official category tags (`catalogs/CATEGORIES.json`), null when the registry is not shipped. */
  categories: { classic: ReadonlySet<string>; junior: ReadonlySet<string> } | null
  issues: ContentIssue[]
}

export type OfficialSources = { examplesDir: string | null; catalogsDir: string | null }

const JuniorMetadataSchema = z.array(
  z.strictObject({
    id: z.string().min(1).max(200),
    audience: z.literal('junior'),
    language: z.string().min(1).max(64),
    ageBand: z.enum(AGE_BANDS),
    familyEligible: z.boolean(),
    category: z.string().min(1).max(MAX_TAG_LENGTH),
    difficulty: z.string().min(1).max(64),
    categoryLabel: z.string().min(1).max(200)
  })
)
const FamilySchema = z.array(z.string().min(1).max(200))
const ClassicBundleSchema = z.strictObject({
  format: z.literal(CONTENT_BUNDLE_FORMAT),
  version: z.literal(1),
  exportedAt: z.string().max(40).optional(),
  phrases: z.array(z.strictObject({ language: z.string().max(64), difficulty: z.string().max(64), phrases: z.unknown() })).max(100),
  wheels: z.array(z.unknown()).max(0)
})

const CLASSIC_BUNDLE = /^scattafrase-content\.([a-z0-9][a-z0-9_-]{0,63})\.json$/

function toStored(phrase: z.infer<typeof PhraseFileSchema>[number]): StoredPhrase {
  return {
    id: phrase.id,
    text: phrase.text,
    tags: [...phrase.tags],
    hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
    enabled: phrase.enabled,
    notes: phrase.notes ?? null
  }
}

/** Runtime checks of one record (same as the data directory loader). Null when acceptable. */
export function recordProblem(stored: StoredPhrase, language: string): string | null {
  if (letterIndexes(catalogText(stored.text, language)).length === 0) return 'phrase has no letters to guess'
  if (stored.tags.some((tag) => tag.length > MAX_TAG_LENGTH) || stored.hints.some((hint) => hint.id.length > MAX_HINT_ID_LENGTH)) return `tags and hint ids must be at most ${MAX_TAG_LENGTH} characters`
  return null
}

type Draft = Omit<OfficialRecord, 'fingerprint' | 'text' | 'textKey'>

function finish(draft: Draft): OfficialRecord {
  const text = catalogText(draft.stored.text, draft.language)
  return { ...draft, fingerprint: contentFingerprint(draft.stored), text, textKey: textKey(draft.language, canonicalAnswer(text, draft.language)) }
}

function readJson(path: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, 'utf8')) }
  } catch (error) {
    return { ok: false, reason: `cannot read JSON: ${safeErrorMessage(error)}` }
  }
}

function list(dir: string): string[] {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

function classicCatalogOf(language: string): OfficialCatalogId {
  const id = `classic-${language}`
  return (OFFICIAL_CATALOG_IDS as readonly string[]).includes(id) ? (id as OfficialCatalogId) : 'classic-it'
}

/** Classic records of the bundled examples (`examples/phrases/<language>/<difficulty>.json`). */
function readExamples(dir: string, issues: ContentIssue[]): Draft[] {
  const drafts: Draft[] = []
  const root = join(dir, 'phrases')
  for (const language of list(root).filter((name) => SEGMENT.test(name))) {
    for (const name of list(join(root, language)).filter((file) => file.endsWith('.json') && SEGMENT.test(file.slice(0, -5)))) {
      const label = `examples/phrases/${language}/${name}`
      const json = readJson(join(root, language, name))
      if (!json.ok) {
        issues.push({ file: label, path: '', message: json.reason })
        continue
      }
      const parsed = PhraseFileSchema.safeParse(json.value)
      if (!parsed.success) {
        for (const issue of parsed.error.issues.slice(0, 20)) issues.push({ file: label, path: formatIssuePath(issue.path), message: issue.message })
        continue
      }
      const difficulty = name.slice(0, -5)
      parsed.data.forEach((phrase) => drafts.push({ id: phrase.id, language, difficulty, stored: toStored(phrase), catalog: classicCatalogOf(language), audience: 'classic', ageBand: null, familyEligible: false }))
    }
  }
  return drafts
}

/** International Classic bundles (`catalogs/classic/scattafrase-content.<lang>.json`). */
function readClassicBundles(dir: string, issues: ContentIssue[], statuses: Map<OfficialCatalogId, OfficialCatalogStatus>): Draft[] {
  const drafts: Draft[] = []
  for (const name of list(join(dir, 'classic'))) {
    const match = CLASSIC_BUNDLE.exec(name)
    if (!match) continue
    const language = match[1] as string
    const catalog = `classic-${language}`
    const label = `catalogs/classic/${name}`
    if (!(OFFICIAL_CATALOG_IDS as readonly string[]).includes(catalog) || catalog === 'classic-it') {
      issues.push({ file: label, path: '', message: 'unknown official catalog: ignored' })
      continue
    }
    const reject = (message: string) => {
      issues.push({ file: label, path: '', message })
      statuses.set(catalog as OfficialCatalogId, { ...emptyStatus(catalog as OfficialCatalogId), status: 'rejected', issue: message })
    }
    const json = readJson(join(dir, 'classic', name))
    if (!json.ok) {
      reject(json.reason)
      continue
    }
    const bundle = ClassicBundleSchema.safeParse(json.value)
    if (!bundle.success) {
      reject('not a scattafrase-content v1 bundle without wheels')
      continue
    }
    const own: Draft[] = []
    let problem: string | null = null
    for (const group of bundle.data.phrases) {
      if (group.language !== language || !SEGMENT.test(group.difficulty)) {
        problem = `group ${group.language}/${group.difficulty} does not belong to ${language}`
        break
      }
      const parsed = PhraseFileSchema.safeParse(group.phrases)
      if (!parsed.success) {
        problem = `invalid records in ${group.difficulty}: ${parsed.error.issues[0]?.message ?? 'invalid'}`
        break
      }
      for (const phrase of parsed.data) own.push({ id: phrase.id, language, difficulty: group.difficulty, stored: toStored(phrase), catalog: catalog as OfficialCatalogId, audience: 'classic', ageBand: null, familyEligible: false })
    }
    if (problem) {
      reject(problem)
      continue
    }
    drafts.push(...own)
  }
  return drafts
}

/** Junior IT lists + METADATA + FAMILY, checked together (all or nothing). */
function readJunior(dir: string, issues: ContentIssue[], quarantined: Set<string>): { drafts: Draft[]; status: OfficialCatalogStatus } {
  const base = join(dir, 'junior', 'it')
  const status = emptyStatus('junior-it')
  const files = list(base)
  if (files.length === 0) return { drafts: [], status }
  const drafts: Draft[] = []
  const problems: string[] = []
  const listIds = new Set<string>()
  for (const name of files.filter((file) => file.endsWith('.json') && SEGMENT.test(file.slice(0, -5)))) {
    const json = readJson(join(base, name))
    const parsed = json.ok ? PhraseFileSchema.safeParse(json.value) : null
    if (!json.ok || !parsed?.success) {
      problems.push(`${name}: ${json.ok ? 'invalid phrase file' : json.reason}`)
      // Ids of a damaged list are still quarantined when they can be read.
      if (json.ok && Array.isArray(json.value)) for (const item of json.value) if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') quarantined.add((item as { id: string }).id)
      continue
    }
    const difficulty = name.slice(0, -5)
    for (const phrase of parsed.data) {
      quarantined.add(phrase.id)
      if (listIds.has(phrase.id)) problems.push(`id ${phrase.id} repeated across lists`)
      listIds.add(phrase.id)
      drafts.push({ id: phrase.id, language: 'it', difficulty, stored: toStored(phrase), catalog: 'junior-it', audience: 'junior', ageBand: null, familyEligible: false })
    }
  }
  const metaJson = readJson(join(base, 'METADATA.json'))
  const metadata = metaJson.ok ? JuniorMetadataSchema.safeParse(metaJson.value) : null
  const familyJson = readJson(join(base, 'FAMILY.json'))
  const family = familyJson.ok ? FamilySchema.safeParse(familyJson.value) : null
  if (!metadata?.success) problems.push('METADATA.json missing or invalid')
  if (!family?.success) problems.push('FAMILY.json missing or invalid')
  if (metadata?.success && family?.success) {
    const byId = new Map<string, (typeof metadata.data)[number]>()
    for (const entry of metadata.data) {
      quarantined.add(entry.id)
      if (byId.has(entry.id)) problems.push(`METADATA: id ${entry.id} repeated`)
      byId.set(entry.id, entry)
    }
    for (const id of byId.keys()) if (!listIds.has(id)) problems.push(`METADATA: orphan id ${id}`)
    const familySet = new Set(family.data)
    if (familySet.size !== family.data.length) problems.push('FAMILY: repeated ids')
    for (const id of familySet) if (!byId.has(id)) problems.push(`FAMILY: id ${id} without metadata`)
    for (const draft of drafts) {
      const entry = byId.get(draft.id)
      if (!entry) {
        problems.push(`METADATA: id ${draft.id} not classified`)
        continue
      }
      if (entry.language !== draft.language) problems.push(`METADATA: language of ${draft.id}`)
      if (entry.difficulty !== draft.difficulty) problems.push(`METADATA: difficulty of ${draft.id} contradicts its list`)
      if (!draft.stored.tags.includes(entry.category)) problems.push(`METADATA: category of ${draft.id} contradicts its tags`)
      if (entry.familyEligible !== familySet.has(draft.id)) problems.push(`FAMILY: ${draft.id} contradicts familyEligible`)
      draft.ageBand = entry.ageBand
      draft.familyEligible = entry.familyEligible
    }
  }
  if (problems.length > 0) {
    const message = `Junior catalog rejected (${problems.length} problem${problems.length === 1 ? '' : 's'}; first: ${problems[0]})`
    issues.push({ file: 'catalogs/junior/it', path: '', message })
    return { drafts: [], status: { ...status, status: 'rejected', issue: message } }
  }
  return { drafts, status }
}

function emptyStatus(id: OfficialCatalogId): OfficialCatalogStatus {
  return { id, status: 'missing', phrases: 0, hints: 0, languages: [], difficulties: [], issue: null }
}

function readLineage(dir: string, issues: ContentIssue[]): Lineage {
  const path = join(dir, LINEAGE_FILE)
  if (!existsSync(path)) return emptyLineage()
  const json = readJson(path)
  const parsed = json.ok ? LineageSchema.safeParse(json.value) : null
  if (!parsed?.success) {
    issues.push({ file: `catalogs/${LINEAGE_FILE}`, path: '', message: 'unreadable lineage: local copies of older official versions count as customizations' })
    return emptyLineage()
  }
  return parsed.data
}

/** Builds the official layer (uncached). */
export function buildOfficialLayer(sources: OfficialSources): OfficialLayer {
  const issues: ContentIssue[] = []
  const quarantined = new Set<string>()
  const statuses = new Map<OfficialCatalogId, OfficialCatalogStatus>()
  const drafts: Draft[] = []
  if (sources.examplesDir) drafts.push(...readExamples(sources.examplesDir, issues))
  let lineage = emptyLineage()
  let categories: OfficialLayer['categories'] = null
  if (sources.catalogsDir && existsSync(sources.catalogsDir)) {
    const registry = readJson(join(sources.catalogsDir, 'CATEGORIES.json'))
    if (registry.ok && registry.value && typeof registry.value === 'object') {
      const value = registry.value as { classic?: Record<string, unknown>; junior?: Record<string, unknown> }
      categories = { classic: new Set(Object.keys(value.classic ?? {})), junior: new Set(Object.keys(value.junior ?? {})) }
    }
    drafts.push(...readClassicBundles(sources.catalogsDir, issues, statuses))
    const junior = readJunior(sources.catalogsDir, issues, quarantined)
    drafts.push(...junior.drafts)
    if (junior.status.status === 'rejected') statuses.set('junior-it', junior.status)
    lineage = readLineage(sources.catalogsDir, issues)
  }
  const records: OfficialRecord[] = []
  const byId = new Map<string, OfficialRecord>()
  for (const draft of drafts) {
    const label = `official/${draft.catalog}/${phraseFileKey(draft.language, draft.difficulty)}`
    const owner = byId.get(draft.id)
    if (owner) {
      issues.push({ file: label, path: draft.id, message: `phrase id "${draft.id}" is also used in ${owner.catalog}` })
      continue
    }
    const problem = recordProblem(draft.stored, draft.language)
    if (problem) {
      issues.push({ file: label, path: draft.id, message: problem })
      continue
    }
    const record = finish(draft)
    records.push(record)
    byId.set(record.id, record)
  }
  // A rejected catalog never quarantines the ids another catalog loaded.
  for (const id of byId.keys()) quarantined.delete(id)
  const catalogs: OfficialCatalogStatus[] = OFFICIAL_CATALOG_IDS.map((id) => {
    const status = statuses.get(id)
    if (status) return status
    const own = records.filter((record) => record.catalog === id)
    if (own.length === 0) return emptyStatus(id)
    return {
      id,
      status: 'ok',
      phrases: own.length,
      hints: own.reduce((sum, record) => sum + record.stored.hints.length, 0),
      languages: [...new Set(own.map((record) => record.language))].sort(),
      difficulties: [...new Set(own.map((record) => record.difficulty))].sort(),
      issue: null
    }
  })
  return { records, byId, catalogs, quarantined, lineage, categories, issues }
}

/** Size and mtime of every file the layer reads: the cache key. */
function signature(sources: OfficialSources): string {
  const parts: string[] = [String(sources.examplesDir), String(sources.catalogsDir)]
  const visit = (dir: string, depth: number): void => {
    for (const name of list(dir)) {
      const path = join(dir, name)
      try {
        const stat = statSync(path)
        if (stat.isDirectory()) {
          if (depth < 3) visit(path, depth + 1)
        } else parts.push(`${path}:${stat.size}:${stat.mtimeMs}`)
      } catch {
        parts.push(`${path}:gone`)
      }
    }
  }
  if (sources.examplesDir) visit(join(sources.examplesDir, 'phrases'), 0)
  if (sources.catalogsDir) visit(sources.catalogsDir, 0)
  return parts.join('\n')
}

const cache = new Map<string, { signature: string; layer: OfficialLayer }>()

/** Cached official layer: re-read only when a file of the layer changed. */
export function loadOfficialLayer(sources: OfficialSources): OfficialLayer {
  const key = `${sources.examplesDir}\n${sources.catalogsDir}`
  const current = signature(sources)
  const hit = cache.get(key)
  if (hit && hit.signature === current) return hit.layer
  const layer = buildOfficialLayer(sources)
  cache.set(key, { signature: current, layer })
  if (cache.size > 16) cache.delete(cache.keys().next().value as string)
  return layer
}
