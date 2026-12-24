import { z } from 'zod'
import { AgeBandSchema, PlayAudienceSchema, type AgeBand, type PlayAudience, type PoolFilter } from '../content/catalog.ts'
import type { HostAudienceSummary } from './contract.ts'
import { sourcesOf, type Source } from './languages.ts'

/**
 * Phrase pool of a round, a Timed run, a plan row or an automatic
 * configuration. The pool is described by four things: the play
 * audience, the language/difficulty sources, the categories (union) and, for
 * Junior and Family, an optional age band. Every optional field defaults to
 * the Classic behaviour of the versions before audiences, so saved games,
 * plans and automatic configurations keep working unchanged.
 */

/** Largest number of categories of one selection. */
export const MAX_POOL_TAGS = 30
/** Largest number of sources (the main one plus up to 15 additional ones). */
export const MAX_POOL_SOURCES = 16

const tag = z.string().min(1).max(100)

/** Optional pool fields shared by the round, the stored Timed configuration and the plan rows. */
export const poolFieldsShape = {
  /** Default `classic`. */
  audience: PlayAudienceSchema.optional(),
  /** Junior/Family only; absent or null = every band. */
  ageBand: AgeBandSchema.nullable().optional(),
  /** Union of categories; when not empty it supersedes the legacy `tag`. */
  tags: z.array(tag).max(MAX_POOL_TAGS).optional()
} as const

export type PoolConfig = {
  language: string
  difficulty: string
  additionalSources?: Source[] | undefined
  tag?: string | null | undefined
  tags?: readonly string[] | undefined
  audience?: PlayAudience | undefined
  ageBand?: AgeBand | null | undefined
}

/** Categories of a configuration: `tags` when not empty, else the legacy `tag`, else all (empty). Deduplicated, in order. */
export function effectiveTags(config: Pick<PoolConfig, 'tag' | 'tags'>): string[] {
  if (config.tags && config.tags.length > 0) return [...new Set(config.tags)]
  return config.tag ? [config.tag] : []
}

/** The admission filter (`admits()` in `shared/content/catalog.ts`) of a configuration. */
export function poolFilterOf(config: PoolConfig): PoolFilter {
  const audience = config.audience ?? 'classic'
  return {
    audience,
    sources: sourcesOf(config),
    tags: effectiveTags(config),
    // Only Junior and Family have bands; ignoring it elsewhere keeps legacy rows unchanged.
    ageBand: audience === 'junior' || audience === 'family' ? (config.ageBand ?? null) : null
  }
}

/** True when the same language/difficulty pair appears twice: the same language may repeat only with different difficulties. */
export function hasDuplicateSource(sources: ReadonlyArray<Source>): boolean {
  const keys = sources.map((source) => `${source.language}/${source.difficulty}`)
  return keys.length !== new Set(keys).size
}

/** Stable key of a pool selection (sequence validation groups rows by it). */
export function poolKey(filter: PoolFilter): string {
  return JSON.stringify([
    filter.audience,
    filter.ageBand,
    filter.sources.map((source) => `${source.language}/${source.difficulty}`).sort(),
    [...filter.tags].sort()
  ])
}

/**
 * Pool fields to persist for a configuration: only what the Host actually set,
 * so a legacy (Classic) configuration is stored exactly as before.
 */
export function storedPoolFields(config: Pick<PoolConfig, 'tags' | 'audience' | 'ageBand'>): { audience?: PlayAudience; ageBand?: AgeBand | null; tags?: string[] } {
  return {
    ...(config.audience !== undefined ? { audience: config.audience } : {}),
    ...(config.ageBand !== undefined ? { ageBand: config.ageBand } : {}),
    ...(config.tags !== undefined ? { tags: [...config.tags] } : {})
  }
}

/** Category label key of a drawn phrase: the first selected category the phrase has, else its first tag. */
export function categoryTagOf(config: Pick<PoolConfig, 'tag' | 'tags'>, phraseTags: readonly string[]): string {
  const selected = effectiveTags(config)
  return selected.find((candidate) => phraseTags.includes(candidate)) ?? selected[0] ?? phraseTags[0] ?? ''
}

/** Summaries of a catalog with nothing in it (every audience unavailable). */
export function emptyAudienceSummaries(): Record<PlayAudience, HostAudienceSummary> {
  const none = (): HostAudienceSummary => ({ available: false, total: 0, unusedInGame: 0, languages: [], ageBands: [], tags: [] })
  return { classic: none(), junior: none(), family: none(), custom: none() }
}
