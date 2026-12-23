import type { HostAudienceSummary } from '#shared/game/contract'
import { AGE_BANDS, AUDIENCE_CONTENT_LANGUAGES, TIMED_PHRASE_OPTIONS, audienceAcceptsLanguage, type AgeBand, type PlayAudience, type PoolAvailability } from '#shared/content/catalog'

/**
 * Host audience selection: pure helpers shared by the setup panel, the
 * evening plan and the tests. The server stays authoritative for every count and
 * admission; nothing here changes a configuration on its own.
 */

export const AUDIENCE_ORDER = ['classic', 'junior', 'family', 'custom'] as const satisfies readonly PlayAudience[]

export const CLASSIC_LANGUAGES = ['it', 'en', 'fr', 'es', 'de'] as const
export const BAND_ORDER = ['6-8', '9-11', '12-14'] as const satisfies readonly AgeBand[]
export { AGE_BANDS, TIMED_PHRASE_OPTIONS }

export type AudienceSelection = {
  audience: PlayAudience
  /** null = all bands (Junior/Family only). */
  ageBand: AgeBand | null
  /** Union of categories; empty = all. */
  tags: string[]
}

export const DEFAULT_AUDIENCE: AudienceSelection = { audience: 'classic', ageBand: null, tags: [] }

/** True when the audience has content in a limited set of languages (`AUDIENCE_CONTENT_LANGUAGES`, the server rule). */
export function isItalianOnly(audience: PlayAudience): boolean {
  if (audience === 'custom') return false
  return AUDIENCE_CONTENT_LANGUAGES[audience === 'family' ? 'junior' : audience] !== null
}

/** The explanation is shown when the interface language has no content in the audience (other UI languages are never converted). */
export function contentLanguageMissing(audience: PlayAudience, uiLanguage: string): boolean {
  return !audienceAcceptsLanguage(audience, uiLanguage)
}

/**
 * Fields added to a round/plan row payload. Classic without extras sends nothing,
 * so legacy payloads, saved plans and the existing server contract stay identical.
 */
export function audiencePayload(selection: Partial<AudienceSelection> | undefined): { audience?: PlayAudience; ageBand?: AgeBand; tags?: string[] } {
  if (!selection) return {}
  const audience = selection.audience ?? 'classic'
  const tags = [...new Set(selection.tags ?? [])]
  return {
    ...(audience !== 'classic' ? { audience } : {}),
    ...((audience === 'junior' || audience === 'family') && selection.ageBand ? { ageBand: selection.ageBand } : {}),
    ...(tags.length > 0 ? { tags } : {})
  }
}

/** Audience change: Junior/Family bands and categories never leak into another audience. */
export function changeAudience(current: AudienceSelection, audience: PlayAudience): AudienceSelection {
  return { audience, ageBand: audience === 'junior' || audience === 'family' ? current.ageBand : null, tags: [] }
}

export type TimedOption = { phrases: (typeof TIMED_PHRASE_OPTIONS)[number]; enabled: boolean; missing: number }

/** Server-computed Timed options with how many phrases are missing for the disabled ones. */
export function timedOptions(availability: PoolAvailability | null): TimedOption[] {
  return TIMED_PHRASE_OPTIONS.map((phrases) => ({
    phrases,
    enabled: availability ? availability.timed[phrases] : true,
    missing: availability ? Math.max(0, phrases - availability.unusedInGame) : 0
  }))
}

export type AvailabilitySuggestion = 'reduce-duration' | 'add-categories' | 'widen-difficulties' | 'add-languages' | 'review-history'

/**
 * Ordered, informational hints for a selection that cannot fill a Timed run.
 * Never applied automatically: the Host chooses. History review is
 * only suggested when the pool has phrases that were already played.
 */
export function suggestionsFor(
  availability: PoolAvailability | null,
  context: { audience: PlayAudience; tagsSelected: number; difficultiesSelected: number; difficultiesAvailable: number; languagesSelected: number; languagesAvailable: number; required: number }
): AvailabilitySuggestion[] {
  if (!availability || availability.unusedInGame >= context.required) return []
  const out: AvailabilitySuggestion[] = []
  if (availability.unusedInGame > 0) out.push('reduce-duration')
  if (context.tagsSelected > 0) out.push('add-categories')
  if (context.difficultiesSelected < context.difficultiesAvailable) out.push('widen-difficulties')
  if (context.audience === 'classic' && context.languagesSelected < context.languagesAvailable) out.push('add-languages')
  if (availability.eligible > availability.unusedInGame) out.push('review-history')
  return out
}

/** Index of the localized "birthday" starter preset (reuses the evening-plan mechanism). */
export const BIRTHDAY_PLAN_NAME_KEY = 'setup.birthdayName'

export type SourcePair = { language: string; difficulty: string }
export type AudienceSource = SourcePair & { total: number; tags: string[] }

/**
 * Sources offered for an audience, from `HostCatalog`. Classic keeps the legacy
 * per-source list (with its categories and counts). The other audiences come from
 * `HostCatalog.audiences`: their categories are those of the whole audience
 * (the exact per-selection numbers always come from the server availability).
 * Without a summary an audience is empty: never a Classic fallback.
 */
export function audienceSources(catalog: { sources: Array<SourcePair & { total: number; tags: string[] }>; audiences?: Partial<Record<PlayAudience, HostAudienceSummary>> | undefined }, audience: PlayAudience): AudienceSource[] {
  if (audience === 'classic') return catalog.sources
  const summary = catalog.audiences?.[audience]
  if (!summary?.available) return []
  const tags = summary.tags.map((item) => item.tag)
  return summary.languages.flatMap((lang) => lang.difficulties.map((d) => ({ language: lang.language, difficulty: d.difficulty, total: d.total, tags })))
}

export const pairKey = (pair: SourcePair): string => `${pair.language}/${pair.difficulty}`

/** All chosen (language, difficulty) pairs of a configuration, first pair first. */
export function selectedPairs(config: { sourceKey: string; additionalSources?: SourcePair[] | undefined }): SourcePair[] {
  const [language, difficulty] = config.sourceKey.split('/')
  const first = language && difficulty ? [{ language, difficulty }] : []
  return [...first, ...(config.additionalSources ?? [])]
}

/** Write pairs back into the legacy shape (first = sourceKey, others = additionalSources). */
export function withPairs<T extends { sourceKey: string; additionalSources?: SourcePair[] | undefined }>(config: T, pairs: SourcePair[]): void {
  const [first, ...rest] = pairs
  config.sourceKey = first ? pairKey(first) : ''
  config.additionalSources = rest.map((p) => ({ language: p.language, difficulty: p.difficulty }))
}

/** Union of the categories of the selected sources, sorted. Empty selection: no category. */
export function unionTags(sources: readonly AudienceSource[], pairs: readonly SourcePair[]): string[] {
  const chosen = new Set(pairs.map(pairKey))
  return [...new Set(sources.filter((s) => chosen.has(pairKey(s))).flatMap((s) => s.tags))].sort((a, b) => a.localeCompare(b))
}
