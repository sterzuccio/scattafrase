import type { Clock } from '../../../shared/clock.ts'
import type { TurnDiscardedEvent } from '../../../shared/game/classic.ts'
import { nextTurnPlayer, type TurnPlayer } from '../../../shared/game/rules.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { createEngineStore } from './engine-store.ts'
import { createRevealStore } from './reveal-store.ts'
import { createFlashStore } from './flash-store.ts'
import { createTimedStore } from './timed-store.ts'

/**
 * Turn bookkeeping shared by the Host control plane, player management
 * and the Classic engine. Callers run inside their own
 * IMMEDIATE transaction. Every turn change made by the Host or by a player
 * deactivation also ends the engine turn state (`engine-store.ts` `discard`):
 * a new player turn always starts in `awaiting_action` with nothing pending.
 */

export type TurnStore = ReturnType<typeof createTurnStore>

type ActiveRound = { roundId: string; playerId: string | null; revealPhase: string | null; flashPhase: string | null; timedPhase: string | null }

export function createTurnStore(db: SqliteDatabase, clock: Clock) {
  const engine = createEngineStore(db, clock)
  const reveal = createRevealStore(db, clock)
  const flash = createFlashStore(db, clock)
  const timed = createTimedStore(db, clock)
  const sql = {
    activeRound: db.prepare(
      `SELECT r.id AS roundId, r.current_player_id AS playerId, r.reveal_phase AS revealPhase, r.flash_phase AS flashPhase, r.timed_phase AS timedPhase
       FROM games g JOIN rounds r ON r.id = g.current_round_id WHERE g.id = ? AND r.status = 'active'`
    ),
    players: db.prepare('SELECT id, active, eliminated FROM players WHERE game_id = ? ORDER BY turn_order, joined_at'),
    setCurrent: db.prepare('UPDATE rounds SET current_player_id = ? WHERE id = ?')
  }

  const turnPlayers = (gameId: string): TurnPlayer[] =>
    (sql.players.all(gameId) as Array<{ id: string; active: number; eliminated: number }>).map((row) => ({
      id: row.id,
      active: row.active === 1 && row.eliminated === 0
    }))

  return {
    turnPlayers,

    activeRound(gameId: string): ActiveRound | null {
      return (sql.activeRound.get(gameId) as ActiveRound | undefined) ?? null
    },

    /** Engine outcome that passes the turn: the next player starts from `awaiting_action` (state written by the engine). */
    setCurrent(roundId: string, playerId: string | null): void {
      sql.setCurrent.run(playerId, roundId)
    },

    /** Host-driven turn change (`Passa turno`, `Annulla` of a turn change): discards the engine turn state first. */
    passTo(gameId: string, roundId: string, playerId: string | null, reason: TurnDiscardedEvent['reason']): TurnDiscardedEvent {
      const event = engine.discard({ roundId, gameId }, reason)
      sql.setCurrent.run(playerId, roundId)
      return event
    },

    /**
     * Rule scenario 10: when the current player is disabled or eliminated,
     * the turn moves to the next active player (null if nobody is left), and
     * whatever was pending in the engine is discarded (a committed Double
     * is consumed, an armed one only disarmed). Returns the new current
     * player when the turn changed.
     */
    advanceIfCurrent(gameId: string, playerId: string): { changed: boolean; next: string | null } {
      const round = this.activeRound(gameId)
      if (!round || round.playerId !== playerId) return { changed: false, next: round?.playerId ?? null }
      if (round.revealPhase !== null) {
        // Reveal Rounds: the attempt (and a pending answer) ends; next player of the cycle, or cycle complete.
        const result = reveal.advance(round.roundId, 'player_inactive')
        return { changed: true, next: result.next }
      }
      if (round.flashPhase !== null) {
        // Flash modes: the answering player's answer is discarded (no prize, no lockout); buzzing is open again.
        return { changed: flash.discardAnswer(round.roundId, playerId), next: null }
      }
      if (round.timedPhase !== null) {
        // Timed: before the clock starts the run passes to the next active player; afterwards it ends, points kept.
        if (round.timedPhase === 'ready') {
          const next = nextTurnPlayer(turnPlayers(gameId), playerId)
          timed.setRunner(round.roundId, next === playerId ? null : next, 'player_inactive')
          return { changed: true, next: next === playerId ? null : next }
        }
        timed.endRun(round.roundId, 'runner_inactive')
        return { changed: true, next: null }
      }
      const next = nextTurnPlayer(turnPlayers(gameId), playerId)
      this.passTo(gameId, round.roundId, next, 'player_inactive')
      return { changed: true, next }
    }
  }
}
