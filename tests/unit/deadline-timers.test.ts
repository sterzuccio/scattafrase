import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { createDeadlineTimers, DEADLINE_RETRY_MS, type Deadline, type DeadlineSource } from '../../server/lib/realtime/deadline-timers'
import { createLogger } from '../../server/lib/logger'

/**
 * Generic server deadlines of the time modes (flash windows, Timed clock
 * and automatic reveals): one armed timer per game
 * for the next persisted deadline, re-armed when it changes, guarded
 * application, startup recovery (a passed deadline fires at once), retry
 * with a back-off (never a tight loop), nothing armed after shutdown.
 */

function harness(source: Partial<DeadlineSource>) {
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
  const full: DeadlineSource = { deadline: () => null, deadlines: () => [], apply: () => null, ...source }
  const timers = createDeadlineTimers({ name: 'test', now: () => clock.now(), scheduler, source: full, onChange: (gameId) => changes.push(gameId), logger })
  const runDue = () => {
    for (const entry of [...pending].sort((a, b) => a.at - b.at)) {
      if (entry.at > clock.now()) continue
      scheduler.clear(entry.id)
      entry.callback()
    }
  }
  return { clock, pending, timers, changes, errors, runDue }
}

const at = (ms: number, key = `k${ms}`): Deadline => ({ gameId: 'g1', roundId: 'r1', at: ms, key })

describe('time-mode deadline timers', () => {
  it('arms the next deadline once, applies it at the deadline and broadcasts', () => {
    let current: Deadline | null = at(1_003_000)
    const applied: Deadline[] = []
    const h = harness({ deadline: () => current, apply: (deadline) => (applied.push(deadline), (current = null), 9) })
    h.timers.sync('g1')
    h.timers.sync('g1')
    expect(h.pending.map((entry) => entry.at)).toEqual([1_003_000])
    h.clock.advance(2999)
    h.runDue()
    expect(applied).toEqual([])
    h.clock.advance(1)
    h.runDue()
    expect(applied).toEqual([at(1_003_000)])
    expect(h.changes).toEqual(['g1'])
    expect(h.timers.armed()).toEqual([])
  })

  it('re-arms when the persisted deadline changes (new key), and clears when there is none', () => {
    let current: Deadline | null = at(1_005_000, 'a')
    const h = harness({ deadline: () => current })
    h.timers.sync('g1')
    current = at(1_005_000, 'b')
    h.timers.sync('g1')
    expect(h.pending).toHaveLength(1)
    expect(h.timers.armed()).toEqual([at(1_005_000, 'b')])
    current = null
    h.timers.sync('g1')
    expect(h.pending).toEqual([])
  })

  it('a refused deadline still pending past its time retries after a back-off; a stale one only re-syncs', () => {
    const deadline = at(1_000_500)
    let calls = 0
    const h = harness({ deadline: () => deadline, apply: () => (++calls, null) })
    h.timers.sync('g1')
    h.clock.advance(500)
    h.runDue()
    expect(calls).toBe(1)
    expect(h.pending.map((entry) => entry.at - h.clock.now())).toEqual([DEADLINE_RETRY_MS])
    h.runDue()
    expect(calls).toBe(1)

    let current: Deadline | null = at(1_000_100, 'old')
    const stale = harness({ deadline: () => current, apply: () => ((current = at(1_009_000, 'new')), null) })
    stale.timers.sync('g1')
    stale.clock.advance(100)
    stale.runDue()
    expect(stale.timers.armed()).toEqual([at(1_009_000, 'new')])
  })

  it('a failing application is logged and retried, never stuck', () => {
    let attempts = 0
    const h = harness({
      deadline: () => at(1_000_100),
      apply: () => {
        attempts += 1
        if (attempts === 1) throw new Error('database busy')
        return 3
      }
    })
    h.timers.sync('g1')
    h.clock.advance(100)
    h.runDue()
    expect(h.errors).toHaveLength(1)
    h.clock.advance(DEADLINE_RETRY_MS)
    h.runDue()
    expect(attempts).toBe(2)
    expect(h.changes).toEqual(['g1'])
  })

  it('startup recovery arms every pending deadline (a passed one fires at once); nothing after stop', () => {
    const applied: string[] = []
    const h = harness({
      deadlines: () => [at(900_000, 'passed'), { gameId: 'g2', roundId: 'r2', at: 1_100_000, key: 'later' }],
      apply: (deadline) => (applied.push(deadline.key), 1)
    })
    h.timers.syncAll()
    h.runDue()
    expect(applied).toEqual(['passed'])
    h.timers.stop()
    expect(h.pending).toEqual([])
    h.timers.sync('g1')
    h.timers.syncAll()
    expect(h.pending).toEqual([])
  })
})
