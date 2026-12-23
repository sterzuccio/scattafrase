import { extraSources } from './languages.ts'
import { hasDuplicateSource, poolFieldsShape } from './pool.ts'
import { z } from 'zod'
import { GAME_MODES } from '../schemas/content.ts'
import { DUPLICATE_RULES } from './classic.ts'
import { MAX_PLANNED_ROUNDS, MAX_VOWEL_COST } from './rules.ts'

const field = z.string().max(100)
const row = z.strictObject({
  mode: z.enum(GAME_MODES), additionalSources: extraSources, sourceKey: z.string().max(129), tag: field, planned: field,
  ...poolFieldsShape,
  wheelId: field, activeBonuses: z.array(field).max(32).nullable(),
  duplicateRule: z.enum(DUPLICATE_RULES), revealPrize: field,
  timeModes: z.strictObject({
    flashTiles: field, flashSeconds: field, flashPrize: field,
    flashSteps: z.array(z.strictObject({ tiles: field, prize: field })).max(6),
    timedDuration: field, timedPhraseLimit: field, timedRevealSeconds: field,
    timedPoints: field, timedBonus: field, timedWrongPenalty: field,
    timedSkipAllowed: z.boolean(), timedSkipPenalty: field
  })
}).refine(r => {
  const [language = '', difficulty = ''] = r.sourceKey.split('/')
  return !hasDuplicateSource([{ language, difficulty }, ...r.additionalSources ?? []])
}, 'Duplicate source')
export const EveningPlanSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  rows: z.array(row).min(1).max(MAX_PLANNED_ROUNDS),
  cost: z.number().int().min(0).max(MAX_VOWEL_COST).optional(),
  hints: z.boolean().optional()
})
export type EveningPlan = z.infer<typeof EveningPlanSchema>

export const PLAN_BYTES = 256000
export const PlanChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), revision: z.number().int().nonnegative(), plan: EveningPlanSchema }),
  z.strictObject({ action: z.literal('remove'), revision: z.number().int().nonnegative(), name: EveningPlanSchema.shape.name })
])
export type PlanChange = z.infer<typeof PlanChangeSchema>
export type PlanLibrary = { revision: number; plans: EveningPlan[] }
export const PlanFileSchema = z.strictObject({ format: z.literal('scattafrase-plan'), version: z.literal(1), plan: EveningPlanSchema })
