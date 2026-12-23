import { describe, expect, it } from 'vitest'
import { DEFAULT_RATE_LIMITS, scaledRateLimits } from '../../server/lib/lobby/rate-limit'

describe('rate limit scale (load and QA runs)', () => {
  it('defaults to the real limits', () => {
    for (const raw of [undefined, '', '1', 'abc', '0', '0.5', '-3', '51', 'NaN', 'Infinity']) {
      const { scale, rules } = scaledRateLimits(raw)
      expect(scale, String(raw)).toBe(1)
      expect(rules).toEqual(DEFAULT_RATE_LIMITS)
    }
  })

  it('multiplies capacity and refill of every rule, within 1 to 50', () => {
    const { scale, rules } = scaledRateLimits('10')
    expect(scale).toBe(10)
    for (const [name, rule] of Object.entries(DEFAULT_RATE_LIMITS)) {
      expect(rules[name as keyof typeof rules]).toEqual({ capacity: Math.round(rule.capacity * 10), refillPerSecond: rule.refillPerSecond * 10 })
    }
    expect(scaledRateLimits('50').scale).toBe(50)
  })
})
