import type { Clock } from '../../../shared/clock.ts'

/**
 * Lightweight in-memory token-bucket rate limiter (no external service).
 *
 * Each rule has a burst `capacity` and a steady `refillPerSecond`. Buckets
 * are keyed by rule + key (client IP for bootstrap/handshake, session or
 * socket id for intents). State is process-local and resets on restart, which
 * is acceptable for a LAN party game: limits only stop trivial floods.
 */

export type RateLimitRule = { capacity: number; refillPerSecond: number }

export const DEFAULT_RATE_LIMITS = {
  'http:transfer': { capacity: 20, refillPerSecond: 0.5 },
  /** POST /api/games, per IP. */
  'http:create-game': { capacity: 30, refillPerSecond: 0.5 },
  /** POST /api/lobby/join, per IP. */
  'http:join': { capacity: 40, refillPerSecond: 1 },
  /** Lookup and session reads, per IP. */
  'http:read': { capacity: 120, refillPerSecond: 10 },
  /** Socket.IO handshakes, per IP. */
  'socket:connect': { capacity: 60, refillPerSecond: 2 },
  /** Any client event, per session (or per socket for Board/anonymous). */
  'socket:event': { capacity: 60, refillPerSecond: 10 },
  /** Host mutations, per Host session. */
  'socket:host-intent': { capacity: 30, refillPerSecond: 5 },
  /** Player game actions, per Player session. */
  'socket:player-intent': { capacity: 20, refillPerSecond: 2 },
  /** Content editor API, per IP. */
  'http:editor': { capacity: 120, refillPerSecond: 10 },
  /** Content editor password attempts, per IP: 5, then one every 30 s. */
  'http:editor-login': { capacity: 5, refillPerSecond: 1 / 30 }
} satisfies Record<string, RateLimitRule>

export type RateLimitRuleName = keyof typeof DEFAULT_RATE_LIMITS

/**
 * Optional multiplier of every rule (`SCATTAFRASE_RATE_LIMIT_SCALE`, 1 to 50, default 1) for load and QA runs. The limits are
 * per client IP and all the browsers of a parallel test run share one (loopback), so a parallel suite needs headroom that
 * a living-room game never does. Anything but a number in range means 1: the defaults are never loosened by mistake.
 */
export function scaledRateLimits(raw: string | undefined): { scale: number; rules: Record<RateLimitRuleName, RateLimitRule> } {
  const value = raw === undefined ? 1 : Number(raw)
  const scale = Number.isFinite(value) && value >= 1 && value <= 50 ? value : 1
  const rules = Object.fromEntries(Object.entries(DEFAULT_RATE_LIMITS).map(([name, rule]) => [name, { capacity: Math.round(rule.capacity * scale), refillPerSecond: rule.refillPerSecond * scale }])) as Record<RateLimitRuleName, RateLimitRule>
  return { scale, rules }
}

export type RateLimiter = {
  /** Takes one token; false when the bucket is empty (request must be refused). */
  consume(rule: RateLimitRuleName, key: string): boolean
  /** Whole seconds (rounded up) until `consume` would succeed again for this key; 0 when it would succeed now. Does not take a token. */
  retryAfterSeconds(rule: RateLimitRuleName, key: string): number
  size(): number
}

const EPSILON = 1e-6

type Bucket = { tokens: number; updatedAt: number }

export function createRateLimiter(options: {
  clock: Clock
  rules?: Partial<Record<RateLimitRuleName, RateLimitRule>>
  maxBuckets?: number
}): RateLimiter {
  const rules: Record<RateLimitRuleName, RateLimitRule> = { ...DEFAULT_RATE_LIMITS, ...options.rules }
  const maxBuckets = options.maxBuckets ?? 10_000
  const buckets = new Map<string, Bucket>()

  const refill = (bucket: Bucket, rule: RateLimitRule, now: number): void => {
    const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000
    bucket.tokens = Math.min(rule.capacity, bucket.tokens + elapsedSeconds * rule.refillPerSecond)
    bucket.updatedAt = now
  }

  /** Drops full buckets (equivalent to absent ones) to bound memory. */
  const prune = (now: number): void => {
    for (const [id, bucket] of buckets) {
      const rule = rules[id.slice(0, id.indexOf('|')) as RateLimitRuleName]
      refill(bucket, rule, now)
      if (bucket.tokens >= rule.capacity) buckets.delete(id)
    }
    // Still too many active keys: forget the oldest ones (fail-open for them).
    for (const id of buckets.keys()) {
      if (buckets.size < maxBuckets) break
      buckets.delete(id)
    }
  }

  return {
    consume(ruleName, key) {
      const rule = rules[ruleName]
      const now = options.clock.now()
      const id = `${ruleName}|${key}`
      let bucket = buckets.get(id)
      if (!bucket) {
        if (buckets.size >= maxBuckets) prune(now)
        bucket = { tokens: rule.capacity, updatedAt: now }
        buckets.set(id, bucket)
      } else {
        refill(bucket, rule, now)
      }
      // Epsilon: refills accumulate float error, and a client that waited the announced time must be let in.
      if (bucket.tokens < 1 - EPSILON) return false
      bucket.tokens -= 1
      return true
    },
    retryAfterSeconds(ruleName, key) {
      const rule = rules[ruleName]
      const bucket = buckets.get(`${ruleName}|${key}`)
      if (!bucket) return 0
      const tokens = Math.min(rule.capacity, bucket.tokens + (Math.max(0, options.clock.now() - bucket.updatedAt) / 1000) * rule.refillPerSecond)
      return tokens >= 1 - EPSILON ? 0 : Math.ceil((1 - tokens) / rule.refillPerSecond - 1e-6)
    },
    size: () => buckets.size
  }
}
