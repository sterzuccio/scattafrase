import { audienceAcceptsLanguage, type Audience, type CatalogId, type PersonalClassification } from '../../../shared/content/catalog.ts'
import { JUNIOR_LANGUAGE_MESSAGE } from './junior-language.ts'
import { textKey } from '../../../shared/content/catalog.ts'
import { cleanText, phraseFileKey, type FieldIssue, type ImportAnalysis, type ImportApplied, type ImportPolicy, type StoredPhrase, type StoredWheel } from '../../../shared/content/editor.ts'
import { isOfficialCategory } from '../../../shared/content/categories.ts'
import { canonicalAnswer, catalogText } from '../../../shared/game/phrase.ts'
import { isEditorError } from './editor-errors.ts'
import type { ParsedImport } from './bundle.ts'
import { retiredHintKey } from './meta.ts'
import { isUntouchedCopy, type ResolvedPhrase } from './overlay.ts'
import { phraseFileOf, wheelPathFor, type Snapshot, type Working, type WorkingPhraseFile } from './working.ts'

/**
 * Import analysis and application, shared by the single-request import and
 * the chunked import. Analysis never writes: it classifies every
 * imported record against the effective content (official + local) as new,
 * changed or unchanged. Application works on the working copy in linear time
 * (id index, no per-record scans) and never rewrites an identical record:
 * importing an official catalog that is already shipped changes nothing.
 */

export type PlanStatus = 'new' | 'changed' | 'unchanged' | 'retired'

export type PhrasePlan = {
  phrase: StoredPhrase
  language: string
  difficulty: string
  status: PlanStatus
  existing: ResolvedPhrase | null
  /** Official id (current) of the record, if any. */
  officialFingerprint: string | null
  /** Id retired by an edition (lineage): imported as a personal record. */
  retiredOfficial: boolean
  /** Existing personal record whose classification the file changes (applied only with `replace`). */
  reclassifies: boolean
}

export type WheelPlan = { wheel: StoredWheel; status: 'new' | 'changed' | 'unchanged' }

export type ImportPlan = {
  analysis: Omit<ImportAnalysis, 'revision' | 'kind' | 'bundleVersion'>
  phrases: PhrasePlan[]
  wheels: WheelPlan[]
  classification: Record<string, PersonalClassification> | null
  /** Official ids the file hides (applied only with `replace`, and only for ids that are official here and not hidden yet). */
  hide: string[]
}

function canonicalRecord(phrase: StoredPhrase): string {
  return JSON.stringify([
    phrase.id,
    cleanText(phrase.text),
    phrase.tags.map((tag) => cleanText(tag)),
    phrase.hints.map((hint) => [hint.id, cleanText(hint.text), hint.enabled]),
    phrase.enabled,
    phrase.notes === null || phrase.notes === undefined ? null : phrase.notes.normalize('NFC').trim() || null
  ])
}

/** Same record at the same place (text, tags, hints, flags, notes). */
export function sameRecord(a: StoredPhrase, b: StoredPhrase): boolean {
  return canonicalRecord(a) === canonicalRecord(b)
}

function sameClassification(current: Pick<ResolvedPhrase, 'audience' | 'ageBand' | 'familyEligible'>, next: PersonalClassification): boolean {
  return current.audience === next.audience && current.ageBand === next.ageBand && current.familyEligible === next.familyEligible
}

function sameWheel(a: StoredWheel, b: StoredWheel): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Classifies a parsed import against a snapshot. `retired`: what to do with
 * ids deleted in the editor (`error`: the whole import is refused, the
 * historical single-request behaviour; `skip`: reported and skipped).
 */
export function planImport(snapshot: Snapshot, working: Working, parsed: ParsedImport, options: { retired: 'error' | 'skip' }): ImportPlan {
  const state = snapshot.phrases.state
  const overlay = state.overlay
  const official = state.official
  const errors: FieldIssue[] = []
  const warnings: FieldIssue[] = []
  const retiredIds = new Set(working.meta.retired.phrases)
  const retiredHints = new Set(working.meta.retired.hints)
  const retiredWheels = new Set(working.meta.retired.wheels)
  const counts = { new: 0, changed: 0, unchanged: 0, duplicates: 0, conflicts: 0, retired: 0, retiredOfficial: 0 }
  const byCatalog = new Map<string, { catalog: CatalogId; audience: Audience; new: number; changed: number; unchanged: number }>()
  const unknown = new Set<string>()
  const texts = new Map<string, string>()
  for (const phrase of overlay.phrases) if (!phrase.duplicate) texts.set(phrase.textKey, phrase.id)
  const plans: PhrasePlan[] = []
  const reclassified = new Map<Audience, number>()
  let hints = 0

  parsed.phraseGroups.forEach((group, groupIndex) => {
    try {
      phraseFileOf(working, group.language, group.difficulty)
    } catch (error) {
      if (!isEditorError(error)) throw error
      errors.push({ path: `phrases[${groupIndex}]`, message: `Il file ${group.language}/${group.difficulty} della directory dati non è leggibile.` })
    }
    group.phrases.forEach((phrase, index) => {
      hints += phrase.hints.length
      const at = `phrases[${groupIndex}][${index}]`
      const existing = overlay.byId.get(phrase.id) ?? null
      const officialRecord = official.byId.get(phrase.id) ?? null
      const retiredOfficial = !officialRecord && Object.hasOwn(official.lineage.retired, phrase.id)
      let status: PlanStatus
      let reclassifies = false
      if (!existing && (retiredIds.has(phrase.id) || official.quarantined.has(phrase.id))) {
        status = 'retired'
        if (options.retired === 'error') errors.push({ path: `${at}.id`, message: `Identificativo "${phrase.id}" ritirato: non si può riportare in vita.` })
      } else if (!existing) status = 'new'
      else if (sameRecord(existing.stored, phrase) && existing.language === group.language && existing.difficulty === group.difficulty) status = 'unchanged'
      // A copy of an official version (current or shipped earlier) while the official record is in force: writing it changes nothing.
      else if (existing.origin === 'official' && officialRecord && isUntouchedCopy(phrase, group.language, group.difficulty, officialRecord, official.lineage)) status = 'unchanged'
      else status = 'changed'
      if (status !== 'retired' && !officialRecord) {
        for (const hint of phrase.hints) {
          if (retiredHints.has(retiredHintKey(phrase.id, hint.id))) {
            if (options.retired === 'error') errors.push({ path: `${at}.hints`, message: `Suggerimento "${hint.id}" di "${phrase.id}" ritirato: non si può riportare in vita.` })
            else warnings.push({ path: `${at}.hints`, message: `Suggerimento "${hint.id}" di "${phrase.id}" già eliminato in passato: importato di nuovo.` })
          }
        }
      }
      if (status === 'retired') counts.retired += 1
      else counts[status] += 1
      if (status === 'changed' && existing && (existing.origin !== 'official' || existing.language !== group.language || existing.difficulty !== group.difficulty)) counts.conflicts += 1
      if (retiredOfficial) counts.retiredOfficial += 1
      if (status !== 'retired') {
        const key = textKey(group.language, canonicalAnswer(catalogText(phrase.text, group.language), group.language))
        const twin = texts.get(key)
        if (twin !== undefined && twin !== phrase.id) counts.duplicates += 1
        else texts.set(key, phrase.id)
        const explicit = !officialRecord ? parsed.classification?.[phrase.id] : undefined
        // A personal record already present whose audience, age band or Family flag the file changes: counted per target audience.
        if (explicit && existing && !officialRecord && !sameClassification(existing, explicit)) {
          reclassifies = true
          reclassified.set(explicit.audience, (reclassified.get(explicit.audience) ?? 0) + 1)
        }
        const catalog: CatalogId = officialRecord?.catalog ?? 'personal'
        const audience: Audience = officialRecord?.audience ?? explicit?.audience ?? existing?.audience ?? 'classic'
        // Junior/Family content language (shared/content/catalog.ts): never converted, never dropped, refused with an explanation.
        if (!officialRecord && !audienceAcceptsLanguage(audience, group.language)) errors.push({ path: `${at}.classification`, message: `"${phrase.id}": ${JUNIOR_LANGUAGE_MESSAGE}` })
        const bucket = `${catalog}:${audience}`
        const entry = byCatalog.get(bucket) ?? { catalog, audience, new: 0, changed: 0, unchanged: 0 }
        entry[status] += 1
        byCatalog.set(bucket, entry)
        // Registry of the installed catalogs, otherwise the one bundled with the application (catalogs/CATEGORIES.json).
        for (const tag of phrase.tags) {
          const known = official.categories ? official.categories.classic.has(tag) || official.categories.junior.has(tag) : isOfficialCategory(tag, 'classic') || isOfficialCategory(tag, 'junior')
          if (!known && unknown.size < 50) unknown.add(tag)
        }
      }
      plans.push({ phrase, language: group.language, difficulty: group.difficulty, status, existing, officialFingerprint: officialRecord?.fingerprint ?? null, retiredOfficial, reclassifies })
    })
  })
  if (parsed.classification) {
    for (const id of Object.keys(parsed.classification)) {
      const shipped = official.byId.get(id)
      const entry = parsed.classification[id]
      // The file carries the classification of shipped records too: silent when it agrees with the catalog.
      if (shipped && entry && !sameClassification(shipped, entry)) warnings.push({ path: `classification.phrases.${id}`, message: `"${id}" è un contenuto ufficiale: la sua classificazione resta quella del catalogo.` })
    }
  }
  const hide: string[] = []
  let hideUnknown = 0
  const inFile = new Set(plans.map((item) => item.phrase.id))
  for (const id of parsed.hidden ?? []) {
    if (!official.byId.has(id)) hideUnknown += 1
    else if (inFile.has(id)) errors.push({ path: 'hidden.phrases', message: `"${id}" è sia nel pacchetto sia tra le esclusioni.` })
    else if (!retiredIds.has(id)) hide.push(id)
  }
  if (hide.length > 0) warnings.push({ path: 'hidden.phrases', message: `${hide.length} contenuti ufficiali nascosti nel file di origine verranno nascosti anche qui (con "sostituisci").` })
  if (hideUnknown > 0) warnings.push({ path: 'hidden.phrases', message: `${hideUnknown} esclusioni riguardano contenuti ufficiali non presenti in questa installazione: ignorate.` })

  const wheelPlans: WheelPlan[] = []
  const wheelCounts = { new: 0, changed: 0, unchanged: 0 }
  parsed.wheels.forEach((wheel, index) => {
    if (retiredWheels.has(wheel.id)) {
      errors.push({ path: `wheels[${index}].id`, message: `Ruota "${wheel.id}" ritirata: non si può riportare in vita.` })
      return
    }
    const entry = working.wheels.get(wheel.id)
    if (!entry) {
      try {
        wheelPathFor(working, wheel.id)
      } catch (error) {
        if (!isEditorError(error)) throw error
        errors.push({ path: `wheels[${index}].id`, message: `Il file della ruota "${wheel.id}" nella directory dati non è leggibile.` })
      }
    }
    const status = !entry ? 'new' : sameWheel(entry.wheel, wheel) ? 'unchanged' : 'changed'
    wheelCounts[status] += 1
    wheelPlans.push({ wheel, status })
  })
  if (unknown.size > 0) warnings.push({ path: 'tags', message: `Categorie fuori dal registro ufficiale (ammesse per i contenuti personali): ${[...unknown].slice(0, 10).join(', ')}${unknown.size > 10 ? '…' : ''}` })
  if (counts.retired > 0 && options.retired === 'skip') warnings.push({ path: 'phrases', message: `${counts.retired} frasi eliminate in passato non verranno reimportate.` })
  if (counts.retiredOfficial > 0) warnings.push({ path: 'phrases', message: `${counts.retiredOfficial} frasi hanno identificativi ufficiali ritirati da un'edizione successiva.` })

  return {
    analysis: {
      valid: false,
      errors: errors.slice(0, 200),
      warnings: warnings.slice(0, 50),
      totals: { phrases: plans.length, hints, wheels: parsed.wheels.length },
      phrases: counts,
      wheels: wheelCounts,
      byCatalog: [...byCatalog.values()].sort((a, b) => a.catalog.localeCompare(b.catalog) || a.audience.localeCompare(b.audience)),
      reclassified: {
        total: [...reclassified.values()].reduce((sum, count) => sum + count, 0),
        byAudience: [...reclassified.entries()].map(([audience, count]) => ({ audience, count })).sort((a, b) => a.audience.localeCompare(b.audience))
      },
      unknownCategories: [...unknown].sort()
    },
    phrases: plans,
    wheels: wheelPlans,
    classification: parsed.classification,
    hide
  }
}

/** Applies a plan to the working copy with one policy for every changed record. Linear in the size of the data. */
export function applyImportPlan(working: Working, plan: ImportPlan, policy: ImportPolicy): ImportApplied {
  const applied: ImportApplied = { phrasesAdded: 0, phrasesReplaced: 0, phrasesKept: 0, phrasesUnchanged: 0, phrasesSkippedRetired: 0, classified: 0, reclassified: 0, wheelsAdded: 0, wheelsReplaced: 0, wheelsKept: 0 }
  const index = new Map<string, { file: WorkingPhraseFile; index: number }>()
  for (const file of working.phrases.values()) file.phrases.forEach((phrase, position) => index.set(phrase.id, { file, index: position }))
  const removals = new Map<WorkingPhraseFile, Set<number>>()
  const classify = (item: PhrasePlan): void => {
    const id = item.phrase.id
    const entry = plan.classification?.[id]
    if (!entry) return
    const current = working.classification.phrases[id]
    if (current && current.audience === entry.audience && current.ageBand === entry.ageBand && current.familyEligible === entry.familyEligible) return
    working.classification.phrases[id] = entry
    working.classificationTouched = true
    applied.classified += 1
    // The same count as the preview: existing records whose effective classification changes.
    if (item.reclassifies) applied.reclassified += 1
  }

  for (const item of plan.phrases) {
    const { phrase } = item
    if (item.status === 'retired') {
      applied.phrasesSkippedRetired += 1
      continue
    }
    if (item.status === 'unchanged') {
      applied.phrasesUnchanged += 1
      // "Keep" keeps the current audience of an existing record too: only "replace" may reclassify it.
      if (!item.officialFingerprint && policy === 'replace') classify(item)
      continue
    }
    if (item.status === 'changed' && policy === 'keep') {
      applied.phrasesKept += 1
      continue
    }
    const target = phraseFileOf(working, item.language, item.difficulty)
    const location = index.get(phrase.id)
    if (location && !removals.get(location.file)?.has(location.index)) {
      const original = location.file.phrases[location.index] as StoredPhrase
      if (!item.officialFingerprint) {
        const kept = new Set(phrase.hints.map((hint) => hint.id))
        for (const hint of original.hints) {
          if (!kept.has(hint.id)) {
            working.meta.retired.hints.push(retiredHintKey(phrase.id, hint.id))
            working.metaTouched = true
          }
        }
      }
      if (location.file === target) target.phrases[location.index] = phrase
      else {
        const set = removals.get(location.file) ?? new Set<number>()
        set.add(location.index)
        removals.set(location.file, set)
        location.file.touched = true
        index.set(phrase.id, { file: target, index: target.phrases.length })
        target.phrases.push(phrase)
      }
    } else {
      index.set(phrase.id, { file: target, index: target.phrases.length })
      target.phrases.push(phrase)
    }
    target.touched = true
    if (item.officialFingerprint) {
      working.overrides.base[phrase.id] = item.officialFingerprint
      working.overridesTouched = true
    } else classify(item)
    if (item.status === 'new') applied.phrasesAdded += 1
    else applied.phrasesReplaced += 1
  }
  if (policy === 'replace') {
    for (const id of plan.hide) {
      const location = index.get(id)
      if (location && !removals.get(location.file)?.has(location.index)) {
        const set = removals.get(location.file) ?? new Set<number>()
        set.add(location.index)
        removals.set(location.file, set)
        location.file.touched = true
      }
      if (Object.hasOwn(working.overrides.base, id)) {
        delete working.overrides.base[id]
        working.overridesTouched = true
      }
      if (!working.meta.retired.phrases.includes(id)) working.meta.retired.phrases.push(id)
      working.metaTouched = true
    }
  }
  for (const [file, positions] of removals) file.phrases = file.phrases.filter((_, position) => !positions.has(position))

  for (const item of plan.wheels) {
    const entry = working.wheels.get(item.wheel.id)
    if (item.status === 'unchanged') {
      applied.wheelsKept += 1
      continue
    }
    if (entry) {
      if (policy === 'keep') {
        applied.wheelsKept += 1
        continue
      }
      entry.wheel = item.wheel
      entry.touched = true
      entry.copyBytes = null
      applied.wheelsReplaced += 1
    } else {
      working.wheels.set(item.wheel.id, { id: item.wheel.id, path: wheelPathFor(working, item.wheel.id), wheel: item.wheel, copyBytes: null, revision: null, existsInData: false, touched: true })
      applied.wheelsAdded += 1
    }
  }
  return applied
}

/** Location key helper for messages. */
export const planKey = (item: Pick<PhrasePlan, 'language' | 'difficulty'>): string => phraseFileKey(item.language, item.difficulty)
