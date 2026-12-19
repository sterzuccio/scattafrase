import { z } from 'zod'
import { randomInt, type RandomSource } from '../random.ts'
import type { GameMode } from '../schemas/content.ts'
import { letterIndexes, type MaskedPhrase } from './phrase.ts'
import type { AutonomousTicks } from './timer.ts'

/**
 * Flash and Flash Progressive: pure rules, no I/O, injected
 * randomness. Rules:
 * - buzz-in: no player turn; any active player may ask to answer at any time
 *   of the active manche; the first valid buzz committed by the server wins;
 *   nobody else may buzz while an answer awaits the Host's judgement;
 * - a flash shows N random hidden letter TILES for a configured number of
 *   seconds, then hides them again; flashed tiles are never permanently
 *   revealed nor used letters;
 * - Flash: Host-paced, every flash replays the SAME tiles, no answer timer; a
 *   buzz hides a running flash at once; ERRATA locks the player out until the
 *   next flash, which resets the lockouts; fixed Host prize;
 * - Flash Progressive: 1–6 steps with "+tiles" and non-increasing prizes;
 *   step K flashes the cumulative tiles of steps 1…K; each step starts only
 *   with the Host's FLASH SUCCESSIVO; ERRATA locks out until the next step;
 *   CORRETTA pays the current step's prize, 0 € before step 1.
 *
 * Persisted phases of a flash round:
 * - `open`: no flash on screen, buzzing allowed (also before the first flash);
 * - `flashing`: the flash window is open until the server deadline;
 * - `awaiting_judgement`: one player answers aloud, only the Host judges;
 * - `round_ended`: concluded (CORRETTA or `Termina manche`).
 */

export const FLASH_PHASES = ['open', 'flashing', 'awaiting_judgement', 'round_ended'] as const
export type FlashPhase = (typeof FLASH_PHASES)[number]

export type FlashMode = 'flash' | 'flash_progressive'

export function isFlashMode(mode: GameMode): mode is FlashMode {
  return mode === 'flash' || mode === 'flash_progressive'
}

/** Tiles per flash (Flash) and flash window seconds (both modes). */
export const DEFAULT_FLASH_TILES = 5
export const MIN_FLASH_TILES = 1
export const MAX_FLASH_TILES = 20
export const DEFAULT_FLASH_SECONDS = 3
export const MIN_FLASH_SECONDS = 1
export const MAX_FLASH_SECONDS = 15
/** Fixed Host prize of a Flash manche (as in Reveal Rounds, UI step 100 €). */
export const DEFAULT_FLASH_PRIZE = 1000
export const MAX_FLASH_PRIZE = 100_000
export const FLASH_PRIZE_STEP = 100
/** 1–6 progressive steps. */
export const MIN_PROGRESSIVE_STEPS = 1
export const MAX_PROGRESSIVE_STEPS = 6

export type FlashStep = { tiles: number; prize: number }

/** Default: +3 tiles / 5.000 €, +2 / 3.000 €, +1 / 1.500 €. */
export const DEFAULT_PROGRESSIVE_STEPS: readonly FlashStep[] = Object.freeze([
  { tiles: 3, prize: 5000 },
  { tiles: 2, prize: 3000 },
  { tiles: 1, prize: 1500 }
])

/** Prizes never grow from one step to the next. */
export function stepsAreNonIncreasing(steps: readonly FlashStep[]): boolean {
  return steps.every((step, index) => index === 0 || step.prize <= (steps[index - 1] as FlashStep).prize)
}

export const FlashStepSchema = z.strictObject({
  tiles: z.number().int().min(MIN_FLASH_TILES).max(MAX_FLASH_TILES),
  prize: z.number().int().min(0).max(MAX_FLASH_PRIZE)
})

export const FlashStepsSchema = z
  .array(FlashStepSchema)
  .min(MIN_PROGRESSIVE_STEPS)
  .max(MAX_PROGRESSIVE_STEPS)
  .refine(stepsAreNonIncreasing, { message: 'I premi dei passi non possono crescere.' })

/** Host configuration of a flash manche (round setup); missing fields take the defaults. */
export const FlashConfigSchema = z.strictObject({
  tiles: z.number().int().min(MIN_FLASH_TILES).max(MAX_FLASH_TILES).optional(),
  seconds: z.number().int().min(MIN_FLASH_SECONDS).max(MAX_FLASH_SECONDS).optional(),
  prize: z.number().int().min(0).max(MAX_FLASH_PRIZE).optional(),
  steps: FlashStepsSchema.optional()
})
export type FlashConfig = z.infer<typeof FlashConfigSchema>

export type ResolvedFlashConfig = { tiles: number; seconds: number; prize: number | null; steps: FlashStep[] | null }

/** Flash keeps tiles + prize; Flash Progressive keeps its steps (tiles and prizes per step). */
export function resolveFlashConfig(mode: FlashMode, config: FlashConfig | undefined): ResolvedFlashConfig {
  const seconds = config?.seconds ?? DEFAULT_FLASH_SECONDS
  if (mode === 'flash') return { tiles: config?.tiles ?? DEFAULT_FLASH_TILES, seconds, prize: config?.prize ?? DEFAULT_FLASH_PRIZE, steps: null }
  const steps = (config?.steps ?? DEFAULT_PROGRESSIVE_STEPS).map((step) => ({ tiles: step.tiles, prize: step.prize }))
  return { tiles: progressiveTileTotal(steps), seconds, prize: null, steps }
}

export type FlashState = {
  phase: FlashPhase
  /** Flash: flashes shown so far; Flash Progressive: current step (0 before the first). */
  count: number
  /** Server-selected letter tiles: the replayed set (Flash) or the cumulative order of the steps (Flash Progressive), drawn at manche start (a manche migrated from before the Flash modes draws them at its first flash). */
  tiles: number[]
  seconds: number
  /** Flash: fixed prize of the manche; null in Flash Progressive (the step prize applies). */
  prize: number | null
  /** Flash Progressive steps; null in Flash. */
  steps: FlashStep[] | null
  /** Players locked out by ERRATA until the next flash/step. */
  lockouts: string[]
  /** Autonomous ticks of the round (flash window ends): a buzz is not stale because of them. */
  ticks: AutonomousTicks
}

export function progressiveTileTotal(steps: readonly FlashStep[]): number {
  return steps.reduce((sum, step) => sum + step.tiles, 0)
}

/** Tiles of the cumulative steps 1…step (Flash Progressive). */
export function cumulativeStepTiles(steps: readonly FlashStep[], step: number): number {
  return progressiveTileTotal(steps.slice(0, Math.max(0, step)))
}

/**
 * N distinct random letter tiles of the phrase (partial Fisher–Yates with the
 * injected source), in draw order: for Flash Progressive the first tiles of
 * the order belong to the first step. At least one letter tile is never
 * drawn, so a flash never shows the whole solution during the active manche
 * (Board and Player never receive the full solution).
 */
export function selectFlashTiles(phrase: string, count: number, random: RandomSource): number[] {
  const pool = letterIndexes(phrase)
  const wanted = Math.min(Math.max(0, count), Math.max(0, pool.length - 1))
  for (let index = 0; index < wanted; index++) {
    const pick = index + randomInt(random, pool.length - index)
    const chosen = pool[pick] as number
    pool[pick] = pool[index] as number
    pool[index] = chosen
  }
  return pool.slice(0, wanted)
}

/** Tiles shown by the current flash/step (Flash: always the same set; Flash Progressive: cumulative 1…K). */
export function flashTilesOf(state: Pick<FlashState, 'tiles' | 'count' | 'steps'>): number[] {
  if (state.steps === null) return [...state.tiles]
  return state.tiles.slice(0, cumulativeStepTiles(state.steps, state.count))
}

/**
 * Prize CORRETTA pays now: the Flash prize, or the prize of the step the Host
 * actually activated. Before step 1 no step is active, so the current prize
 * is 0 € (option A): a CORRETTA there ends the manche
 * with the winner recorded and credits nothing; a configured step prize never
 * becomes current before its FLASH SUCCESSIVO.
 */
export function currentFlashPrize(state: Pick<FlashState, 'prize' | 'steps' | 'count'>): number {
  if (state.steps === null) return state.prize ?? 0
  if (state.count < 1) return 0
  return state.steps[Math.min(state.steps.length, state.count) - 1]?.prize ?? 0
}

/** State of each progressive step: concluded, the one the Host activated last, or not activated yet (all of them before step 1). */
export function flashStepState(step: number, count: number): 'done' | 'current' | 'next' {
  if (step < count) return 'done'
  return step === count ? 'current' : 'next'
}

export type FlashRefusal = 'NO_ACTIVE_ROUND' | 'AWAITING_JUDGEMENT' | 'FLASH_ACTIVE' | 'NO_MORE_STEPS' | 'LOCKED_OUT' | 'NO_PENDING_SOLUTION'

/** Host `flash:show` (MOSTRA FLASH / RIPETI FLASH, or FLASH SUCCESSIVO in Flash Progressive). */
export function flashShowRefusal(state: Pick<FlashState, 'phase' | 'count' | 'steps'>): FlashRefusal | null {
  if (state.phase === 'round_ended') return 'NO_ACTIVE_ROUND'
  if (state.phase === 'awaiting_judgement') return 'AWAITING_JUDGEMENT'
  if (state.phase === 'flashing') return 'FLASH_ACTIVE'
  if (state.steps !== null && state.count >= state.steps.length) return 'NO_MORE_STEPS'
  return null
}

/** Player buzz (`VOGLIO RISPONDERE`): any active player not locked out, while nobody is answering. */
export function flashBuzzRefusal(state: Pick<FlashState, 'phase' | 'lockouts'>, playerId: string): FlashRefusal | null {
  if (state.phase === 'round_ended') return 'NO_ACTIVE_ROUND'
  if (state.phase === 'awaiting_judgement') return 'AWAITING_JUDGEMENT'
  if (state.lockouts.includes(playerId)) return 'LOCKED_OUT'
  return null
}

/** Host judgement: only an answer actually awaiting it (one buzz → one judgement). */
export function flashJudgeRefusal(state: Pick<FlashState, 'phase'>): FlashRefusal | null {
  if (state.phase === 'round_ended') return 'NO_ACTIVE_ROUND'
  return state.phase === 'awaiting_judgement' ? null : 'NO_PENDING_SOLUTION'
}

/** Is the flash window open at `nowMs` (server deadline; the client counts with the estimated server clock)? */
export function flashWindowOpen(flash: { phase: FlashPhase; endsAt: number | null }, nowMs: number): boolean {
  return flash.phase === 'flashing' && flash.endsAt !== null && nowMs < flash.endsAt
}

/**
 * Display of the phrase once the flash window closed locally (before the
 * server snapshot that hides it arrives): every letter tile hidden again.
 * Flash rounds have no permanent reveal while active, so nothing else is lost.
 */
export function hideFlashLetters(phrase: MaskedPhrase): MaskedPhrase {
  return {
    words: phrase.words.map((word) => word.map((tile) => (tile.kind === 'letter' ? { kind: 'letter' as const, letter: null } : tile))),
    letterCount: phrase.letterCount,
    revealedCount: 0
  }
}

/** Flash events stored as the round's last event (presentation only, never letters or the solution). */
export type FlashEvent =
  | { kind: 'flash_show'; count: number; tiles: number }
  | { kind: 'flash_end'; count: number }
  | { kind: 'flash_attempt' }
  | { kind: 'flash_judgement'; verdict: 'correct' | 'wrong'; prize: number }
  | { kind: 'flash_answer_discarded'; reason: 'player_inactive' }
