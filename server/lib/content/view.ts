import { importFileBytesLimit } from './import-capacity.ts'
import { cleanStoredPhrase, EDITOR_LIMITS, EMPTY_LOCATION_REVISION, phraseFileKey, type EditorContentView, type EditorPhrase, type EditorPhraseFile, type EditorQuery, type EditorWheel } from '../../../shared/content/editor.ts'
import { audienceAcceptsLanguage } from '../../../shared/content/catalog.ts'
import { CLASSIFICATION_FILE, OVERRIDES_FILE } from './classification.ts'
import { JUNIOR_LANGUAGE_MESSAGE } from './junior-language.ts'
import { EDITOR_META_FILE } from './meta.ts'
import type { ResolvedPhrase } from './overlay.ts'
import { wheelProblems } from './store.ts'
import type { Snapshot } from './working.ts'
import { DEFAULT_WHEEL_ID } from './wheels.ts'

/**
 * The editor view: every record (official, customized, personal) by place,
 * with origin, catalog, audience and what the game would skip; revisions;
 * official catalogs; hidden official records; files that cannot be read (name
 * and reason only). Sent only to an authorized editor request, never to the
 * Board, a Player or the Host game views.
 */

/** `version`: identity of this view (`EditorContentView.version`). */
export type ViewOptions = { importMaxPhrases: number; importFileBytes?: number; version: string; query?: EditorQuery | undefined }

function matches(phrase: ResolvedPhrase, query: EditorQuery | undefined): boolean {
  if (!query) return true
  if (query.language !== undefined && phrase.language !== query.language) return false
  if (query.catalog !== undefined && phrase.catalog !== query.catalog) return false
  if (query.origin !== undefined && phrase.origin !== query.origin) return false
  if (query.audience === 'family') return phrase.audience === 'junior' && phrase.familyEligible
  if (query.audience !== undefined && phrase.audience !== query.audience) return false
  return true
}

function problemsOf(phrase: ResolvedPhrase): string[] {
  // Official records are checked when the catalog loads: only local records can carry editor problems.
  if (phrase.state === 'official') return []
  const list = cleanStoredPhrase(phrase.stored, 'phrase', phrase.language).issues.map((issue) => issue.message)
  if (phrase.duplicate) list.push('Identificativo già usato in un altro file: questa copia è ignorata.')
  else if (phrase.state === 'quarantined') list.push('Identificativo di un catalogo ufficiale rifiutato: non viene usato.')
  else if (phrase.problem && list.length === 0) list.push(phrase.problem)
  // A stored Junior classification on content Junior does not have (kept as it is, never drawn as Junior or Family).
  if (!audienceAcceptsLanguage(phrase.audience, phrase.language)) list.push(JUNIOR_LANGUAGE_MESSAGE)
  return list
}

function editorPhrase(phrase: ResolvedPhrase): EditorPhrase {
  return {
    id: phrase.id,
    text: phrase.stored.text,
    tags: [...phrase.stored.tags],
    hints: phrase.stored.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })),
    enabled: phrase.stored.enabled,
    notes: phrase.stored.notes,
    problems: problemsOf(phrase),
    origin: phrase.origin,
    catalog: phrase.catalog,
    audience: phrase.audience,
    ageBand: phrase.ageBand,
    familyEligible: phrase.familyEligible,
    classification: phrase.classification,
    catalogEnabled: phrase.catalogEnabled,
    playable: phrase.playable,
    updateAvailable: phrase.updateAvailable,
    retiredOfficial: phrase.state === 'retired-official',
    hasLocalCopy: phrase.official !== null && phrase['local'] !== null
  }
}

export function buildEditorView(snapshot: Snapshot, options: ViewOptions): EditorContentView {
  const issues: EditorContentView['issues'] = []
  const label = (origin: string, path: string) => `${origin === 'examples' ? 'examples' : 'data'}/${path}`
  if (snapshot.metaError) issues.push({ file: `data/${EDITOR_META_FILE}`, message: snapshot.metaError })
  const state = snapshot.phrases.state
  if (state.classification.reason) issues.push({ file: `data/${CLASSIFICATION_FILE}`, message: state.classification.reason })
  if (state.overrides.reason) issues.push({ file: `data/${OVERRIDES_FILE}`, message: state.overrides.reason })
  if (snapshot.pending) issues.push({ file: 'data/.editor/journal.json', message: 'salvataggio interrotto: riavvia il server per completarlo' })
  if (!snapshot.dataDir) issues.push({ file: 'data', message: 'directory dati non configurata' })
  for (const issue of state.official.issues) issues.push({ file: issue.file, message: issue.message })
  for (const file of snapshot.phrases.files) if (!file.phrases) issues.push({ file: `data/${file.path}`, message: file.error ?? 'file non valido' })

  const groups = new Map<string, EditorPhraseFile>()
  const group = (language: string, difficulty: string): EditorPhraseFile => {
    const key = phraseFileKey(language, difficulty)
    let entry = groups.get(key)
    if (!entry) {
      const file = snapshot.phrases.files.find((item) => item.key === key && item.phrases)
      entry = { key, language, difficulty, revision: file?.revision ?? EMPTY_LOCATION_REVISION, phrases: [] }
      groups.set(key, entry)
    }
    return entry
  }
  // Empty data files keep their place (and revision) in the view.
  for (const file of snapshot.phrases.files) if (file.phrases && (!options.query || options.query.language === undefined || options.query.language === file.language)) group(file.language, file.difficulty)
  const counts = { total: 0, playable: 0, official: 0, modified: 0, personal: 0, classic: 0, junior: 0, family: 0 }
  for (const phrase of state.overlay.phrases) {
    counts.total += 1
    if (phrase.playable) counts.playable += 1
    counts[phrase.origin] += 1
    // Junior/Family statistics follow the admission rule: a record in a language Junior does not have is never counted there.
    const fits = audienceAcceptsLanguage(phrase.audience, phrase.language)
    if (fits) counts[phrase.audience] += 1
    if (fits && phrase.audience === 'junior' && phrase.familyEligible) counts.family += 1
    if (!matches(phrase, options.query)) continue
    group(phrase.language, phrase.difficulty).phrases.push(editorPhrase(phrase))
  }
  const files = [...groups.values()].sort((a, b) => (a.language === b.language ? a.difficulty.localeCompare(b.difficulty) : a.language.localeCompare(b.language)))
  const disabled = new Set<string>(state.classification.value.disabledCatalogs)

  const usable = new Set<string>()
  for (const file of snapshot.wheels.files) if (file.wheel) usable.add(file.id)
  const items: EditorWheel[] = []
  for (const file of snapshot.wheels.files) {
    if (!file.wheel) {
      issues.push({ file: label(snapshot.wheels.origin, file.path), message: file.error ?? 'file non valido' })
      continue
    }
    const isStandard = file.id === DEFAULT_WHEEL_ID
    items.push({
      id: file.id,
      name: file.wheel.name,
      revision: file.revision,
      segments: file.wheel.segments.map((segment) => ({ id: segment.id, type: segment.type, value: segment.value ?? null })),
      isStandard,
      deletable: !isStandard && usable.size > 1,
      problems: wheelProblems(file.wheel)
    })
  }
  items.sort((a, b) => (a.isStandard ? -1 : b.isStandard ? 1 : a.id.localeCompare(b.id)))

  // While the examples are shown, unreadable data files of that kind are still reported (they will stay untouched).
  if (snapshot.wheels.origin === 'examples') for (const file of snapshot.data.wheelFiles) if (!file.wheel) issues.push({ file: `data/${file.path}`, message: file.error ?? 'file non valido' })

  return {
    version: options.version,
    revision: snapshot.revision,
    phrases: {
      origin: snapshot.phrases.origin,
      managed: snapshot.phrases.managed,
      files,
      catalogs: state.official.catalogs.map((catalog) => ({ ...catalog, languages: [...catalog.languages], difficulties: [...catalog.difficulties], enabled: !disabled.has(catalog.id) })),
      hidden: state.overlay.hidden.map((record) => ({ id: record.id, catalog: record.catalog, language: record.language, difficulty: record.difficulty })),
      counts,
      importLimits: {
        phrases: options.importMaxPhrases,
        hints: options.importMaxPhrases * EDITOR_LIMITS.importHintsPerPhrase,
        fileBytes: options.importFileBytes ?? importFileBytesLimit(options.importMaxPhrases),
        partBytes: EDITOR_LIMITS.importPartBytesMax
      }
    },
    wheels: { origin: snapshot.wheels.origin, managed: snapshot.wheels.managed, items },
    issues
  }
}
