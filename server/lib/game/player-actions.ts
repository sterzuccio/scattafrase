import { authorizePlayerAction, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import type { GameMode } from '../../../shared/schemas/content.ts'
import { LobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { playerActionContext } from './snapshots.ts'
import type { GameStateReader } from './state.ts'

/**
 * Player action boundary and engine port. Every Player game
 * request is checked against the canonical server state (player state,
 * active round, turn, mode, engine phase and the action's preconditions).
 * The Classic engine implements the port: it runs the same
 * boundary and the state machine inside one transaction. Without an engine
 * for the mode an authorized request is answered `ENGINE_PENDING` and
 * changes nothing.
 */

/** Engine port implemented by the gameplay phases; returns the new revision. */
export type PlayerActionEngine = {
  player(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number
}

export type PlayerActionService = ReturnType<typeof createPlayerActionService>

/**
 * `engine` serves the wheel modes (Classic); `reveal` Reveal Rounds;
 * `flash` Flash and Flash Progressive and `timed` Timed. The mode only routes the request: each engine re-reads the
 * state in its own transaction and the revision guard rejects any change in
 * between.
 */
export function createPlayerActionService(options: {
  game: GameStateReader
  engine?: PlayerActionEngine
  reveal?: PlayerActionEngine
  flash?: PlayerActionEngine
  timed?: PlayerActionEngine
}) {
  const modeOf = (gameId: string): GameMode | null => {
    try {
      return options.game.load(gameId).round?.mode ?? null
    } catch {
      return null
    }
  }
  const routed = (mode: GameMode | null): PlayerActionEngine | undefined => {
    switch (mode) {
      case 'reveal_rounds':
        return options.reveal
      case 'flash':
      case 'flash_progressive':
        return options.flash
      case 'timed':
        return options.timed
      default:
        return options.engine
    }
  }
  return {
    request(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number {
      const engine = routed(modeOf(gameId))
      if (engine) return engine.player(gameId, playerId, expectedRevision, action, payload)
      const state = options.game.load(gameId)
      assertExpectedRevision(state.game.revision, expectedRevision)
      const context = playerActionContext(state, playerId)
      if (!context) throw new LobbyError('PLAYER_NOT_FOUND')
      const refusal = authorizePlayerAction(context, action, payload)
      if (refusal) throw new LobbyError(refusal)
      throw new LobbyError('ENGINE_PENDING')
    }
  }
}
