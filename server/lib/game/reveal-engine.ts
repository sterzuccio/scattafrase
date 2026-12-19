import type { Clock } from '../../../shared/clock.ts'
import { authorizePlayerAction, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import { isValidRevealSeconds, resolveReveal, revealCycleQueue, type RevealRequest } from '../../../shared/game/reveal.ts'
import type { RandomSource } from '../../../shared/random.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { isLobbyError, LobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'
import { createRevealStore } from './reveal-store.ts'
import { playerActionContext } from './snapshots.ts'
import type { GameStateReader, GameStateRecord, RoundRecord } from './state.ts'

/**
 * Reveal Rounds engine. Every operation is ONE IMMEDIATE
 * transaction: canonical state read, rule check, writes (reveals, cycle,
 * turn, timer, prize, round end), last event, audit (never the solution
 * text), revision compare-and-set +1. Host operations: reveal letters, start
 * and end a cycle, judge the spoken answer (`solution:judge`). Player:
 * `solution:attempt` only, which freezes the timer.
 * Expiry of a running turn is applied by the server timer
 * (`server/lib/realtime/reveal-timers.ts`) through `expire`, guarded by the
 * persisted deadline so a stale timer never acts twice.
 */

export type RevealEngine = ReturnType<typeof createRevealEngine>

export function createRevealEngine(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; game: GameStateReader }) {
  const { db, clock, random, game } = options
  const now = () => new Date(clock.now()).toISOString()
  const store = createRevealStore(db, clock)
  const sql = {
    bump: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    setReveal: db.prepare('UPDATE rounds SET revealed_json = ?, used_letters = ? WHERE id = ?'),
    startCycle: db.prepare('UPDATE rounds SET reveal_cycle = ?, reveal_turn_seconds = ?, reveal_queue_json = ? WHERE id = ?'),
    credit: db.prepare('UPDATE players SET round_score = round_score + ?, score = score + ? WHERE id = ? AND game_id = ?'),
    endRound: db.prepare("UPDATE rounds SET status = 'ended', ended_at = ?, winner_player_id = ? WHERE id = ? AND status = 'active'"),
    audit: db.prepare('INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'),
    running: db.prepare(
      `SELECT g.id AS gameId, r.id AS roundId, r.timer_ends_at_ms AS endsAt FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM round_controls c WHERE c.round_id=r.id AND c.paused=1) AND r.status = 'active' AND r.reveal_phase = 'player_turn' AND r.timer_ends_at_ms IS NOT NULL`
    ),
    runningOf: db.prepare(
      `SELECT g.id AS gameId, r.id AS roundId, r.timer_ends_at_ms AS endsAt FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.id = ? AND g.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM round_controls c WHERE c.round_id=r.id AND c.paused=1) AND r.status = 'active' AND r.reveal_phase = 'player_turn' AND r.timer_ends_at_ms IS NOT NULL`
    )
  }

  /** Revision-guarded read of an active reveal round, inside the transaction. */
  const activeReveal = (gameId: string, expectedRevision: number | null): { state: GameStateRecord; round: RoundRecord & { reveal: NonNullable<RoundRecord['reveal']> } } => {
    const state = game.load(gameId)
    if (expectedRevision !== null) assertExpectedRevision(state.game.revision, expectedRevision)
    const round = state.round
    if (state.game.status !== 'playing' || !round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
    if (!round.reveal) throw new LobbyError('ACTION_NOT_IN_MODE')
    return { state, round: round as RoundRecord & { reveal: NonNullable<RoundRecord['reveal']> } }
  }

  const finish = (state: GameStateRecord, roundId: string, playerId: string | null, type: string, payload: object): number => {
    sql.audit.run(newId(), state.game.id, roundId, playerId, type, JSON.stringify(payload), now())
    if (sql.bump.run(state.game.id, state.game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return state.game.revision + 1
  }

  /** A running turn whose deadline passed is over, even before the server timer fires. */
  const expired = (round: RoundRecord): boolean => round.reveal?.phase === 'player_turn' && round.timer.endsAtMs !== null && clock.now() >= round.timer.endsAtMs

  return {
    /** Host: reveal a letter (all its tiles), a single tile or a random letter, between cycles only. */
    reveal(gameId: string, expectedRevision: number, request: RevealRequest): number {
      return withTransaction(db, () => {
        const { state, round } = activeReveal(gameId, expectedRevision)
        const result = resolveReveal({ phase: round.reveal.phase, language: round.language, phrase: round.phraseText, revealed: round.revealed }, request, random)
        if (!result.ok) throw new LobbyError(result.refusal)
        const revealed = [...new Set([...round.revealed, ...result.indexes])].sort((a, b) => a - b)
        const used = result.letter && !round.usedLetters.includes(result.letter) ? [...round.usedLetters, result.letter].join('') : round.usedLetters.join('')
        sql.setReveal.run(JSON.stringify(revealed), used, round.id)
        const event = { kind: 'reveal_letters' as const, method: request.kind, letter: result.letter, count: result.indexes.length }
        store.writeEvent(round.id, null, event)
        return finish(state, round.id, null, 'reveal:letter', event)
      })
    },

    /** Host: start the next cycle with the chosen seconds (never automatic); the first player rotates between cycles. */
    startCycle(gameId: string, expectedRevision: number, seconds: number): number {
      return withTransaction(db, () => {
        if (!isValidRevealSeconds(seconds)) throw new LobbyError('INVALID_PAYLOAD')
        const { state, round } = activeReveal(gameId, expectedRevision)
        if (round.reveal.phase !== 'between_cycles') throw new LobbyError('CYCLE_ACTIVE')
        const cycle = round.reveal.cycle + 1
        const players = state.players.map((player) => ({ id: player.id, active: player.status === 'active' }))
        // Fair rotation: the next cycle opens with the player after the previous cycle's first one.
        const queue = revealCycleQueue(players, round.ordinal, cycle, round.reveal.queue[0] ?? null)
        const first = queue[0]
        if (first === undefined) throw new LobbyError('NO_ACTIVE_PLAYERS')
        sql.startCycle.run(cycle, seconds, JSON.stringify(queue), round.id)
        store.startTurn(round.id, 0, first, seconds)
        const event = { kind: 'cycle_start' as const, cycle, seconds }
        store.writeEvent(round.id, first, event)
        return finish(state, round.id, first, 'reveal:cycle-start', event)
      })
    },

    /** Host: end the cycle early ("TERMINA GIRO"); a pending answer is discarded without prize. */
    endCycle(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const { state, round } = activeReveal(gameId, expectedRevision)
        if (round.reveal.phase !== 'player_turn' && round.reveal.phase !== 'awaiting_judgement') throw new LobbyError('NO_ACTIVE_CYCLE')
        store.stop(round.id, 'between_cycles', round.reveal.queuePos)
        const event = { kind: 'cycle_end' as const, cycle: round.reveal.cycle, early: true }
        store.writeEvent(round.id, round.currentPlayerId, event)
        return finish(state, round.id, round.currentPlayerId, 'reveal:cycle-end', event)
      })
    },

    /** Player: `VOGLIO RISPONDERE` during the own running turn freezes the timer until the Host judges. */
    player(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number {
      return withTransaction(db, () => {
        const state = game.load(gameId)
        assertExpectedRevision(state.game.revision, expectedRevision)
        const context = playerActionContext(state, playerId)
        if (!context) throw new LobbyError('PLAYER_NOT_FOUND')
        const refusal = authorizePlayerAction(context, action, payload)
        if (refusal) throw new LobbyError(refusal)
        const round = state.round
        if (!round?.reveal) throw new LobbyError('ENGINE_PENDING')
        if (action !== 'solution:attempt') throw new LobbyError('ACTION_NOT_IN_MODE')
        if (round.reveal.phase === 'awaiting_judgement') throw new LobbyError('AWAITING_JUDGEMENT')
        if (round.reveal.phase !== 'player_turn') throw new LobbyError('NO_ACTIVE_CYCLE')
        if (expired(round)) throw new LobbyError('TIME_EXPIRED')
        const durationMs = round.timer.durationMs ?? 0
        store.freeze(round.id, round.reveal.queuePos, playerId, durationMs, (round.timer.endsAtMs ?? clock.now()) - clock.now())
        const event = { kind: 'reveal_attempt' as const }
        store.writeEvent(round.id, playerId, event)
        return finish(state, round.id, playerId, 'solution:attempt', event)
      })
    },

    /**
     * Host: CORRETTA / ERRATA on the current player's answer, after
     * `VOGLIO RISPONDERE` or directly during the running turn (same effects).
     * CORRETTA: the fixed prize goes to the solver's round balance and total
     * only, winner recorded, round ended (full phrase shown).
     * ERRATA: no prize, the next player of the cycle (or cycle complete).
     */
    judge(gameId: string, expectedRevision: number, verdict: 'correct' | 'wrong'): number {
      return withTransaction(db, () => {
        const { state, round } = activeReveal(gameId, expectedRevision)
        const phase = round.reveal.phase
        if ((phase !== 'player_turn' && phase !== 'awaiting_judgement') || !round.currentPlayerId) throw new LobbyError('NO_PENDING_SOLUTION')
        if (expired(round)) throw new LobbyError('TIME_EXPIRED')
        const solver = round.currentPlayerId
        if (verdict === 'wrong') {
          const result = store.advance(round.id, 'wrong')
          return finish(state, round.id, solver, 'solution:wrong', { kind: 'reveal_judgement', verdict, prize: 0, cycleComplete: result.cycleComplete })
        }
        const prize = round.reveal.prize
        sql.credit.run(prize, prize, solver, state.game.id)
        store.stop(round.id, 'round_ended', round.reveal.queuePos)
        if (sql.endRound.run(now(), solver, round.id).changes !== 1) throw new LobbyError('NO_ACTIVE_ROUND')
        const event = { kind: 'reveal_judgement' as const, verdict, prize }
        store.writeEvent(round.id, solver, event)
        return finish(state, round.id, solver, 'solution:correct', event)
      })
    },

    /** Server timer: the running turn reached its persisted deadline → next player. Returns the new revision, or null if nothing to do. */
    expire(gameId: string, roundId: string, endsAtMs: number): number | null {
      return withTransaction(db, () => {
        let current: ReturnType<typeof activeReveal>
        try {
          if (!sql.runningOf.get(gameId)) return null
          current = activeReveal(gameId, null)
        } catch (error) {
          // No active reveal round any more: nothing to expire. Anything else (unreadable round, database) is a real error.
          if (isLobbyError(error)) return null
          throw error
        }
        const { state, round } = current
        // Only the exact turn the timer was armed for, and only once its deadline passed.
        if (round.id !== roundId || round.reveal.phase !== 'player_turn' || round.timer.endsAtMs !== endsAtMs || clock.now() < endsAtMs) return null
        const playerId = round.currentPlayerId
        const result = store.advance(round.id, 'timeout')
        return finish(state, round.id, playerId, 'reveal:timeout', { kind: 'turn_end', reason: 'timeout', cycleComplete: result.cycleComplete })
      })
    },

    /** Running reveal turns (startup recovery of the server timers). */
    runningTurns(): Array<{ gameId: string; roundId: string; endsAt: number }> {
      return sql.running.all() as Array<{ gameId: string; roundId: string; endsAt: number }>
    },

    /** The running reveal turn of a game, if any (re-armed after every mutation). */
    runningTurn(gameId: string): { gameId: string; roundId: string; endsAt: number } | null {
      return (sql.runningOf.get(gameId) as { gameId: string; roundId: string; endsAt: number } | undefined) ?? null
    }
  }
}
