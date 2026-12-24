import { dirname, join } from 'node:path'
import { emptyClassification, type AgeBand, type Audience, type CatalogId, type ClassificationFile, type PhraseOrigin } from '../../../shared/content/catalog.ts'
import type { ContentIssue } from '../data/content-validation.ts'
import { emptyOverrides, readClassification, readOverrides, CLASSIFICATION_FILE, OVERRIDES_FILE, type OverridesFile } from './classification.ts'
import { readEditorMeta, EDITOR_META_FILE, type EditorMeta } from './meta.ts'
import { loadOfficialLayer, type OfficialCatalogStatus, type OfficialLayer } from './official.ts'
import { resolveOverlay, type Overlay } from './overlay.ts'
import { readRootContent, type PhraseFile } from './store.ts'

/**
 * Runtime phrase catalog.
 *
 * Two layers, merged at load time (nothing is ever copied or rewritten):
 * the official read-only catalogs (`official.ts`: Classic IT in `examples/`,
 * Classic EN/ES/FR/DE and Junior IT in `catalogs/`, a sibling of
 * `examples/`) and the local layer of the data directory
 * (`phrases/<language>/<difficulty>.json` customizations and personal content,
 * `.editor/` sidecars), resolved by `overlay.ts`. Language and difficulty come
 * from the path. Invalid files and records are skipped and reported, so the
 * Host can keep playing with the valid ones. Usage counters live in SQLite,
 * never in the JSON.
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
  /** Classification facts (`shared/content/catalog.ts`). */
  audience: Audience
  ageBand: AgeBand | null
  familyEligible: boolean
  catalog: CatalogId
  origin: PhraseOrigin
  /** Language + canonical answer: equal keys are the same solution for anti-repetition. */
  textKey: string
}

export type ContentOrigin = 'data' | 'examples'

export type PhraseCatalog = {
  /** `data`: the data directory holds local records; `examples`: official catalogs only; `none`: nothing playable. */
  origin: ContentOrigin | 'none'
  /** Enabled, valid, playable phrases only (enabled catalogs, never hidden or retired records). */
  phrases: CatalogPhrase[]
  issues: ContentIssue[]
  byId(id: string): CatalogPhrase | undefined
  /** State of each official catalog (shipped, rejected, enabled). */
  officialCatalogs?: Array<OfficialCatalogStatus & { enabled: boolean }> | undefined
}

export type ContentRootRef = { origin: ContentOrigin; dir: string }

/** Everything the phrase layer reads, once per load (catalogs and editor snapshot share it). */
export type PhraseState = {
  official: OfficialLayer
  dataDir: string | null
  dataFiles: PhraseFile[]
  meta: { ok: true; value: EditorMeta } | { ok: false; reason: string } | null
  classification: { ok: boolean; value: ClassificationFile; reason: string | null }
  overrides: { ok: boolean; value: OverridesFile; reason: string | null }
  overlay: Overlay
  issues: ContentIssue[]
}

/** Official sources of a list of roots: the examples root, and the `catalogs/` directory next to it. */
export function officialSources(roots: readonly ContentRootRef[]): { examplesDir: string | null; catalogsDir: string | null } {
  const examples = roots.find((root) => root.origin === 'examples')
  return { examplesDir: examples?.dir ?? null, catalogsDir: examples ? join(dirname(examples.dir), 'catalogs') : null }
}

export function loadPhraseState(roots: readonly ContentRootRef[], preloadedData?: { phraseFiles: PhraseFile[] }): PhraseState {
  const official = loadOfficialLayer(officialSources(roots))
  const data = roots.find((root) => root.origin === 'data') ?? null
  const issues: ContentIssue[] = [...official.issues]
  let meta: PhraseState['meta'] = null
  let classification: PhraseState['classification'] = { ok: true, value: emptyClassification(), reason: null }
  let overrides: PhraseState['overrides'] = { ok: true, value: emptyOverrides(), reason: null }
  let dataFiles: PhraseFile[] = []
  if (data) {
    const read = readEditorMeta(data.dir)
    meta = read.ok ? { ok: true, value: read.meta } : { ok: false, reason: read.reason }
    if (!read.ok) issues.push({ file: `data/${EDITOR_META_FILE}`, path: '', message: read.reason })
    const classified = readClassification(data.dir)
    classification = { ok: classified.ok, value: classified.value, reason: classified.ok ? null : classified.reason }
    if (!classified.ok) issues.push({ file: `data/${CLASSIFICATION_FILE}`, path: '', message: `${classified.reason}: personal content is treated as Classic and every catalog as enabled` })
    const based = readOverrides(data.dir)
    overrides = { ok: based.ok, value: based.value, reason: based.ok ? null : based.reason }
    if (!based.ok) issues.push({ file: `data/${OVERRIDES_FILE}`, path: '', message: based.reason })
    dataFiles = preloadedData?.phraseFiles ?? readRootContent(data.dir, { wheels: false }).phraseFiles
  }
  const overlay = resolveOverlay({
    official,
    dataFiles,
    retired: new Set(meta?.ok ? meta.value.retired.phrases : []),
    classification: classification.value,
    overrides: overrides.value
  })
  issues.push(...overlay.issues)
  return { official, dataDir: data?.dir ?? null, dataFiles, meta, classification, overrides, overlay, issues }
}

export function catalogFromState(state: PhraseState): PhraseCatalog {
  const phrases: CatalogPhrase[] = []
  for (const phrase of state.overlay.phrases) {
    if (!phrase.playable) continue
    phrases.push({
      id: phrase.id,
      language: phrase.language,
      difficulty: phrase.difficulty,
      text: phrase.text,
      tags: [...phrase.stored.tags],
      hints: phrase.stored.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
      audience: phrase.audience,
      ageBand: phrase.ageBand,
      familyEligible: phrase.familyEligible,
      catalog: phrase.catalog,
      origin: phrase.origin,
      textKey: phrase.textKey
    })
  }
  const origin: PhraseCatalog['origin'] = state.overlay.hasLocal ? 'data' : phrases.length > 0 ? 'examples' : 'none'
  const disabled = new Set<string>(state.classification.value.disabledCatalogs)
  const index = new Map(phrases.map((phrase) => [phrase.id, phrase]))
  return {
    origin,
    phrases,
    issues: state.issues,
    byId: (id) => index.get(id),
    officialCatalogs: state.official.catalogs.map((catalog) => ({ ...catalog, enabled: !disabled.has(catalog.id) }))
  }
}

/**
 * Loads the playable catalog of a list of roots (`data`, `examples`). The
 * `pinned` option of earlier versions is accepted and ignored: the official
 * catalogs are always the base layer and are hidden only record by record.
 */
export function loadPhraseCatalog(roots: ReadonlyArray<ContentRootRef>, _options: { pinned?: ContentOrigin } = {}): PhraseCatalog {
  return catalogFromState(loadPhraseState(roots))
}
