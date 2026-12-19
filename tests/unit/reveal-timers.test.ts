import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import type { RevealEngine } from '../../server/lib/game/reveal-engine'
import { createRevealTimers, EXPIRY_RETRY_MS } from '../../server/lib/realtime/reveal-timers'
import { createLogger } from '../../server/lib/logger'

/**
 * Server deadlines of Reveal Rounds turns: one armed timer per
 * game, guarded expiry, and never a tight loop when an expiry is refused or
 * fails (retry with a back-off), nothing armed after shutdown.
 */

function harness(engine: Partial<Pick<RevealEngine, 'expire' | 'runningTurn' | 'runningTurns'>>) {
  const clock = createManualClock(1_000_000)
  const pending: Array<{ id: number; at: number; callback: () => void }> = []
  let next = 0
  const scheduler = {
    set(callback: () => void, delayMs: number) {
      const id = ++next
      pending.push({ id, at: clock.now() + Math.max(0, delayMs), callback })
      return id
    },
    clear(handle: unknown) {
      const index = pending.findIndex((entry) => entry.id === handle)
      if (index >= 0) pending.splice(index, 1)
    }
  }
  const changes: string[] = []
  const errors: unknown[] = []
  const logger = createLogger({ level: 'error', clock, sink: (record) => errors.push(record) })
  const reveal = {
    expire: () => null,
    runningTurn: () => null,
    runningTurns: () => [],
    ...engine
  } as unknown as RevealEngine
  const timers = createRevealTimers({ now: () => clock.now(), scheduler, reveal, onChange: (gameId) => changes.push(gameId), logger })
  const runDue = () => {
    for (const entry of [...pending].sort((a, b) => a.at - b.at)) {
      if (entry.at > clock.now()) continue
      scheduler.clear(entry.id)
      entry.callback()
    }
  }
  return { clock, pending, timers, changes, errors, runDue }
}

describe('reveal turn timers', () => {
  it('arms the running turn at its deadline and broadcasts once the engine applies the expiry', () => {
    let expired = 0
    const turn = { gameId: 'g1', roundId: 'r1', endsAt: 1_010_000 }
    const h = harness({ runningTurn: () => (expired === 0 ? turn : null), expire: () => (++expired, 7) })
    h.timers.sync('g1')
    expect(h.pending.map((entry) => entry.at)).toEqual([1_010_000])
    h.clock.advance(10_000)
    h.runDue()
    expect(expired).toBe(1)
    expect(h.changes).toEqual(['g1'])
  })

  it('a refused expiry of the same turn past its deadline retries after a back-off, never at 0 ms', () => {
    const turn = { gameId: 'g1', roundId: 'r1', endsAt: 1_000_500 }
    let calls = 0
    const h = harness({ runningTurn: () => turn, expire: () => (++calls, null) })
    h.timers.sync('g1')
    h.clock.advance(500)
    h.runDue()
    expect(calls).toBe(1)
    expect(h.pending.map((entry) => entry.at - h.clock.now())).toEqual([EXPIRY_RETRY_MS])
    h.runDue()
    expect(calls).toBe(1)
  })

  it('a failing expiry is logged and retried, so the turn never stays stuck past its deadline', () => {
    const turn = { gameId: 'g1', roundId: 'r1', endsAt: 1_000_100 }
    let attempts = 0
    const h = harness({
      runningTurn: () => turn,
      expire: () => {
        attempts += 1
        if (attempts === 1) throw new Error('SQLITE_BUSY')
        return 3
      }
    })
    h.timers.sync('g1')
    h.clock.advance(100)
    h.runDue()
    expect(h.errors).toHaveLength(1)
    expect(h.pending).toHaveLength(1)
    h.clock.advance(EXPIRY_RETRY_MS)
    h.runDue()
    expect(attempts).toBe(2)
    expect(h.changes).toEqual(['g1'])
  })

  it('nothing is armed after shutdown, even if a late broadcast asks for a sync', () => {
    const turn = { gameId: 'g1', roundId: 'r1', endsAt: 1_005_000 }
    const h = harness({ runningTurn: () => turn, runningTurns: () => [turn] })
    h.timers.syncAll()
    expect(h.pending).toHaveLength(1)
    h.timers.stop()
    expect(h.pending).toHaveLength(0)
    h.timers.sync('g1')
    expect(h.pending).toHaveLength(0)
  })
})
