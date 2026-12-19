/**
 * Server-authoritative timer presentation.
 *
 * The server sends the timer state with its own clock (`serverNow`); clients
 * only count down for display. Starting, pausing and expiry effects belong to
 * the engines that own each timer.
 */

export type TimerStatus = 'idle' | 'running' | 'paused' | 'expired'

export type TimerView = {
  status: TimerStatus
  durationMs: number
  /** Remaining time when the snapshot was built (full duration when idle). */
  remainingMs: number
  /** Server epoch ms at which a running timer reaches zero; null otherwise. */
  endsAt: number | null
}

/** Persisted timer columns of a round. */
export type TimerRecord = { durationMs: number | null; endsAtMs: number | null; remainingMs: number | null }

export const FINAL_COUNTDOWN_MS = 5000

export function resolveTimer(record: TimerRecord, nowMs: number): TimerView | null {
  const { durationMs } = record
  if (durationMs === null || durationMs <= 0) return null
  if (record.endsAtMs !== null) {
    const remainingMs = Math.min(durationMs, Math.max(0, record.endsAtMs - nowMs))
    return { status: remainingMs > 0 ? 'running' : 'expired', durationMs, remainingMs, endsAt: record.endsAtMs }
  }
  if (record.remainingMs !== null) {
    const remainingMs = Math.min(durationMs, Math.max(0, record.remainingMs))
    return { status: remainingMs > 0 ? 'paused' : 'expired', durationMs, remainingMs, endsAt: null }
  }
  return { status: 'idle', durationMs, remainingMs: durationMs, endsAt: null }
}

/** Remaining time at `serverNowMs` (a running timer keeps counting down). */
export function timerRemainingMs(timer: TimerView, serverNowMs: number): number {
  if (timer.status === 'running' && timer.endsAt !== null) return Math.min(timer.durationMs, Math.max(0, timer.endsAt - serverNowMs))
  return timer.remainingMs
}

export type TimerTone = 'neutral' | 'warning' | 'danger'

/** Style guide: 100–40% neutral (cyan), 40–20% warning (orange), below 20% danger (red). */
export function timerTone(remainingMs: number, durationMs: number): TimerTone {
  if (durationMs <= 0) return 'danger'
  const ratio = remainingMs / durationMs
  if (ratio > 0.4) return 'neutral'
  if (ratio > 0.2) return 'warning'
  return 'danger'
}

/** Last five seconds of a timer that is still counting. */
export function isFinalCountdown(remainingMs: number): boolean {
  return remainingMs > 0 && remainingMs <= FINAL_COUNTDOWN_MS
}

/** Whole seconds shown on screen (2.1 s → 3). */
export function timerSeconds(remainingMs: number): number {
  return Math.max(0, Math.ceil(remainingMs / 1000))
}

/**
 * Autonomous server ticks: revisions
 * produced only by presentation mutations the server applies on its own
 * (end of a flash window, Timed automatic reveal). `last` is the game
 * revision produced by the latest tick; `base` is the revision before the
 * uninterrupted chain of ticks that ends at `last`.
 */
export type AutonomousTicks = { base: number | null; last: number | null }

export const NO_TICKS: AutonomousTicks = Object.freeze({ base: null, last: null })

/** Ticks after an autonomous mutation applied while the game is at `current` (the tick produces `current + 1`). */
export function afterTick(ticks: AutonomousTicks, current: number): AutonomousTicks {
  // The chain continues only if `current` itself was produced by the previous tick.
  return { base: ticks.last === current && ticks.base !== null ? ticks.base : current, last: current + 1 }
}

/**
 * A Player buzz / answer / skip seen at `expected` still stands
 * when every revision after it was produced by autonomous ticks only; any
 * other mutation in between (Host judgement, another buzz, a phrase change,
 * a setting) keeps it stale.
 */
export function onlyTicksSince(ticks: AutonomousTicks, current: number, expected: number): boolean {
  if (expected === current) return true
  return ticks.last === current && ticks.base !== null && expected >= ticks.base && expected < current
}
