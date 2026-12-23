import { admits, PLAY_AUDIENCES, type AgeBand, type PlayAudience } from '../../../shared/content/catalog.ts'
import type { HostAudienceSummary, HostCatalog } from '../../../shared/game/contract.ts'
import type { CatalogPhrase } from '../content/phrases.ts'

/**
 * Host catalog summary: counts per play audience, language,
 * difficulty, age band and category, built with the same `admits()` predicate
 * the draw uses. Counts only, never a solution. `unusedInGame` counts distinct
 * solutions (textKey) not played yet in the game.
 *
 * The catalog part (which record falls in which group) is computed once per
 * catalog version (the phrase array is replaced on every reload); each Host
 * snapshot then only subtracts the textual keys played in the game, so its
 * cost follows the groups and the keys played, not the catalog size.
 */

/** A group of the per-audience summary: records, and their distinct solutions. */
type Group = { total: number; keys: Set<string> }
/** A group of the Classic per-record summary: records, and records per solution. */
type RecordGroup = { total: number; perKey: Map<string, number> }

type AudiencePlan = {
  all: Group
  languages: Array<{ language: string; total: number; difficulties: Array<{ difficulty: string; group: Group }> }>
  ageBands: Array<{ ageBand: AgeBand; group: Group }>
  tags: Array<{ tag: string; group: Group }>
}
/** `byTag`: first-seen order (the object shape sent so far); `tags`: sorted names. */
type SourcePlan = { language: string; difficulty: string; all: RecordGroup; byTag: Array<{ tag: string; group: RecordGroup }>; tags: string[] }
type SummaryPlan = { audiences: Record<PlayAudience, AudiencePlan>; sources: SourcePlan[] }

const group = (): Group => ({ total: 0, keys: new Set() })
const recordGroup = (): RecordGroup => ({ total: 0, perKey: new Map() })
const add = (target: Group, phrase: CatalogPhrase) => {
  target.total += 1
  target.keys.add(phrase.textKey)
}
const addRecord = (target: RecordGroup, phrase: CatalogPhrase) => {
  target.total += 1
  target.perKey.set(phrase.textKey, (target.perKey.get(phrase.textKey) ?? 0) + 1)
}
const getOrAdd = <K, V>(map: Map<K, V>, key: K, make: () => V): V => map.get(key) ?? map.set(key, make()).get(key)!

const AGE_ORDER: readonly AgeBand[] = ['6-8', '9-11', '12-14']

function planOf(phrases: readonly CatalogPhrase[]): SummaryPlan {
  const audiences = {} as Record<PlayAudience, AudiencePlan>
  for (const audience of PLAY_AUDIENCES) {
    const all = group()
    const languages = new Map<string, { total: number; difficulties: Map<string, Group> }>()
    const bands = new Map<AgeBand, Group>()
    const tags = new Map<string, Group>()
    for (const phrase of phrases) {
      if (!admits(phrase, { audience, sources: [{ language: phrase.language, difficulty: phrase.difficulty }], tags: [], ageBand: null })) continue
      add(all, phrase)
      const language = getOrAdd(languages, phrase.language, () => ({ total: 0, difficulties: new Map<string, Group>() }))
      language.total += 1
      add(getOrAdd(language.difficulties, phrase.difficulty, group), phrase)
      if (phrase.ageBand && (audience === 'junior' || audience === 'family')) add(getOrAdd(bands, phrase.ageBand, group), phrase)
      for (const tag of new Set(phrase.tags)) add(getOrAdd(tags, tag, group), phrase)
    }
    audiences[audience] = {
      all,
      languages: [...languages.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([language, value]) => ({
          language,
          total: value.total,
          difficulties: [...value.difficulties.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([difficulty, g]) => ({ difficulty, group: g }))
        })),
      ageBands: AGE_ORDER.filter((band) => bands.has(band)).map((band) => ({ ageBand: band, group: bands.get(band)! })),
      tags: [...tags.entries()].sort(([a], [b]) => a.localeCompare(b, 'it')).map(([tag, g]) => ({ tag, group: g }))
    }
  }

  // Pre-audience shape: Classic records only, counted per record.
  const sources = new Map<string, { language: string; difficulty: string; all: RecordGroup; tags: Map<string, RecordGroup> }>()
  for (const phrase of phrases) {
    if (phrase.audience !== 'classic') continue
    const source = getOrAdd(sources, `${phrase.language}/${phrase.difficulty}`, () => ({ language: phrase.language, difficulty: phrase.difficulty, all: recordGroup(), tags: new Map<string, RecordGroup>() }))
    addRecord(source.all, phrase)
    for (const tag of new Set(phrase.tags)) addRecord(getOrAdd(source.tags, tag, recordGroup), phrase)
  }
  return {
    audiences,
    sources: [...sources.values()]
      .map((source) => ({
        language: source.language,
        difficulty: source.difficulty,
        all: source.all,
        byTag: [...source.tags.entries()].map(([tag, g]) => ({ tag, group: g })),
        tags: [...source.tags.keys()].sort((a, b) => a.localeCompare(b, 'it'))
      }))
      .sort((a, b) => a.language.localeCompare(b.language) || a.difficulty.localeCompare(b.difficulty))
  }
}

// Per catalog version; the length is checked too (a list changed in place is never served stale).
const plans = new WeakMap<readonly CatalogPhrase[], { length: number; plan: SummaryPlan }>()

function planFor(phrases: readonly CatalogPhrase[]): SummaryPlan {
  const known = plans.get(phrases)
  if (known && known.length === phrases.length) return known.plan
  const plan = planOf(phrases)
  plans.set(phrases, { length: phrases.length, plan })
  return plan
}

/** Distinct solutions of the group not played yet. */
function unusedKeys(target: Group, used: ReadonlySet<string>): number {
  let played = 0
  if (used.size < target.keys.size) {
    for (const key of used) if (target.keys.has(key)) played += 1
  } else for (const key of target.keys) if (used.has(key)) played += 1
  return target.keys.size - played
}

/** Records of the group whose solution was not played yet. */
function unusedRecords(target: RecordGroup, used: ReadonlySet<string>): number {
  let played = 0
  if (used.size < target.perKey.size) {
    for (const key of used) played += target.perKey.get(key) ?? 0
  } else for (const [key, count] of target.perKey) if (used.has(key)) played += count
  return target.total - played
}

export function summarizeCatalog(phrases: readonly CatalogPhrase[], used: ReadonlySet<string>): Pick<HostCatalog, 'sources' | 'audiences'> {
  const plan = planFor(phrases)
  const audiences = {} as Record<PlayAudience, HostAudienceSummary>
  for (const audience of PLAY_AUDIENCES) {
    const item = plan.audiences[audience]
    audiences[audience] = {
      available: item.all.total > 0,
      total: item.all.total,
      unusedInGame: unusedKeys(item.all, used),
      languages: item.languages.map((language) => ({
        language: language.language,
        total: language.total,
        difficulties: language.difficulties.map(({ difficulty, group: g }) => ({ difficulty, total: g.total, unusedInGame: unusedKeys(g, used) }))
      })),
      ageBands: item.ageBands.map(({ ageBand, group: g }) => ({ ageBand, total: g.total, unusedInGame: unusedKeys(g, used) })),
      tags: item.tags.map(({ tag, group: g }) => ({ tag, total: g.total, unusedInGame: unusedKeys(g, used) }))
    }
  }
  return {
    audiences,
    sources: plan.sources.map((source) => {
      const countsByTag = Object.create(null) as HostCatalog['sources'][number]['countsByTag']
      for (const { tag, group: g } of source.byTag) countsByTag[tag] = { total: g.total, unusedInGame: unusedRecords(g, used) }
      return { language: source.language, difficulty: source.difficulty, total: source.all.total, unusedInGame: unusedRecords(source.all, used), tags: [...source.tags], countsByTag }
    })
  }
}
