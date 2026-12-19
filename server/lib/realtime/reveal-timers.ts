import type { RevealEngine } from '../game/reveal-engine.ts'
import type { Scheduler } from '../lobby/runtime.ts'
import type { Logger } from '../logger.ts'

/**
 * Server-side deadlines of the Reveal Rounds player turns. The
 * deadline itself is persisted (`rounds.timer_ends_at_ms`); this service only
 * arms one in-memory timer per game for the running turn, re-armed after
 * every mutation (`sync`) and recovered at startup (`syncAll`). When it fires,
 * the engine applies the expiry in a transaction guarded by the exact persisted
 * deadline, so a stale or duplicated timer never passes a turn twice. A turn
 * whose deadline passed while the server was down expires at startup.
 */

export type RevealTimers = ReturnType<typeof createRevealTimers>

/** Retry delay when an expired deadline could not be applied (refused or failed): never a tight loop. */
export const EXPIRY_RETRY_MS = 1000

export function createRevealTimers(deps: { now: () => number; scheduler: Scheduler; reveal: RevealEngine; onChange: (gameId: string) => void; logger: Logger }) {
  const { scheduler, reveal } = deps
  const armed = new Map<string, { roundId: string; endsAt: number; handle: unknown }>()
  // After shutdown nothing is armed again (late socket disconnects still broadcast).
  let stopped = false

  const disarm = (gameId: string): void => {
    const current = armed.get(gameId)
    if (current) scheduler.clear(current.handle)
    armed.delete(gameId)
  }

  const fire = (gameId: string, roundId: string, endsAt: number): void => {
    const current = armed.get(gameId)
    if (current && current.roundId === roundId && current.endsAt === endsAt) armed.delete(gameId)
    if (stopped) return
    try {
      if (reveal.expire(gameId, roundId, endsAt) !== null) {
        deps.onChange(gameId)
        return
      }
      const running = reveal.runningTurn(gameId)
      // Refused although the same turn is still running past its deadline: retry later instead of spinning.
      if (running && running.roundId === roundId && running.endsAt === endsAt && deps.now() >= endsAt) arm(gameId, roundId, endsAt, EXPIRY_RETRY_MS)
      else timers.sync(gameId)
    } catch (error) {
      deps.logger.error('reveal turn expiry failed', { error })
      // A failed expiry (e.g. busy database) is retried: the turn never stays stuck past its deadline.
      arm(gameId, roundId, endsAt, EXPIRY_RETRY_MS)
    }
  }

  const arm = (gameId: string, roundId: string, endsAt: number, retryDelayMs: number | null = null): void => {
    if (stopped) return
    const current = armed.get(gameId)
    if (retryDelayMs === null && current && current.roundId === roundId && current.endsAt === endsAt) return
    disarm(gameId)
    const handle = scheduler.set(() => fire(gameId, roundId, endsAt), retryDelayMs ?? endsAt - deps.now())
    armed.set(gameId, { roundId, endsAt, handle })
  }

  const timers = {
    /** Arms (or clears) the timer of the game's running reveal turn, read from the database. */
    sync(gameId: string): void {
      if (stopped) return
      try {
        const running = reveal.runningTurn(gameId)
        if (running) arm(gameId, running.roundId, running.endsAt)
        else disarm(gameId)
      } catch (error) {
        deps.logger.error('reveal timer sync failed', { error })
      }
    },
    /** Startup: every persisted running turn gets its timer (an expired one fires immediately). */
    syncAll(): void {
      for (const running of reveal.runningTurns()) arm(running.gameId, running.roundId, running.endsAt)
    },
    stop(): void {
      stopped = true
      for (const gameId of [...armed.keys()]) disarm(gameId)
    },
    /** Armed deadlines (tests and diagnostics). */
    armed(): Array<{ gameId: string; roundId: string; endsAt: number }> {
      return [...armed.entries()].map(([gameId, value]) => ({ gameId, roundId: value.roundId, endsAt: value.endsAt }))
    }
  }
  return timers
}
