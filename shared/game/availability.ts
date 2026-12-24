import { z } from 'zod'
import { AgeBandSchema, PlayAudienceSchema, type AgeBand, type PlayAudience } from '../content/catalog.ts'
import { SourceSchema, type Source } from './languages.ts'
import { hasDuplicateSource, MAX_POOL_SOURCES, MAX_POOL_TAGS } from './pool.ts'

/**
 * `POST /api/session/availability`: the Host asks how many
 * phrases a selection admits. The game is never sent: it is the one of the
 * Host session cookie. The answer (`PoolAvailability`, `shared/content/catalog.ts`)
 * carries counts only, never a solution or a hint.
 */
export const AvailabilityRequestSchema = z.strictObject({
  audience: PlayAudienceSchema.default('classic'),
  /** Language/difficulty pairs; the same language may repeat with different difficulties. */
  sources: z.array(SourceSchema).max(MAX_POOL_SOURCES).refine((sources) => !hasDuplicateSource(sources), 'Duplicate source'),
  /** Union of categories; empty = every category. */
  tags: z.array(z.string().min(1).max(100)).max(MAX_POOL_TAGS).default([]),
  /** Junior/Family only; ignored for Classic and Custom. */
  ageBand: AgeBandSchema.nullable().default(null)
})
export type AvailabilityRequest = {
  audience: PlayAudience
  sources: Source[]
  tags: string[]
  ageBand: AgeBand | null
}
/** What the client may send: omitted fields take the defaults above. */
export type AvailabilityRequestInput = Partial<AvailabilityRequest> & { sources: Source[] }
export const AVAILABILITY_REQUEST_BYTES = 16 * 1024
