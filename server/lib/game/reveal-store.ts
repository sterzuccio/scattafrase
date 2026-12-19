import type { Clock } from '../../../shared/clock.ts'
import { nextQueuePos, type RevealPhase, type RevealTurnEndReason } from '../../../shared/game/reveal.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { createEngineStore } from './engine-store.ts'

/**
 * Persistence of the Reveal Rounds turn state, shared by the
 * reveal engine, the Host control plane (`Passa turno`, `Termina manche`) and
 * player deactivation. Callers run inside their own IMMEDIATE transaction
 * (revision compare-and-set is theirs).
 *
 * Timer columns: a running player turn has `timer_duration_ms` +
 * `timer_ends_at_ms`; a frozen one (answer in progress)
 * keeps only `timer_remaining_ms`; between cycles there is no timer.
 */

export type RevealStore = ReturnType<typeof createRevealStore>

type RevealRow = {
  id: string
  game_id: string
  reveal_phase: string | null
  reveal_cycle: number
  reveal_turn_seconds: number | null
  reveal_queue_json: string
  reveal_queue_pos: number
  current_player_id: string | null
  timer_ends_at_ms: number | null
}

export function createRevealStore(db: SqliteDatabase, clock: Clock) {
  const events = createEngineStore(db, clock)
  const sql = {
    row: db.prepare(
      `SELECT id, game_id, reveal_phase, reveal_cycle, reveal_turn_seconds, reveal_queue_json, reveal_queue_pos, current_player_id, timer_ends_at_ms
       FROM rounds WHERE id = ?`
    ),
    players: db.prepare('SELECT id, active, eliminated FROM players WHERE game_id = ?'),
    write: db.prepare(
      `UPDATE rounds SET reveal_phase = ?, reveal_queue_pos = ?, current_player_id = ?, timer_duration_ms = ?, timer_ends_at_ms = ?, timer_remaining_ms = ?
       WHERE id = ?`
    )
  }

  const store = {
    row(roundId: string): RevealRow | undefined {
      return sql.row.get(roundId) as RevealRow | undefined
    },

    /** Starts the turn of the player at `pos`: a fresh timer of the cycle seconds (never the previous player's remainder). */
    startTurn(roundId: string, pos: number, playerId: string, seconds: number): void {
      const durationMs = seconds * 1000
      sql.write.run('player_turn', pos, playerId, durationMs, clock.now() + durationMs, null, roundId)
    },

    /** Freezes the running timer while the player answers aloud; the remainder is kept for audit only. */
    freeze(roundId: string, pos: number, playerId: string, durationMs: number, remainingMs: number): void {
      sql.write.run('awaiting_judgement', pos, playerId, durationMs, null, Math.max(0, remainingMs), roundId)
    },

    /** End of the cycle (or of the round): nobody's turn, no timer. */
    stop(roundId: string, phase: Extract<RevealPhase, 'between_cycles' | 'round_ended'>, pos: number): void {
      sql.write.run(phase, pos, null, null, null, null, roundId)
    },

    /**
     * Ends the current player's turn and moves to the next player of the
     * cycle who is still active (disabled and eliminated players are
     * skipped); after the last one the cycle is complete and the round waits
     * for the Host (a new cycle never starts by itself).
     */
    advance(roundId: string, reason: RevealTurnEndReason): { next: string | null; cycleComplete: boolean } {
      const row = store.row(roundId)
      if (!row || (row.reveal_phase !== 'player_turn' && row.reveal_phase !== 'awaiting_judgement')) return { next: null, cycleComplete: false }
      const queue = JSON.parse(row.reveal_queue_json) as string[]
      const active = new Set(
        (sql.players.all(row.game_id) as Array<{ id: string; active: number; eliminated: number }>)
          .filter((player) => player.active === 1 && player.eliminated === 0)
          .map((player) => player.id)
      )
      const pos = nextQueuePos(queue, row.reveal_queue_pos, (id) => active.has(id))
      const previous = row.current_player_id
      if (pos === null) store.stop(roundId, 'between_cycles', row.reveal_queue_pos)
      else store.startTurn(roundId, pos, queue[pos] as string, row.reveal_turn_seconds ?? 1)
      events.writeEvent(roundId, previous, { kind: 'turn_end', reason, cycleComplete: pos === null })
      return { next: pos === null ? null : (queue[pos] as string), cycleComplete: pos === null }
    },

    writeEvent: events.writeEvent
  }
  return store
}
