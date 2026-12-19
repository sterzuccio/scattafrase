import type { Scheduler } from '../lobby/runtime.ts'
import type { Logger } from '../logger.ts'

/**
 * Generic server-side deadlines of the time modes (Flash window end,
 * Timed clock end and automatic reveals), same contract as the
 * Reveal Rounds timers (`reveal-timers.ts`, left unchanged):
 * - the deadline itself is persisted by the engine; this service only arms
 *   one in-memory timer per game for the next one, re-armed after every
 *   mutation (`sync`) and recovered at startup (`syncAll`):
 *   a deadline passed while the server was down applies at once);
 * - when it fires, the engine applies it in a transaction guarded by the
 *   exact persisted state (`key`), so a stale or duplicated timer never acts
 *   twice; a refused or failed application is retried after
 *   `DEADLINE_RETRY_MS` (never a tight loop).
 */

export type Deadline = { gameId: string; roundId: string; at: number; key: string }

/** What an engine exposes to the timers: its pending deadlines and how to apply one (new revision, or null if nothing to do). */
export type DeadlineSource = {
  deadline(gameId: string): Deadline | null
  deadlines(): Deadline[]
  apply(deadline: Deadline): number | null
}

export type DeadlineTimers = ReturnType<typeof createDeadlineTimers>

export const DEADLINE_RETRY_MS = 1000

export function createDeadlineTimers(deps: { name: string; now: () => number; scheduler: Scheduler; source: DeadlineSource; onChange: (gameId: string) => void; logger: Logger }) {
  const { scheduler, source } = deps
  const armed = new Map<string, { deadline: Deadline; handle: unknown }>()
  // After shutdown nothing is armed again (late socket disconnects still broadcast).
  let stopped = false

  const disarm = (gameId: string): void => {
    const current = armed.get(gameId)
    if (current) scheduler.clear(current.handle)
    armed.delete(gameId)
  }

  const same = (a: Deadline, b: Deadline): boolean => a.roundId === b.roundId && a.at === b.at && a.key === b.key

  const fire = (deadline: Deadline): void => {
    const current = armed.get(deadline.gameId)
    if (current && same(current.deadline, deadline)) armed.delete(deadline.gameId)
    if (stopped) return
    try {
      if (source.apply(deadline) !== null) {
        deps.onChange(deadline.gameId)
        return
      }
      const pending = source.deadline(deadline.gameId)
      // Refused although the same deadline is still pending and due: retry later instead of spinning.
      if (pending && same(pending, deadline) && deps.now() >= deadline.at) arm(deadline, DEADLINE_RETRY_MS)
      else timers.sync(deadline.gameId)
    } catch (error) {
      deps.logger.error(`${deps.name} deadline failed`, { error })
      // A failed application (e.g. busy database) is retried: the state never stays stuck past its deadline.
      arm(deadline, DEADLINE_RETRY_MS)
    }
  }

  const arm = (deadline: Deadline, retryDelayMs: number | null = null): void => {
    if (stopped) return
    const current = armed.get(deadline.gameId)
    if (retryDelayMs === null && current && same(current.deadline, deadline)) return
    disarm(deadline.gameId)
    const handle = scheduler.set(() => fire(deadline), retryDelayMs ?? deadline.at - deps.now())
    armed.set(deadline.gameId, { deadline, handle })
  }

  const timers = {
    /** Arms (or clears) the timer of the game's next deadline, read from the database. */
    sync(gameId: string): void {
      if (stopped) return
      try {
        const next = source.deadline(gameId)
        if (next) arm(next)
        else disarm(gameId)
      } catch (error) {
        deps.logger.error(`${deps.name} timer sync failed`, { error })
      }
    },
    /** Startup: every persisted pending deadline gets its timer (an already passed one fires immediately). */
    syncAll(): void {
      try {
        for (const deadline of source.deadlines()) arm(deadline)
      } catch (error) {
        deps.logger.error(`${deps.name} timer recovery failed`, { error })
      }
    },
    stop(): void {
      stopped = true
      for (const gameId of [...armed.keys()]) disarm(gameId)
    },
    /** Armed deadlines (tests and diagnostics). */
    armed(): Deadline[] {
      return [...armed.values()].map((value) => value.deadline)
    }
  }
  return timers
}
