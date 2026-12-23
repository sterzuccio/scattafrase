import type { PoolAvailability, PoolFilter } from '../../shared/content/catalog'
import type { AvailabilityRequestInput } from '../../shared/game/availability'

/**
 * Client call of `POST /api/session/availability`: exact counts of a
 * selection (audience, sources, categories, age band) computed by the server
 * with the same predicate as the draw, for the current game of the Host
 * session. The game is never sent. Counts only: no solutions, no hints.
 * Throws the `$fetch` error (`statusCode`, `data.error.code`) when refused.
 */
export async function fetchAvailability(request: AvailabilityRequestInput): Promise<PoolAvailability> {
  return await $fetch<PoolAvailability>('/api/session/availability', { method: 'POST', body: request })
}

/** The Host setup fetcher of `useHostAvailability` (hostAvailability.ts). */
export async function availabilityFetcher(filter: PoolFilter): Promise<PoolAvailability> {
  return await fetchAvailability({ audience: filter.audience, sources: filter.sources.map((s) => ({ language: s.language, difficulty: s.difficulty })), tags: [...filter.tags], ageBand: filter.ageBand })
}
