import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { createRequestDeduper } from '../../server/lib/lobby/dedupe'
import { DEFAULT_RATE_LIMITS, createRateLimiter } from '../../server/lib/lobby/rate-limit'

describe('rate limiter (token bucket)', () => {
  it('allows a burst up to capacity, then refuses', () => {
    const clock = createManualClock(0)
    const limiter = createRateLimiter({ clock, rules: { 'http:join': { capacity: 3, refillPerSecond: 1 } } })
    expect([1, 2, 3, 4].map(() => limiter.consume('http:join', '10.0.0.1'))).toEqual([true, true, true, false])
  })

  it('refills over time without exceeding capacity', () => {
    const clock = createManualClock(0)
    const limiter = createRateLimiter({ clock, rules: { 'http:join': { capacity: 2, refillPerSecond: 1 } } })
    limiter.consume('http:join', 'ip')
    limiter.consume('http:join', 'ip')
    expect(limiter.consume('http:join', 'ip')).toBe(false)
    clock.advance(1000)
    expect(limiter.consume('http:join', 'ip')).toBe(true)
    expect(limiter.consume('http:join', 'ip')).toBe(false)
    clock.advance(60_000)
    expect([1, 2, 3].map(() => limiter.consume('http:join', 'ip'))).toEqual([true, true, false])
  })

  it('reports the real wait until the next token (rounded up), without consuming', () => {
    const clock = createManualClock(0)
    const limiter = createRateLimiter({ clock, rules: { 'http:editor-login': { capacity: 2, refillPerSecond: 1 / 30 } } })
    expect(limiter.retryAfterSeconds('http:editor-login', 'ip')).toBe(0)
    limiter.consume('http:editor-login', 'ip')
    limiter.consume('http:editor-login', 'ip')
    expect(limiter.retryAfterSeconds('http:editor-login', 'ip')).toBe(30)
    expect(limiter.retryAfterSeconds('http:editor-login', 'ip')).toBe(30)
    clock.advance(12_500)
    expect(limiter.retryAfterSeconds('http:editor-login', 'ip')).toBe(18)
    clock.advance(17_500)
    expect(limiter.retryAfterSeconds('http:editor-login', 'ip')).toBe(0)
    expect(limiter.consume('http:editor-login', 'ip')).toBe(true)
  })

  it('isolates keys and rules', () => {
    const clock = createManualClock(0)
    const limiter = createRateLimiter({ clock, rules: { 'http:join': { capacity: 1, refillPerSecond: 0.001 } } })
    expect(limiter.consume('http:join', 'a')).toBe(true)
    expect(limiter.consume('http:join', 'a')).toBe(false)
    expect(limiter.consume('http:join', 'b')).toBe(true)
    expect(limiter.consume('http:read', 'a')).toBe(true)
  })

  it('bounds memory by pruning full or oldest buckets', () => {
    const clock = createManualClock(0)
    const limiter = createRateLimiter({ clock, maxBuckets: 10 })
    for (let i = 0; i < 50; i++) limiter.consume('socket:event', `key-${i}`)
    expect(limiter.size()).toBeLessThanOrEqual(10)
    clock.advance(60_000)
    limiter.consume('socket:event', 'fresh')
    expect(limiter.size()).toBeLessThanOrEqual(10)
  })

  it('default limits are generous for LAN play but bounded', () => {
    for (const [name, rule] of Object.entries(DEFAULT_RATE_LIMITS)) {
      if (name === 'http:editor-login') continue
      expect(rule.capacity).toBeGreaterThanOrEqual(20)
      expect(rule.refillPerSecond).toBeGreaterThan(0)
    }
  })

  it('editor password attempts are strict: 5, then one every 30 seconds', () => {
    expect(DEFAULT_RATE_LIMITS['http:editor-login']).toEqual({ capacity: 5, refillPerSecond: 1 / 30 })
  })
})

describe('requestId dedupe', () => {
  it('runs a request once and replays its result for duplicates', () => {
    const clock = createManualClock(0)
    const deduper = createRequestDeduper<{ ok: boolean; revision: number }>({ clock })
    let executions = 0
    const execute = () => ({ ok: true, revision: ++executions })
    expect(deduper.run('host:s1', 'req-00000001', execute)).toEqual({ ok: true, revision: 1 })
    expect(deduper.run('host:s1', 'req-00000001', execute)).toEqual({ ok: true, revision: 1 })
    expect(executions).toBe(1)
  })

  it('does not remember results rejected by cacheIf (failed intents may be retried)', () => {
    const deduper = createRequestDeduper<{ ok: boolean }>({ clock: createManualClock(0), cacheIf: (result) => result.ok })
    let executions = 0
    expect(deduper.run('s', 'retry-me-1', () => ({ ok: ++executions > 1 }))).toEqual({ ok: false })
    expect(deduper.run('s', 'retry-me-1', () => ({ ok: ++executions > 1 }))).toEqual({ ok: true })
    expect(deduper.run('s', 'retry-me-1', () => ({ ok: ++executions > 1 }))).toEqual({ ok: true })
    expect(executions).toBe(2)
  })

  it('scopes request ids per session', () => {
    const deduper = createRequestDeduper<number>({ clock: createManualClock(0) })
    let executions = 0
    deduper.run('host:s1', 'same-id-1', () => ++executions)
    deduper.run('host:s2', 'same-id-1', () => ++executions)
    expect(executions).toBe(2)
  })

  it('forgets entries after the TTL and beyond the size cap', () => {
    const clock = createManualClock(0)
    const deduper = createRequestDeduper<number>({ clock, ttlMs: 1000, maxEntries: 3 })
    let executions = 0
    deduper.run('s', 'a-request', () => ++executions)
    clock.advance(1001)
    deduper.run('s', 'a-request', () => ++executions)
    expect(executions).toBe(2)
    for (const id of ['b-request', 'c-request', 'd-request', 'e-request']) deduper.run('s', id, () => ++executions)
    expect(deduper.size()).toBeLessThanOrEqual(3)
  })
})
