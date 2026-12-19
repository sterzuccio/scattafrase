/**
 * Injectable random source.
 *
 * Game rules must never call `Math.random()` directly: they receive a
 * RandomSource so outcomes are reproducible in tests. This module only
 * provides the abstraction; it contains no gameplay selection logic.
 */
export interface RandomSource {
  /** Uniform float in [0, 1). */
  next(): number
}

const UINT32_RANGE = 0x1_0000_0000

/** Production source backed by the platform CSPRNG (Node 24 and browsers). */
export const cryptoRandom: RandomSource = {
  next() {
    const buffer = new Uint32Array(1)
    globalThis.crypto.getRandomValues(buffer)
    return (buffer[0] ?? 0) / UINT32_RANGE
  }
}

/** Deterministic source (mulberry32) for tests and reproducible runs. */
export function createSeededRandom(seed: number): RandomSource {
  if (!Number.isInteger(seed)) throw new RangeError('Seed must be an integer')
  let state = seed >>> 0
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE
    }
  }
}

/** Uniform integer in [0, maxExclusive). */
export function randomInt(source: RandomSource, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError('maxExclusive must be a positive integer')
  }
  const value = source.next()
  if (!(value >= 0 && value < 1)) throw new RangeError('RandomSource.next() must return a value in [0, 1)')
  return Math.floor(value * maxExclusive)
}
