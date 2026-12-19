import type { Clock } from '../../../shared/clock.ts'
import { BONUS, BONUS_ID_PATTERN } from '../../../shared/game/bonuses.ts'
import { discardTurn, IDLE_TURN, type ClassicTurn, type RoundEventRecord, type TurnDiscardedEvent } from '../../../shared/game/classic.ts'
import type { SqliteDatabase } from '../db/connection.ts'

/**
 * Persistence of the Classic engine turn state, shared by the
 * engine, the Host control plane and player deactivation. Callers run inside
 * their own IMMEDIATE transaction (revision compare-and-set is theirs).
 */

export type EngineStore = ReturnType<typeof createEngineStore>

type TurnRow = {
  id: string
  current_player_id: string | null
  turn_phase: string
  double_armed: number
  pending_sector_id: string | null
  pending_sector_index: number | null
  pending_sector_type: string | null
  pending_value: number | null
  pending_double: number
  last_event_json: string | null
}

export function createEngineStore(db: SqliteDatabase, clock: Clock) {
  const now = () => new Date(clock.now()).toISOString()
  const sql = {
    turn: db.prepare(
      `SELECT id, current_player_id, turn_phase, double_armed, pending_sector_id, pending_sector_index, pending_sector_type, pending_value,
         pending_double, last_event_json FROM rounds WHERE id = ?`
    ),
    writeTurn: db.prepare(
      `UPDATE rounds SET turn_phase = ?, double_armed = ?, pending_sector_id = ?, pending_sector_index = ?, pending_sector_type = ?,
         pending_value = ?, pending_double = ? WHERE id = ?`
    ),
    writeEvent: db.prepare('UPDATE rounds SET last_event_json = ? WHERE id = ?'),
    upsertBonus: db.prepare(
      `INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(player_id, bonus_type) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
    ),
    takeBonus: db.prepare('UPDATE player_bonuses SET quantity = quantity - ?, updated_at = ? WHERE player_id = ? AND game_id = ? AND bonus_type = ? AND quantity >= ?')
  }

  const turnOf = (row: TurnRow): ClassicTurn => ({
    phase: row.turn_phase as ClassicTurn['phase'],
    doubleArmed: row.double_armed === 1,
    pendingSpin:
      row.pending_sector_id === null
        ? null
        : {
            sectorId: row.pending_sector_id,
            sectorIndex: row.pending_sector_index ?? 0,
            type: row.pending_sector_type === 'jackpot' ? 'jackpot' : 'money',
            value: row.pending_value ?? 0,
            doubled: row.pending_double === 1
          }
  })

  const store = {
    writeTurn(roundId: string, turn: ClassicTurn): void {
      const pending = turn.pendingSpin
      sql.writeTurn.run(
        turn.phase,
        turn.doubleArmed ? 1 : 0,
        pending?.sectorId ?? null,
        pending?.sectorIndex ?? null,
        pending?.type ?? null,
        pending?.value ?? null,
        pending?.doubled ? 1 : 0,
        roundId
      )
    },

    /** Records the round's last event with the next sequence number (wheel animation and feedback). */
    writeEvent(roundId: string, playerId: string | null, event: RoundEventRecord['event']): RoundEventRecord {
      const row = sql.turn.get(roundId) as TurnRow | undefined
      const previous = row?.last_event_json ? (JSON.parse(row.last_event_json) as { seq?: number }).seq ?? 0 : 0
      const record: RoundEventRecord = { seq: previous + 1, playerId, event }
      sql.writeEvent.run(JSON.stringify(record), roundId)
      return record
    },

    /**
     * Applies an inventory change. A grant upserts the row; a use requires
     * the quantity to be available (never negative, never a silent clamp).
     */
    changeBonus(gameId: string, playerId: string, type: string, delta: number): void {
      if (!BONUS_ID_PATTERN.test(type) || !Number.isInteger(delta) || delta === 0) throw new Error(`invalid bonus change ${type} ${delta}`)
      if (delta > 0) {
        sql.upsertBonus.run(gameId, playerId, type, delta, now())
        return
      }
      if (sql.takeBonus.run(-delta, now(), playerId, gameId, type, -delta).changes !== 1) throw new Error(`bonus ${type} not available`)
    },

    /**
     * Host intervention ending the current player turn (pass, deactivation,
     * end of round): discards the pending spin, judgement or Jolly selection,
     * disarms an armed Double without consuming it and consumes a Double
     * committed to a pending consonant (no refund). Returns the event.
     */
    discard(round: { roundId: string; gameId: string }, reason: TurnDiscardedEvent['reason'], nextTurn: ClassicTurn = IDLE_TURN): TurnDiscardedEvent {
      const row = sql.turn.get(round.roundId) as TurnRow
      const turn = turnOf(row)
      const result = discardTurn(turn)
      let doubleConsumed = false
      if (result.consumeDouble && row.current_player_id) {
        // The committed Double belongs to the discarded consonant: consumed without gain.
        doubleConsumed = sql.takeBonus.run(1, now(), row.current_player_id, round.gameId, BONUS.double, 1).changes === 1
      }
      store.writeTurn(round.roundId, nextTurn)
      const event: TurnDiscardedEvent = { kind: 'turn_discarded', reason, discarded: result.discarded, doubleConsumed }
      store.writeEvent(round.roundId, row.current_player_id, event)
      return event
    }
  }
  return store
}
