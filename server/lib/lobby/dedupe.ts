import type { Clock } from '../../../shared/clock.ts'

/**
 * requestId idempotency for realtime intents.
 *
 * The first successful execution of `(scope, requestId)` is remembered; a
 * duplicate (client retry, double emit) receives the same acknowledgement
 * without running the mutation again. Results rejected by `cacheIf` (failed
 * intents, which changed nothing) are not remembered, so a retry is evaluated
 * again. Callers put the session and the intent name in `scope`.
 *
 * Guarantee: process lifetime, within `ttlMs` and `maxEntries`. Across a
 * restart the cache is empty, but revision-guarded mutations stay safe: the
 * first execution already advanced the game revision, so a replayed intent
 * carries a stale `expectedRevision` and is rejected with STALE_REVISION.
 */

export type RequestDeduper<T> = {
  run(scope: string, requestId: string, execute: () => T): T
  size(): number
}

export function createRequestDeduper<T>(options: {
  clock: Clock
  ttlMs?: number
  maxEntries?: number
  cacheIf?: (result: T) => boolean
}): RequestDeduper<T> {
  const ttlMs = options.ttlMs ?? 10 * 60_000
  const cacheIf = options.cacheIf ?? (() => true)
  const maxEntries = options.maxEntries ?? 5_000
  // Map preserves insertion order: the first entries are the oldest.
  const entries = new Map<string, { result: T; expiresAt: number }>()

  const evict = (now: number): void => {
    for (const [key, entry] of entries) {
      if (entry.expiresAt > now && entries.size < maxEntries) break
      entries.delete(key)
    }
  }

  return {
    run(scope, requestId, execute) {
      const now = options.clock.now()
      const key = `${scope}\u0000${requestId}`
      const cached = entries.get(key)
      if (cached && cached.expiresAt > now) return cached.result
      const result = execute()
      entries.delete(key)
      if (!cacheIf(result)) return result
      evict(now)
      entries.set(key, { result, expiresAt: now + ttlMs })
      return result
    },
    size: () => entries.size
  }
}
