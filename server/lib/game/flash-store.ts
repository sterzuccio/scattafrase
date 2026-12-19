import type { Clock } from '../../../shared/clock.ts'
import type { FlashPhase } from '../../../shared/game/flash.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { createEngineStore } from './engine-store.ts'

/**
 * Persistence of the Flash / Flash Progressive state, shared by the
 * flash engine, the Host control plane (`Termina manche`) and player
 * deactivation. Callers run inside their own IMMEDIATE transaction (revision
 * compare-and-set is theirs).
 *
 * The flash window uses the timer columns: while `flashing`,
 * `timer_duration_ms` + `timer_ends_at_ms`; otherwise no timer. The answering
 * player is `current_player_id` (only in `awaiting_judgement`).
 */

export type FlashStore = ReturnType<typeof createFlashStore>

type FlashRow = { id: string; flash_phase: string | null; current_player_id: string | null }

export function createFlashStore(db: SqliteDatabase, clock: Clock) {
  const events = createEngineStore(db, clock)
  const sql = {
    row: db.prepare('SELECT id, flash_phase, current_player_id FROM rounds WHERE id = ?'),
    phase: db.prepare(
      'UPDATE rounds SET flash_phase = ?, current_player_id = ?, timer_duration_ms = ?, timer_ends_at_ms = ?, timer_remaining_ms = NULL WHERE id = ?'
    )
  }

  const store = {
    /** Sets the phase; only `flashing` has a timer (the flash window), only `awaiting_judgement` an answering player. */
    setPhase(roundId: string, phase: FlashPhase, answeringPlayerId: string | null = null, windowMs: number | null = null): void {
      const flashing = phase === 'flashing' && windowMs !== null
      sql.phase.run(phase, phase === 'awaiting_judgement' ? answeringPlayerId : null, flashing ? windowMs : null, flashing ? clock.now() + windowMs : null, roundId)
    },

    /** End of the manche (CORRETTA or `Termina manche`): no flash, nobody answering. */
    stop(roundId: string): void {
      store.setPhase(roundId, 'round_ended')
    },

    /**
     * The answering player was disabled or eliminated: the answer is
     * discarded without judgement (no prize, no lockout) and buzzing is open
     * again. Returns whether something was discarded.
     */
    discardAnswer(roundId: string, playerId: string): boolean {
      const row = sql.row.get(roundId) as FlashRow | undefined
      if (!row || row.flash_phase !== 'awaiting_judgement' || row.current_player_id !== playerId) return false
      store.setPhase(roundId, 'open')
      events.writeEvent(roundId, playerId, { kind: 'flash_answer_discarded', reason: 'player_inactive' })
      return true
    },

    writeEvent: events.writeEvent
  }
  return store
}
