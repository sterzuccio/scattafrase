import { extraSources, sourcesOf } from './languages.ts'
import { hasDuplicateSource, poolFieldsShape } from './pool.ts'
import { z } from 'zod'
import { intentEnvelope } from '../lobby/contract.ts'
import { GAME_MODES } from '../schemas/content.ts'
import { BonusIdSchema } from './bonuses.ts'
import { DUPLICATE_RULES } from './classic.ts'
import { MAX_REVEAL_PRIZE, REVEAL_MAX_SECONDS, REVEAL_MIN_SECONDS } from './reveal.ts'
import { FlashConfigSchema } from './flash.ts'
import { TimedConfigSchema } from './timed.ts'
import { MAX_PLANNED_ROUNDS, MAX_SCORE, MAX_VOWEL_COST } from './rules.ts'

/**
 * Host control-plane intents. Same
 * strict `ClientIntent` envelope as the lobby intents; the acting identity is
 * the socket's Host session, never a payload field.
 */

export const HOST_GAME_INTENTS = [
  'game:start',
  'game:auto-start',
  'game:save',
  'player:move',
  'round:start',
  'round:end',
  'game:admissions',
  'game:pause',
  'game:resume',
  'game:end',
  'game:next',
  'turn:advance',
  'hint:toggle',
  'hint:select',
  'hint:next',
  'hint:random',
  'vowel:set-cost',
  'score:adjust',
  'action:undo',
  // Classic engine
  'solution:judge',
  'joker:confirm',
  // Reveal Rounds
  'reveal:letter',
  'reveal:cycle-start',
  'reveal:cycle-end',
  // Flash modes and Timed
  'flash:show',
  'timed:start',
  'timed:skip'
] as const
export type HostGameIntent = (typeof HOST_GAME_INTENTS)[number]

const contentId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)

/** Round configuration: random phrase from the filtered catalog (anti-repetition on the server). */
export const RoundConfigSchema = z.strictObject({
  mode: z.enum(GAME_MODES),
  language: contentId,
  additionalSources: extraSources,
  difficulty: contentId,
  tag: z.string().min(1).max(100).nullable(),
  /** Pool: audience (default classic), age band (Junior/Family), categories (union, supersede `tag`). */
  ...poolFieldsShape,
  /** "Consenti ripetizioni": explicit Host choice after PHRASES_EXHAUSTED. */
  allowRepeat: z.boolean(),
  plannedRounds: z.number().int().min(1).max(MAX_PLANNED_ROUNDS).nullable(),
  /** Wheel modes: wheel of the round (default: the catalog's default wheel). */
  wheelId: contentId.optional(),
  /** Bonus types active in the round, locked until it ends (default: the wheel's default set). */
  activeBonusTypes: z.array(BonusIdSchema).max(32).optional(),
  /** Hidden Used Letters: reaction to a repeated letter (default `perdi_turno`). */
  duplicateRule: z.enum(DUPLICATE_RULES).optional(),
  /** Reveal Rounds: fixed prize of the manche (default 1.000 €). */
  revealPrize: z.number().int().min(0).max(MAX_REVEAL_PRIZE).optional(),
  /** Flash / Flash Progressive: tiles per flash, seconds, Flash prize, progressive steps. */
  flash: FlashConfigSchema.optional(),
  /** Timed: duration, phrase limit, reveal interval, points, bonus, penalties, skip. */
  timed: TimedConfigSchema.optional()
}).refine(row => !hasDuplicateSource(sourcesOf(row)), 'Duplicate source')
export type RoundConfig = z.infer<typeof RoundConfigSchema>

// Legacy games persist a single repeating configuration. A sequence owns its length.
export const AutoConfigSchema = z.union([
  RoundConfigSchema,
  z.strictObject({ sequence: z.array(RoundConfigSchema).min(1).max(MAX_PLANNED_ROUNDS) })
])
export type AutoConfig = z.infer<typeof AutoConfigSchema>

const empty = z.strictObject({})

export const HostGameIntentSchemas = {
  'game:start': intentEnvelope(RoundConfigSchema),
  'game:auto-start': intentEnvelope(AutoConfigSchema),
  'game:save': intentEnvelope(empty),
  'player:move': intentEnvelope(z.strictObject({ playerId: z.string().min(1).max(128), direction: z.enum(['up', 'down']) })),
  'round:start': intentEnvelope(RoundConfigSchema),
  'game:admissions': intentEnvelope(z.strictObject({ open: z.boolean() })),
  'game:pause': intentEnvelope(empty),
  'game:resume': intentEnvelope(empty),
  'game:end': intentEnvelope(empty),
  'game:next': intentEnvelope(z.object({ rematch: z.boolean() }).strict()),
  'round:end': intentEnvelope(empty),
  'turn:advance': intentEnvelope(empty),
  'hint:toggle': intentEnvelope(z.strictObject({ enabled: z.boolean() })),
  'hint:select': intentEnvelope(z.strictObject({ hintId: z.string().min(1).max(100).nullable(), confirmReuse: z.boolean().optional() })),
  'hint:next': intentEnvelope(empty),
  'hint:random': intentEnvelope(z.strictObject({ allowReuse: z.boolean() })),
  'vowel:set-cost': intentEnvelope(z.strictObject({ cost: z.number().int().min(0).max(MAX_VOWEL_COST) })),
  'score:adjust': intentEnvelope(
    z.strictObject({
      playerId: z.string().min(1).max(64),
      score: z.number().int().min(-MAX_SCORE).max(MAX_SCORE),
      roundScore: z.number().int().min(-MAX_SCORE).max(MAX_SCORE)
    })
  ),
  'action:undo': intentEnvelope(empty),
  /** The Host judges the spoken answer. */
  'solution:judge': intentEnvelope(z.strictObject({ verdict: z.enum(['correct', 'wrong']) })),
  /** The Host confirms the Jolly tile number said aloud by the current player. */
  'joker:confirm': intentEnvelope(z.strictObject({ tile: z.number().int().min(1).max(500) })),
  /** Reveal Rounds, between cycles: a letter (all its tiles), one hidden tile by number, or a random letter. */
  'reveal:letter': intentEnvelope(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('letter'), letter: z.string().regex(/^[A-ZÑẞÄÖÜŒÆ]$/) }),
      z.strictObject({ kind: z.literal('tile'), tile: z.number().int().min(1).max(500) }),
      z.strictObject({ kind: z.literal('random') })
    ])
  ),
  /** Reveal Rounds: start the next cycle with the per-player seconds chosen now (presets 5/10/15/20/30 or custom). */
  'reveal:cycle-start': intentEnvelope(z.strictObject({ seconds: z.number().int().min(REVEAL_MIN_SECONDS).max(REVEAL_MAX_SECONDS) })),
  /** Reveal Rounds: end the running cycle early ("TERMINA GIRO"). */
  'reveal:cycle-end': intentEnvelope(empty),
  /** Flash: MOSTRA FLASH / RIPETI FLASH (same tiles); Flash Progressive: FLASH SUCCESSIVO (next step). */
  'flash:show': intentEnvelope(empty),
  /** Timed: AVVIA TEMPO (the clock never starts by itself). */
  'timed:start': intentEnvelope(empty),
  /** Timed: PASSA FRASE on behalf of the runner. */
  'timed:skip': intentEnvelope(empty)
} as const

export type HostGameIntentPayload<K extends HostGameIntent> = z.infer<(typeof HostGameIntentSchemas)[K]>['payload']
