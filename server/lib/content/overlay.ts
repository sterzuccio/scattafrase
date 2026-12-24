import type { AgeBand, Audience, CatalogId, ClassificationFile, PersonalClassification, PhraseOrigin } from '../../../shared/content/catalog.ts'
import { textKey } from '../../../shared/content/catalog.ts'
import { phraseFileKey, type StoredPhrase } from '../../../shared/content/editor.ts'
import { canonicalAnswer, catalogText } from '../../../shared/game/phrase.ts'
import type { ContentIssue } from '../data/content-validation.ts'
import type { OverridesFile } from './classification.ts'
import { contentFingerprint } from './lineage.ts'
import { recordProblem, type OfficialLayer, type OfficialRecord } from './official.ts'
import type { PhraseFile } from './store.ts'

/**
 * Official + local overlay. Pure: reads nothing, writes nothing.
 *
 * For every official id with a local record (three-version rule: A earlier
 * official, B local, C current official):
 * - B identical to C or to a shipped earlier version A (lineage), every flag
 *   enabled, no own notes, same place: an untouched copy -> C (origin
 *   `official`; the official update reaches the user);
 * - otherwise B wins (origin `modified`), classified like the official record,
 *   with `updateAvailable` when C differs from the version B started from.
 * An official id listed in `retired` (deleted in the editor) without a local
 * record is hidden. A local record whose id an edition retired (lineage) is
 * `retired-official` while it equals a shipped version (not playable, shown
 * in the editor), personal once modified or explicitly kept. Every other local
 * record is personal: Classic unless the classification says otherwise.
 */

export type ResolvedState = 'official' | 'modified' | 'personal' | 'retired-official' | 'quarantined'

export type ResolvedPhrase = {
  id: string
  language: string
  difficulty: string
  /** Effective record (the official one for an untouched copy). */
  stored: StoredPhrase
  state: ResolvedState
  origin: PhraseOrigin
  catalog: CatalogId
  audience: Audience
  ageBand: AgeBand | null
  familyEligible: boolean
  /** Explicit classification of a personal record (null: legacy, Classic). */
  classification: PersonalClassification | null
  official: OfficialRecord | null
  /** Data file key (`language/difficulty`) and index of the local record. */
  local: { key: string; index: number } | null
  catalogEnabled: boolean
  /** Customized record whose official version changed since the customization. */
  updateAvailable: boolean
  /** Second copy of an id already used by another data file: ignored. */
  duplicate: boolean
  /** Why the game skips the record (null when it is playable or just disabled). */
  problem: string | null
  playable: boolean
  /** Normalized solution and anti-repetition key. */
  text: string
  textKey: string
}

export type OverlayInput = {
  official: OfficialLayer
  dataFiles: readonly PhraseFile[]
  /** `meta.retired.phrases`. */
  retired: ReadonlySet<string>
  classification: ClassificationFile
  overrides: OverridesFile
}

export type Overlay = {
  phrases: ResolvedPhrase[]
  byId: ReadonlyMap<string, ResolvedPhrase>
  /** Official records hidden by the user (deleted in the editor): restorable. */
  hidden: OfficialRecord[]
  issues: ContentIssue[]
  /** At least one valid local phrase record exists. */
  hasLocal: boolean
}

const PERSONAL_CLASSIC = { audience: 'classic' as const, ageBand: null, familyEligible: false }

/** An untouched copy: every flag enabled and no notes of its own. */
function cleanFlags(local: StoredPhrase, official: StoredPhrase | null): boolean {
  if (!local.enabled || local.hints.some((hint) => !hint.enabled)) return false
  const notes = local.notes ?? null
  return notes === null || notes === (official?.notes ?? null)
}

/**
 * True when a local record is an untouched copy of the official record: same
 * place, every flag enabled, no own notes, and the content of the current or
 * of an earlier shipped version.
 */
export function isUntouchedCopy(local: StoredPhrase, language: string, difficulty: string, record: OfficialRecord, lineage: OfficialLayer['lineage']): boolean {
  if (language !== record.language || difficulty !== record.difficulty || !cleanFlags(local, record.stored)) return false
  const fingerprint = contentFingerprint(local)
  return fingerprint === record.fingerprint || (lineage.fingerprints[record.id]?.includes(fingerprint) ?? false)
}

function effective(stored: StoredPhrase, language: string): { text: string; textKey: string } {
  const text = catalogText(stored.text, language)
  return { text, textKey: textKey(language, canonicalAnswer(text, language)) }
}

export function resolveOverlay(input: OverlayInput): Overlay {
  const { official, classification, overrides } = input
  const issues: ContentIssue[] = []
  const disabled = new Set<string>(classification.disabledCatalogs)
  const locals = new Map<string, { file: PhraseFile; index: number; stored: StoredPhrase }>()
  const extra: ResolvedPhrase[] = []
  let hasLocal = false

  const personal = (id: string, file: PhraseFile, index: number, stored: StoredPhrase, state: 'personal' | 'retired-official' | 'quarantined', duplicate: boolean): ResolvedPhrase => {
    const explicit = state === 'personal' && Object.hasOwn(classification.phrases, id) ? (classification.phrases[id] as PersonalClassification) : null
    const facts = explicit ?? PERSONAL_CLASSIC
    const runtime = recordProblem(stored, file.language)
    if (runtime && !duplicate && state !== 'quarantined') issues.push({ file: `data/${file.path}`, path: runtime.startsWith('phrase has no letters') ? `[${index}].text` : `[${index}]`, message: runtime })
    const problem = duplicate ? `phrase id "${id}" is also used in another data file` : state === 'quarantined' ? 'id of a rejected official catalog' : runtime
    return {
      id,
      language: file.language,
      difficulty: file.difficulty,
      stored,
      state,
      origin: 'personal',
      catalog: 'personal',
      audience: facts.audience,
      ageBand: facts.ageBand,
      familyEligible: facts.familyEligible,
      classification: explicit,
      official: null,
      local: { key: file.key, index },
      catalogEnabled: true,
      updateAvailable: false,
      duplicate,
      problem,
      playable: state === 'personal' && !duplicate && runtime === null && stored.enabled,
      ...effective(stored, file.language)
    }
  }

  for (const file of input.dataFiles) {
    if (!file.phrases) {
      issues.push({ file: `data/${file.path}`, path: '', message: file.error ?? 'invalid file' })
      continue
    }
    file.phrases.forEach((stored, index) => {
      hasLocal = true
      if (locals.has(stored.id)) {
        const owner = locals.get(stored.id) as { file: PhraseFile }
        issues.push({ file: `data/${file.path}`, path: `[${index}].id`, message: `phrase id "${stored.id}" is also used in data/${owner.file.path}` })
        extra.push(personal(stored.id, file, index, stored, 'personal', true))
        return
      }
      locals.set(stored.id, { file, index, stored })
      if (official.byId.has(stored.id)) return
      if (official.quarantined.has(stored.id)) {
        issues.push({ file: `data/${file.path}`, path: `[${index}].id`, message: `phrase id "${stored.id}" belongs to a rejected official catalog: not playable` })
        extra.push(personal(stored.id, file, index, stored, 'quarantined', false))
        return
      }
      const retiredOfficial = official.lineage.retired[stored.id]
      const keptPersonal = Object.hasOwn(classification.phrases, stored.id)
      if (retiredOfficial && !keptPersonal && retiredOfficial.fingerprints.includes(contentFingerprint(stored))) {
        extra.push(personal(stored.id, file, index, stored, 'retired-official', false))
        return
      }
      extra.push(personal(stored.id, file, index, stored, 'personal', false))
    })
  }

  const phrases: ResolvedPhrase[] = []
  const hidden: OfficialRecord[] = []
  for (const record of official.records) {
    const local = locals.get(record.id)
    const catalogEnabled = !disabled.has(record.catalog)
    const facts = { catalog: record.catalog, audience: record.audience, ageBand: record.ageBand, familyEligible: record.familyEligible, classification: null, official: record, catalogEnabled, duplicate: false }
    if (!local) {
      if (input.retired.has(record.id)) {
        hidden.push(record)
        continue
      }
      phrases.push({
        id: record.id,
        language: record.language,
        difficulty: record.difficulty,
        stored: record.stored,
        state: 'official',
        origin: 'official',
        ...facts,
        local: null,
        updateAvailable: false,
        problem: null,
        playable: catalogEnabled && record.stored.enabled,
        text: record.text,
        textKey: record.textKey
      })
      continue
    }
    const fingerprint = contentFingerprint(local.stored)
    if (isUntouchedCopy(local.stored, local.file.language, local.file.difficulty, record, official.lineage)) {
      phrases.push({
        id: record.id,
        language: record.language,
        difficulty: record.difficulty,
        stored: record.stored,
        state: 'official',
        origin: 'official',
        ...facts,
        local: { key: local.file.key, index: local.index },
        updateAvailable: false,
        problem: null,
        playable: catalogEnabled && record.stored.enabled,
        text: record.text,
        textKey: record.textKey
      })
      continue
    }
    const base = overrides.base[record.id]
    // Legacy customization without a recorded base: an update is available when its text is an earlier shipped version.
    const updateAvailable = base !== undefined ? base !== record.fingerprint : fingerprint !== record.fingerprint && (official.lineage.fingerprints[record.id]?.includes(fingerprint) ?? false)
    const problem = recordProblem(local.stored, local.file.language)
    if (problem) issues.push({ file: `data/${local.file.path}`, path: problem.startsWith('phrase has no letters') ? `[${local.index}].text` : `[${local.index}]`, message: problem })
    phrases.push({
      id: record.id,
      language: local.file.language,
      difficulty: local.file.difficulty,
      stored: local.stored,
      state: 'modified',
      origin: 'modified',
      ...facts,
      local: { key: local.file.key, index: local.index },
      updateAvailable,
      problem,
      playable: catalogEnabled && problem === null && local.stored.enabled,
      ...effective(local.stored, local.file.language)
    })
  }
  phrases.push(...extra)
  const byId = new Map<string, ResolvedPhrase>()
  for (const phrase of phrases) if (!phrase.duplicate && !byId.has(phrase.id)) byId.set(phrase.id, phrase)
  return { phrases, byId, hidden, issues, hasLocal }
}

/** Location key of a resolved record (`language/difficulty`). */
export function locationOf(phrase: Pick<ResolvedPhrase, 'language' | 'difficulty'>): string {
  return phraseFileKey(phrase.language, phrase.difficulty)
}
