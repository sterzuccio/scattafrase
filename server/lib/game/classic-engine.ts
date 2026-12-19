import type { Clock } from '../../../shared/clock.ts'
import { BONUS_REGISTRY, type BonusRegistry } from '../../../shared/game/bonuses.ts'
import { resolveClassicAction, type ClassicAction, type ClassicOutcome } from '../../../shared/game/classic.ts'
import { authorizePlayerAction, modeHasWheel, toClassicAction, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import { nextTurnPlayer } from '../../../shared/game/rules.ts'
import type { RandomSource } from '../../../shared/random.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'
import { createEngineStore } from './engine-store.ts'
import { classicStateFor, playerActionContext } from './snapshots.ts'
import type { GameStateReader, GameStateRecord } from './state.ts'
import { createTurnStore } from './turns.ts'

/**
 * Classic engine service: runs the pure state machine
 * (`shared/game/classic.ts`) on the canonical state and persists the outcome
 * in ONE IMMEDIATE transaction: revision compare-and-set, scores, inventory,
 * bonus-sector award, reveals, used letters, turn state, next player, round
 * end, last event, audit. Any failure rolls everything back, so a grant never
 * exists without its sector consumption, a vowel debit never without its
 * reveal/turn transition, and a replayed request cannot apply twice (the
 * stale revision is refused; the realtime layer also dedupes `requestId`).
 *
 * Identity: the acting Player is the socket's session player; Host actions
 * (judgement, spoken Jolly number) act on the current player of the round.
 */

export type ClassicEngine = ReturnType<typeof createClassicEngine>

type RoundRow = { revealed_json: string; used_letters: string }

export function createClassicEngine(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; game: GameStateReader; registry?: BonusRegistry }) {
  const { db, clock, random, game } = options
  const registry = options.registry ?? BONUS_REGISTRY
  const now = () => new Date(clock.now()).toISOString()
  const engine = createEngineStore(db, clock)
  const turns = createTurnStore(db, clock)

  const sql = {
    bump: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    round: db.prepare('SELECT revealed_json, used_letters FROM rounds WHERE id = ?'),
    setReveal: db.prepare('UPDATE rounds SET revealed_json = ?, used_letters = ? WHERE id = ?'),
    setScores: db.prepare('UPDATE players SET round_score = ?, score = ? WHERE id = ? AND game_id = ?'),
    award: db.prepare('INSERT INTO round_bonus_awards (round_id, sector_id, bonus_type, player_id, awarded_at) VALUES (?, ?, ?, ?, ?)'),
    endRound: db.prepare("UPDATE rounds SET status = 'ended', ended_at = ?, winner_player_id = ? WHERE id = ? AND status = 'active'"),
    audit: db.prepare('INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
  }

  /** Persists one outcome for the acting player; returns the new revision. */
  const apply = (state: GameStateRecord, playerId: string, auditType: string, outcome: ClassicOutcome): number => {
    const round = state.round
    if (!round) throw new LobbyError('NO_ACTIVE_ROUND')
    const gameId = state.game.id

    sql.setScores.run(outcome.roundScore, outcome.score, playerId, gameId)
    for (const [type, delta] of Object.entries(outcome.bonusDelta)) {
      if (delta !== 0) engine.changeBonus(gameId, playerId, type, delta)
    }
    if (outcome.consumeSectorId) {
      // PRIMARY KEY (round_id, sector_id): an instance awards its bonus at most once per round.
      const sector = round.engine.wheel?.sectors.find((item) => item.id === outcome.consumeSectorId)
      if (!sector) throw new Error('awarded sector is not on the round wheel')
      sql.award.run(round.id, sector.id, sector.type, playerId, now())
    }
    if (outcome.reveal.length > 0 || outcome.useLetter) {
      const row = sql.round.get(round.id) as RoundRow
      const revealed = [...new Set([...(JSON.parse(row.revealed_json) as number[]), ...outcome.reveal])].sort((a, b) => a - b)
      const used = outcome.useLetter && !row.used_letters.includes(outcome.useLetter) ? row.used_letters + outcome.useLetter : row.used_letters
      sql.setReveal.run(JSON.stringify(revealed), used, round.id)
    }
    engine.writeTurn(round.id, outcome.turn)
    if (outcome.passTurn) {
      // A passing outcome with a single active player is still a pass: the next active player may be the same one.
      const players = state.players.map((player) => ({ id: player.id, active: player.status === 'active' }))
      turns.setCurrent(round.id, nextTurnPlayer(players, playerId))
    }
    if (outcome.endRound && sql.endRound.run(now(), playerId, round.id).changes !== 1) throw new LobbyError('NO_ACTIVE_ROUND')
    engine.writeEvent(round.id, playerId, outcome.event)
    // Audit: the engine event only (no solution text, no session data).
    sql.audit.run(newId(), gameId, round.id, playerId, auditType, JSON.stringify(outcome.event), now())
    if (sql.bump.run(gameId, state.game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return state.game.revision + 1
  }

  /** Resolves an engine action for `playerId` on a freshly read state (inside the transaction). */
  const resolve = (state: GameStateRecord, playerId: string, action: ClassicAction, auditType: string): number => {
    const classic = classicStateFor(state, playerId)
    if (!classic) throw new LobbyError('NO_ACTIVE_ROUND')
    const result = resolveClassicAction(classic, action, random, registry)
    if (!result.ok) throw new LobbyError(result.refusal)
    return apply(state, playerId, auditType, result.outcome)
  }

  /** Host-side action on the current player of an active Classic/HUL round. */
  const hostAction = (gameId: string, expectedRevision: number, action: ClassicAction, auditType: string): number =>
    withTransaction(db, () => {
      const state = game.load(gameId)
      assertExpectedRevision(state.game.revision, expectedRevision)
      const round = state.round
      if (state.game.status !== 'playing' || !round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
      if (!modeHasWheel(round.mode)) throw new LobbyError('ACTION_NOT_IN_MODE')
      if (!round.currentPlayerId) throw new LobbyError('NO_ACTIVE_PLAYERS')
      return resolve(state, round.currentPlayerId, action, auditType)
    })

  return {
    /**
     * Player request (port `PlayerActionEngine`): boundary and
     * engine in one transaction (wheel modes only: the other modes are
     * routed to their own engines).
     */
    player(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number {
      return withTransaction(db, () => {
        const state = game.load(gameId)
        assertExpectedRevision(state.game.revision, expectedRevision)
        const context = playerActionContext(state, playerId)
        if (!context) throw new LobbyError('PLAYER_NOT_FOUND')
        const refusal = authorizePlayerAction(context, action, payload)
        if (refusal) throw new LobbyError(refusal)
        if (!state.round || !modeHasWheel(state.round.mode)) throw new LobbyError('ENGINE_PENDING')
        if (action === 'phrase:skip') throw new LobbyError('ACTION_NOT_IN_MODE')
        return resolve(state, playerId, toClassicAction(action, payload), action)
      })
    },

    /** Host judgement of the spoken answer (`CORRETTA` / `ERRATA`). */
    judge(gameId: string, expectedRevision: number, verdict: 'correct' | 'wrong'): number {
      return hostAction(gameId, expectedRevision, { type: 'judge', verdict }, verdict === 'correct' ? 'solution:correct' : 'solution:wrong')
    },

    /** The Host confirms the tile number said aloud by the current player. */
    confirmJoker(gameId: string, expectedRevision: number, tile: number): number {
      return hostAction(gameId, expectedRevision, { type: 'joker_select', tile }, 'joker:confirm')
    }
  }
}
