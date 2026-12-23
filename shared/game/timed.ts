import { extraSources } from './languages.ts'
import { poolFieldsShape } from './pool.ts'
import { z } from 'zod'
import { randomInt, type RandomSource } from '../random.ts'
import { hiddenLetterIndexes } from './phrase.ts'
import type { AutonomousTicks } from './timer.ts'

/**
 * Timed "A tempo": pure rules, no I/O, injected randomness and
 * time:
 * - SOLO_RUN: a Timed manche is the run of ONE player (the runner) through
 *   several phrases under one overall clock; only the runner answers and
 *   skips;
 * - while the clock runs the server reveals one random hidden letter tile of
 *   the current phrase every K seconds; a phrase change resets the reveals;
 * - duration 30–600 s (default 90), phrase limit 1–20 (default 5); the clock
 *   starts only with AVVIA TEMPO; a spoken answer freezes the clock AND the
 *   automatic reveals until the judgement, then the same clock resumes;
 * - CORRETTA: points per phrase (default 1.000 €) + bonus time (default 0 s),
 *   next phrase at once; ERRATA: time penalty (default 5 s), same phrase;
 *   skip (default allowed) with a time penalty (default 5 s), the phrase never
 *   returns and counts toward the limit; a penalty that empties the clock ends
 *   the run at once;
 * - every CORRETTA credits round balance and total at once; no end-of-run
 *   award; ending the manche or the clock keeps the points.
 *
 * Persisted phases: `ready` (manche started, clock not started), `running`,
 * `awaiting_judgement` (clock and reveals frozen), `round_ended`.
 */

export const TIMED_PHASES = ['ready', 'running', 'awaiting_judgement', 'round_ended'] as const
export type TimedPhase = (typeof TIMED_PHASES)[number]

export const TIMED_LIMITS = {
  durationSeconds: { min: 30, max: 600, default: 90 },
  phraseLimit: { min: 1, max: 20, default: 5 },
  revealSeconds: { min: 2, max: 30, default: 5 },
  points: { min: 0, max: 100_000, default: 1000 },
  bonusSeconds: { min: 0, max: 60, default: 0 },
  wrongPenaltySeconds: { min: 0, max: 60, default: 5 },
  skipPenaltySeconds: { min: 0, max: 60, default: 5 }
} as const
export const DEFAULT_TIMED_SKIP_ALLOWED = true
export const TIMED_POINTS_STEP = 100

const bounded = (limits: { min: number; max: number }) => z.number().int().min(limits.min).max(limits.max)

/** Host configuration of a Timed manche (round setup); missing fields take the default values. */
export const TimedConfigSchema = z.strictObject({
  durationSeconds: bounded(TIMED_LIMITS.durationSeconds).optional(),
  phraseLimit: bounded(TIMED_LIMITS.phraseLimit).optional(),
  revealSeconds: bounded(TIMED_LIMITS.revealSeconds).optional(),
  points: bounded(TIMED_LIMITS.points).optional(),
  bonusSeconds: bounded(TIMED_LIMITS.bonusSeconds).optional(),
  wrongPenaltySeconds: bounded(TIMED_LIMITS.wrongPenaltySeconds).optional(),
  skipAllowed: z.boolean().optional(),
  skipPenaltySeconds: bounded(TIMED_LIMITS.skipPenaltySeconds).optional()
})
export type TimedConfig = z.infer<typeof TimedConfigSchema>

export type TimedRules = {
  durationSeconds: number
  phraseLimit: number
  revealSeconds: number
  points: number
  bonusSeconds: number
  wrongPenaltySeconds: number
  skipAllowed: boolean
  skipPenaltySeconds: number
}

/** Phrase filter of the run (every phrase is drawn with the same filter and anti-repetition). */
export type TimedPhraseFilter = { additionalSources?: z.infer<typeof extraSources>; language: string; difficulty: string; tag: string | null; allowRepeat: boolean } & { [K in keyof typeof poolFieldsShape]?: z.infer<(typeof poolFieldsShape)[K]> }

/** Persisted per manche (`rounds.timed_config_json`): rules + phrase filter. */
export const TimedStoredConfigSchema = z.strictObject({
  durationSeconds: bounded(TIMED_LIMITS.durationSeconds),
  phraseLimit: bounded(TIMED_LIMITS.phraseLimit),
  revealSeconds: bounded(TIMED_LIMITS.revealSeconds),
  points: bounded(TIMED_LIMITS.points),
  bonusSeconds: bounded(TIMED_LIMITS.bonusSeconds),
  wrongPenaltySeconds: bounded(TIMED_LIMITS.wrongPenaltySeconds),
  skipAllowed: z.boolean(),
  skipPenaltySeconds: bounded(TIMED_LIMITS.skipPenaltySeconds),
  additionalSources: extraSources,
  language: z.string().min(1),
  difficulty: z.string().min(1),
  tag: z.string().min(1).nullable(),
  // Pool of the run; absent in runs stored before audiences: Classic.
  ...poolFieldsShape,
  allowRepeat: z.boolean()
})
export type TimedStoredConfig = z.infer<typeof TimedStoredConfigSchema>

export function resolveTimedRules(config: TimedConfig | undefined): TimedRules {
  const limits = TIMED_LIMITS
  return {
    durationSeconds: config?.durationSeconds ?? limits.durationSeconds.default,
    phraseLimit: config?.phraseLimit ?? limits.phraseLimit.default,
    revealSeconds: config?.revealSeconds ?? limits.revealSeconds.default,
    points: config?.points ?? limits.points.default,
    bonusSeconds: config?.bonusSeconds ?? limits.bonusSeconds.default,
    wrongPenaltySeconds: config?.wrongPenaltySeconds ?? limits.wrongPenaltySeconds.default,
    skipAllowed: config?.skipAllowed ?? DEFAULT_TIMED_SKIP_ALLOWED,
    skipPenaltySeconds: config?.skipPenaltySeconds ?? limits.skipPenaltySeconds.default
  }
}

export const TIMED_OUTCOMES = ['solved', 'skipped', 'unsolved'] as const
export type TimedOutcome = (typeof TIMED_OUTCOMES)[number]

/** A phrase of the run that is over (server side: the text is the solution; projections only expose solved ones). */
export type TimedHistoryEntry = { seq: number; phraseId: string | null; text: string; outcome: TimedOutcome; points: number }

export type TimedState = {
  phase: TimedPhase
  config: TimedStoredConfig
  /** 1-based number of the current phrase of the run. */
  phraseIndex: number
  /** Running: server epoch ms of the next automatic reveal (null when nothing is left to reveal). */
  nextRevealAtMs: number | null
  /** Frozen (awaiting judgement): time left until the next automatic reveal. */
  revealRemainingMs: number | null
  history: TimedHistoryEntry[]
  /** Autonomous ticks of the round (automatic reveals): an answer or skip is not stale because of them. */
  ticks: AutonomousTicks
  /** Server time of AVVIA TEMPO; null while the run has not started (Board and Player then get no phrase, structure or category). */
  startedAtMs: number | null
}

/** Overall clock (the round timer columns): running deadline or frozen remainder. */
export type TimedClock = { endsAtMs: number | null; remainingMs: number | null }

export function clockRemainingMs(clock: TimedClock, nowMs: number): number {
  if (clock.endsAtMs !== null) return Math.max(0, clock.endsAtMs - nowMs)
  return Math.max(0, clock.remainingMs ?? 0)
}

export type TimedRefusal =
  | 'NO_ACTIVE_ROUND'
  | 'NOT_YOUR_TURN'
  | 'RUN_NOT_STARTED'
  | 'RUN_ACTIVE'
  | 'AWAITING_JUDGEMENT'
  | 'TIME_EXPIRED'
  | 'SKIP_NOT_ALLOWED'
  | 'NO_PENDING_SOLUTION'

/** What the runner (or the Host acting for the runner) may do in the current phase. */
export function timedRefusal(
  state: Pick<TimedState, 'phase' | 'config'>,
  action: 'attempt' | 'skip' | 'judge' | 'start',
  expired: boolean
): TimedRefusal | null {
  if (state.phase === 'round_ended') return 'NO_ACTIVE_ROUND'
  if (action === 'start') return state.phase === 'ready' ? null : 'RUN_ACTIVE'
  if (state.phase === 'ready') return action === 'judge' ? 'NO_PENDING_SOLUTION' : 'RUN_NOT_STARTED'
  if (state.phase === 'awaiting_judgement') return action === 'judge' ? null : 'AWAITING_JUDGEMENT'
  // running: a clock past its deadline is over even before the server timer fires.
  if (expired) return 'TIME_EXPIRED'
  if (action === 'skip' && !state.config.skipAllowed) return 'SKIP_NOT_ALLOWED'
  return null
}

/** Why a run ended (event, audit and summary); `no_phrases`: no new phrase left for the run. */
export type TimedEndReason = 'time_up' | 'phrase_limit' | 'penalty' | 'host_end' | 'runner_inactive' | 'no_phrases'

/**
 * Outcome of a judgement or a skip on the current phrase, from the clock
 * time left at that moment (frozen remainder, or the running remainder for a
 * direct Host judgement). `remainingMs` is the new clock; `next` = move to the
 * next phrase; `end` = the run is over (with its reason).
 */
export type TimedResolution = {
  outcome: TimedOutcome | null
  points: number
  remainingMs: number
  next: boolean
  end: TimedEndReason | null
  bonusMs: number
  penaltyMs: number
}

export function resolveTimedJudgement(rules: TimedRules, phraseIndex: number, verdict: 'correct' | 'wrong', remainingMs: number): TimedResolution {
  if (verdict === 'correct') {
    const bonusMs = rules.bonusSeconds * 1000
    const last = phraseIndex >= rules.phraseLimit
    return { outcome: 'solved', points: rules.points, remainingMs: remainingMs + bonusMs, next: !last, end: last ? 'phrase_limit' : null, bonusMs, penaltyMs: 0 }
  }
  const penaltyMs = rules.wrongPenaltySeconds * 1000
  const left = remainingMs - penaltyMs
  // ERRATA: the same phrase continues if time remains; a penalty that empties the clock ends the run at once.
  if (left <= 0) return { outcome: 'unsolved', points: 0, remainingMs: 0, next: false, end: 'penalty', bonusMs: 0, penaltyMs }
  return { outcome: null, points: 0, remainingMs: left, next: false, end: null, bonusMs: 0, penaltyMs }
}

export function resolveTimedSkip(rules: TimedRules, phraseIndex: number, remainingMs: number): TimedResolution {
  const penaltyMs = rules.skipPenaltySeconds * 1000
  const left = remainingMs - penaltyMs
  if (left <= 0) return { outcome: 'skipped', points: 0, remainingMs: 0, next: false, end: 'penalty', bonusMs: 0, penaltyMs }
  const last = phraseIndex >= rules.phraseLimit
  return { outcome: 'skipped', points: 0, remainingMs: left, next: !last, end: last ? 'phrase_limit' : null, bonusMs: 0, penaltyMs }
}

/**
 * Automatic reveals never uncover the last hidden letter tile: an unsolved,
 * skipped or timed-out phrase is never disclosed in full to Board and Player
 * (a technical choice: the run never ends by disclosing the phrase).
 */
export function canAutoReveal(phrase: string, revealed: readonly number[]): boolean {
  return hiddenLetterIndexes(phrase, revealed).length > 1
}

/** One random hidden letter tile of the current phrase (null when only the last hidden tile is left, see `canAutoReveal`). */
export function pickRevealTile(phrase: string, revealed: readonly number[], random: RandomSource): number | null {
  if (!canAutoReveal(phrase, revealed)) return null
  const hidden = hiddenLetterIndexes(phrase, revealed)
  return hidden[randomInt(random, hidden.length)] as number
}

/** What is due at `nowMs` while running: the end of the clock first, then an automatic reveal. */
export function timedDue(state: Pick<TimedState, 'phase' | 'nextRevealAtMs'>, clock: TimedClock, nowMs: number): 'clock_end' | 'reveal' | null {
  if (state.phase !== 'running' || clock.endsAtMs === null) return null
  if (nowMs >= clock.endsAtMs) return 'clock_end'
  if (state.nextRevealAtMs !== null && nowMs >= state.nextRevealAtMs) return 'reveal'
  return null
}

/** Next server deadline of a running run (clock end or next reveal, whichever comes first). */
export function timedNextDeadline(state: Pick<TimedState, 'phase' | 'nextRevealAtMs'>, clock: TimedClock): number | null {
  if (state.phase !== 'running' || clock.endsAtMs === null) return null
  return state.nextRevealAtMs === null ? clock.endsAtMs : Math.min(clock.endsAtMs, state.nextRevealAtMs)
}

/** Points earned in the run so far (credited at each CORRETTA). */
export function timedRunPoints(history: readonly TimedHistoryEntry[]): number {
  return history.reduce((sum, entry) => sum + entry.points, 0)
}

/** Timed events stored as the round's last event (presentation only; never phrase text except a solved phrase, projected separately). */
export type TimedEvent =
  | { kind: 'timed_start'; durationSeconds: number }
  | { kind: 'timed_reveal'; phraseIndex: number }
  | { kind: 'timed_attempt' }
  | { kind: 'timed_judgement'; verdict: 'correct' | 'wrong'; points: number; bonusSeconds: number; penaltySeconds: number }
  | { kind: 'timed_skip'; by: 'runner' | 'host'; penaltySeconds: number }
  | { kind: 'timed_end'; reason: TimedEndReason }
  | { kind: 'timed_runner'; reason: 'host_pass' | 'player_inactive' }
