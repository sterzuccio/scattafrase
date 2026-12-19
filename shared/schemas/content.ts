import { z } from 'zod'
import { BONUS_REGISTRY } from '../game/bonuses.ts'

/**
 * Structural schemas for versioned content JSON (phrases, wheels, games,
 * presets). These schemas validate shape and identity only; selection,
 * anti-repetition and gameplay semantics live in the game rules.
 */

/** Supported modes. DIRECT_SOLVE and NO_BOARD are excluded. */
export const GAME_MODES = ['classic', 'hidden_used_letters', 'flash', 'flash_progressive', 'reveal_rounds', 'timed'] as const
export type GameMode = (typeof GAME_MODES)[number]

/**
 * Non-bonus wheel sector types. A bonus
 * sector uses the id of a registered bonus as its type (`shared/game/bonuses.ts`).
 * The two bankruptcies are distinct types; the former generic `bankrupt` is
 * rejected with an explicit message, never converted.
 */
export const CORE_SEGMENT_TYPES = ['money', 'jackpot', 'bankrupt_round', 'bankrupt_total', 'lose_turn'] as const
export type CoreSegmentType = (typeof CORE_SEGMENT_TYPES)[number]
/** Core type or registered bonus id. */
export type WheelSegmentType = CoreSegmentType | (string & {})

export function isCoreSegmentType(type: string): type is CoreSegmentType {
  return (CORE_SEGMENT_TYPES as readonly string[]).includes(type)
}

/** Sector types that carry a value (consonant gain base). */
export function isMonetarySegmentType(type: string): type is 'money' | 'jackpot' {
  return type === 'money' || type === 'jackpot'
}

const id = z.string().trim().min(1, 'must be a non-empty id')
const text = z.string().trim().min(1, 'must be non-empty text')

function uniqueIds<T extends { id: string }>(items: T[], ctx: z.RefinementCtx, label: string, key: string): void {
  const seen = new Set<string>()
  items.forEach((item, index) => {
    if (seen.has(item.id)) ctx.addIssue({ code: 'custom', path: [key, index, 'id'], message: `duplicate ${label} id "${item.id}"` })
    seen.add(item.id)
  })
}

export const HintSchema = z.strictObject({
  id,
  text,
  enabled: z.boolean().default(true)
})

export const PhraseSchema = z
  .strictObject({
    id,
    text,
    tags: z.array(text).min(1, 'at least one tag is required'),
    hints: z.array(HintSchema).default([]),
    enabled: z.boolean().default(true),
    notes: z.string().nullable().optional()
  })
  .superRefine((phrase, ctx) => uniqueIds(phrase.hints, ctx, 'hint', 'hints'))

/** One phrase file: `phrases/<language>/<difficulty>.json`. */
export const PhraseFileSchema = z.array(PhraseSchema).superRefine((phrases, ctx) => {
  const seen = new Set<string>()
  phrases.forEach((phrase, index) => {
    if (seen.has(phrase.id)) ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `duplicate phrase id "${phrase.id}"` })
    seen.add(phrase.id)
  })
})

export const WheelSegmentSchema = z
  .strictObject({
    id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'segment ids use letters, digits, _ or - (max 64)'),
    type: z.string().trim().min(1),
    value: z.number().int().nonnegative().max(1_000_000).optional()
  })
  .superRefine((segment, ctx) => {
    if (segment.type === 'bankrupt') {
      ctx.addIssue({ code: 'custom', path: ['type'], message: 'type "bankrupt" is no longer canonical: use "bankrupt_round" (Bancarotta) or "bankrupt_total" (Bancarotta totale)' })
      return
    }
    if (!isCoreSegmentType(segment.type) && !BONUS_REGISTRY.get(segment.type)) {
      ctx.addIssue({ code: 'custom', path: ['type'], message: `unknown sector type "${segment.type}" (expected ${CORE_SEGMENT_TYPES.join(', ')} or a registered bonus)` })
      return
    }
    if (isMonetarySegmentType(segment.type) && segment.value === undefined) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `${segment.type} segments require a value` })
    }
    if (!isMonetarySegmentType(segment.type) && segment.value !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `${segment.type} segments have no value` })
    }
  })

export const WheelSchema = z
  .strictObject({
    id,
    name: text,
    segments: z.array(WheelSegmentSchema).min(1, 'a wheel needs at least one segment').max(64, 'a wheel has at most 64 segments')
  })
  .superRefine((wheel, ctx) => {
    uniqueIds(wheel.segments, ctx, 'segment', 'segments')
    // The server always needs an admitted sector, even with every bonus inactive or consumed.
    if (wheel.segments.length > 0 && wheel.segments.every((segment) => !isCoreSegmentType(segment.type))) {
      ctx.addIssue({ code: 'custom', path: ['segments'], message: 'a wheel needs at least one non-bonus segment' })
    }
  })

/** Mode definition; `rules` stay opaque until the owning phase defines them. */
export const GameDefinitionSchema = z.strictObject({
  id: z.enum(GAME_MODES),
  name: text,
  rules: z.record(z.string(), z.unknown())
})

export const PresetSchema = z.strictObject({
  id,
  name: text,
  settings: z
    .strictObject({
      vowel_cost: z.number().int().nonnegative().optional(),
      show_hints: z.boolean().optional()
    })
    .default({}),
  rounds: z
    .array(
      z.strictObject({
        game: z.enum(GAME_MODES),
        difficulty: id,
        wheel: id.nullable()
      })
    )
    .min(1, 'a preset needs at least one round')
})

export type Phrase = z.infer<typeof PhraseSchema>
export type Wheel = z.infer<typeof WheelSchema>
export type GameDefinition = z.infer<typeof GameDefinitionSchema>
export type Preset = z.infer<typeof PresetSchema>
