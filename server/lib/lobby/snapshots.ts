import type { HostCatalog, HostSettings, UndoView } from '../../../shared/game/contract.ts'
import type { BoardLobbySnapshot, HostLobbySnapshot, PlayerLobbySnapshot } from '../../../shared/lobby/contract.ts'
import { isParticipant } from './rules.ts'
import type { LobbyState } from './service.ts'

/**
 * Role projections of the canonical lobby state. Explicit field-by-field
 * mapping: nothing is spread from server records, so session tokens, hashes or
 * future private fields cannot leak into a snapshot by accident.
 */

/** Board lobby projection; in-game Boards receive `toBoardGameSnapshot` instead. */
export function toBoardSnapshot(state: LobbyState, context: { joinUrl: string; hostConnected: boolean }): BoardLobbySnapshot {
  return {
    view: 'board',
    code: state.game.code,
    status: 'lobby',
    revision: state.game.revision,
    joinUrl: context.joinUrl,
    hostConnected: context.hostConnected,
    players: state.players
      .filter((player) => isParticipant(player.status))
      .map((player) => ({ username: player.username, connected: player.connected, disabled: player.status === 'disabled' }))
  }
}

export function toHostSnapshot(
  state: LobbyState,
  context: {
    joinUrl: string
    joinUrlSource: HostLobbySnapshot['joinUrlSource']
    boardUrl: string
    settings: HostSettings
    catalog: HostCatalog
    undo: UndoView
  }
): HostLobbySnapshot {
  return {
    view: 'host',
    gameId: state.game.id,
    code: state.game.code,
    status: state.game.status,
    revision: state.game.revision,
    joinUrl: context.joinUrl,
    joinUrlSource: context.joinUrlSource,
    boardUrl: context.boardUrl,
    players: state.players.map((player) => ({
      id: player.id,
      username: player.username,
      connected: player.connected,
      status: player.status,
      joinedAt: player.joinedAt
    })),
    settings: { vowelCost: context.settings.vowelCost, showHints: context.settings.showHints },
    catalog: context.catalog,
    undo: { available: context.undo.available, label: context.undo.label }
  }
}

/** Null when the player is not part of this game. */
export function toPlayerSnapshot(state: LobbyState, playerId: string): PlayerLobbySnapshot | null {
  const me = state.players.find((player) => player.id === playerId)
  if (!me) return null
  const roster =
    me.status === 'eliminated'
      ? []
      : state.players
          .filter((player) => isParticipant(player.status))
          .map((player) => ({
            username: player.username,
            connected: player.connected,
            disabled: player.status === 'disabled',
            isMe: player.id === playerId
          }))
  return {
    view: 'player',
    gameId: state.game.id,
    code: state.game.code,
    status: state.game.status,
    revision: state.game.revision,
    me: { username: me.username, status: me.status },
    roster
  }
}
