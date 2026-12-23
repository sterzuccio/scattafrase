import { z } from 'zod'

/**
 * Shared content contract: official catalogs, local
 * customizations and personal content, audiences and the single admission
 * predicate used by the draw, the availability counts, the plans and the
 * automatic Host. Pure module: the server is authoritative, the UI only uses
 * it for early feedback.
 *
 * Layers (server/lib/content):
 * - official: read-only catalogs shipped with the app (Classic IT in
 *   `examples/phrases/it`, Classic EN/ES/FR/DE and Junior IT in `catalogs/`).
 *   Never written at runtime, never copied into the data directory.
 * - local: the data directory (`phrases/<language>/<difficulty>.json`). A record
 *   whose id is an official id is a customization of that official record
 *   (origin `modified`); any other record is personal content (origin
 *   `personal`). Removing an official id is recorded in the editor metadata
 *   (`retired`) and hides the official record; it never deletes it.
 * - classification: `.editor/classification.json` in the data directory holds
 *   the explicit audience of personal records and the enabled state of each
 *   official catalog. Personal content without a classification is Classic
 *   (the only audience before audiences existed): it is never Junior or Family.
 */

export const AUDIENCES = ['classic', 'junior'] as const
export type Audience = (typeof AUDIENCES)[number]

/** What the Host picks before a game. Family is a filter on Junior, never a copy. */
export const PLAY_AUDIENCES = ['classic', 'junior', 'family', 'custom'] as const
export type PlayAudience = (typeof PLAY_AUDIENCES)[number]

/** Indicative reading bands of Junior content (never a player's age). */
export const AGE_BANDS = ['6-8', '9-11', '12-14'] as const
export type AgeBand = (typeof AGE_BANDS)[number]

export const OFFICIAL_CATALOG_IDS = ['classic-it', 'classic-en', 'classic-es', 'classic-fr', 'classic-de', 'junior-it'] as const
export type OfficialCatalogId = (typeof OFFICIAL_CATALOG_IDS)[number]
export type CatalogId = OfficialCatalogId | 'personal'

/**
 * - official: the shipped record, unchanged locally (or a local copy identical to
 *   a shipped version: an untouched copy never blocks an official update);
 * - modified: a local customization of an official record (kept across updates);
 * - personal: content created or imported by the user.
 */
export const PHRASE_ORIGINS = ['official', 'modified', 'personal'] as const
export type PhraseOrigin = (typeof PHRASE_ORIGINS)[number]

export const AudienceSchema = z.enum(AUDIENCES)
export const PlayAudienceSchema = z.enum(PLAY_AUDIENCES)
export const AgeBandSchema = z.enum(AGE_BANDS)

/** Explicit classification of one personal record. */
export const PersonalClassificationSchema = z.strictObject({
  audience: AudienceSchema,
  ageBand: AgeBandSchema.nullable(),
  familyEligible: z.boolean()
}).refine((c) => c.audience === 'junior' || (c.ageBand === null && !c.familyEligible), 'only Junior content has an age band or Family eligibility')
export type PersonalClassification = z.infer<typeof PersonalClassificationSchema>

export const CLASSIFICATION_FILE = '.editor/classification.json'
export const ClassificationFileSchema = z.strictObject({
  format: z.literal('scattafrase-classification'),
  version: z.literal(1),
  /** Personal phrase id -> classification. Ids of official records are ignored. */
  phrases: z.record(z.string().min(1).max(200), PersonalClassificationSchema),
  /** Official catalogs disabled locally (absent = enabled). */
  disabledCatalogs: z.array(z.enum(OFFICIAL_CATALOG_IDS)).max(OFFICIAL_CATALOG_IDS.length)
})
export type ClassificationFile = z.infer<typeof ClassificationFileSchema>

export function emptyClassification(): ClassificationFile {
  return { format: 'scattafrase-classification', version: 1, phrases: {}, disabledCatalogs: [] }
}

/** Classification facts of a playable record, as the draw sees them. */
export type PhraseFacts = {
  language: string
  difficulty: string
  tags: readonly string[]
  audience: Audience
  ageBand: AgeBand | null
  familyEligible: boolean
  catalog: CatalogId
  origin: PhraseOrigin
}

/**
 * Selection of a round or of a plan row. `sources` keeps the historical shape
 * (one or more language/difficulty pairs; the same language may now appear with
 * several difficulties). `tags`: union of categories, empty = all categories.
 */
export type PoolFilter = {
  audience: PlayAudience
  sources: ReadonlyArray<{ language: string; difficulty: string }>
  tags: readonly string[]
  ageBand: AgeBand | null
}

/**
 * Content languages of each audience in this edition. `null` = every
 * language. Junior (and Family, a filter on Junior) is Italian only, whatever
 * the interface language; a future Junior language is one more entry here,
 * picked up by the draw, the counts, the editor and the import alike.
 */
export const AUDIENCE_CONTENT_LANGUAGES: Readonly<Record<Audience, readonly string[] | null>> = {
  classic: null,
  junior: ['it']
}

/** Base language of a content language code (`it-CH` -> `it`). */
export function baseContentLanguage(language: string): string {
  return (language.toLowerCase().split(/[-_]/)[0] ?? '')
}

/** True when content in `language` may belong to `audience` (Family follows Junior, Custom accepts every language). */
export function audienceAcceptsLanguage(audience: Audience | PlayAudience, language: string): boolean {
  if (audience === 'custom') return true
  const allowed = AUDIENCE_CONTENT_LANGUAGES[audience === 'family' ? 'junior' : audience]
  return allowed === null || allowed.includes(baseContentLanguage(language))
}

/** True when an explicit classification fits the record's language (a Junior classification needs a Junior language). */
export function classificationFitsLanguage(classification: Pick<PersonalClassification, 'audience'>, language: string): boolean {
  return audienceAcceptsLanguage(classification.audience, language)
}

/**
 * The single admission rule. Junior and Family never fall back to Classic,
 * Family never admits unclassified content, Custom is personal content only.
 * Junior and Family admit only content in a Junior language
 * (`AUDIENCE_CONTENT_LANGUAGES`), even when a record says otherwise: a stored
 * classification that does not fit is kept but never played.
 */
export function admits(phrase: PhraseFacts, filter: PoolFilter): boolean {
  switch (filter.audience) {
    case 'classic':
      if (phrase.audience !== 'classic') return false
      break
    case 'junior':
      if (phrase.audience !== 'junior' || !audienceAcceptsLanguage('junior', phrase.language)) return false
      break
    case 'family':
      if (phrase.audience !== 'junior' || !phrase.familyEligible || !audienceAcceptsLanguage('family', phrase.language)) return false
      break
    case 'custom':
      if (phrase.catalog !== 'personal') return false
      break
  }
  if (filter.ageBand !== null && (filter.audience === 'junior' || filter.audience === 'family') && phrase.ageBand !== filter.ageBand) return false
  if (!filter.sources.some((source) => source.language === phrase.language && source.difficulty === phrase.difficulty)) return false
  if (filter.tags.length > 0 && !phrase.tags.some((tag) => filter.tags.includes(tag))) return false
  return true
}

/** Timed run lengths offered to the Host. */
export const TIMED_PHRASE_OPTIONS = [5, 10, 15, 20] as const

/** Exact server count for one selection (`POST /api/session/availability`). */
export type PoolAvailability = {
  /** Enabled records admitted by the filter. */
  eligible: number
  /** Of those, not yet played in this game (same text in the same language counts as played). */
  unusedInGame: number
  /** Per Timed length: enough unused phrases for one run without repetitions. */
  timed: Record<(typeof TIMED_PHRASE_OPTIONS)[number], boolean>
  /** Count per source and per tag inside the selection, for the explanations and suggestions. */
  bySource: Array<{ language: string; difficulty: string; eligible: number; unusedInGame: number }>
  byTag: Array<{ tag: string; eligible: number; unusedInGame: number }>
}

/** Key used to treat textually equivalent solutions as the same one (anti-repetition across audiences). */
export function textKey(language: string, canonical: string): string {
  return `${language.split(/[-_]/)[0]}:${canonical}`
}
