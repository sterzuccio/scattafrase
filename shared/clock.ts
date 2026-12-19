/**
 * Injectable time source.
 *
 * Pure rules and server services receive a Clock instead of calling
 * `Date.now()` directly, so tests can control time deterministically.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number
}

export const systemClock: Clock = {
  now: () => Date.now()
}

export interface ManualClock extends Clock {
  set(epochMs: number): void
  advance(ms: number): void
}

/** Deterministic clock for tests: time only moves when told to. */
export function createManualClock(startEpochMs = 0): ManualClock {
  assertFiniteTime(startEpochMs)
  let current = startEpochMs
  return {
    now: () => current,
    set(epochMs) {
      assertFiniteTime(epochMs)
      current = epochMs
    },
    advance(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('advance() requires a finite, non-negative duration')
      current += ms
    }
  }
}

export function toIsoString(clock: Clock): string {
  return new Date(clock.now()).toISOString()
}

function assertFiniteTime(value: number): void {
  if (!Number.isFinite(value)) throw new RangeError('Clock time must be a finite number')
}
