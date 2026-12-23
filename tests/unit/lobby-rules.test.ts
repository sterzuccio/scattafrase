import { describe, expect, it } from 'vitest'
import { emptyAudienceSummaries } from '../../shared/game/pool'
import { LobbyError } from '../../server/lib/lobby/errors'
import { assertExpectedRevision, assertHostActionAllowed, isParticipant, playerStatusOf } from '../../server/lib/lobby/rules'
import type { LobbyState } from '../../server/lib/lobby/service'
import { toBoardSnapshot, toHostSnapshot, toPlayerSnapshot } from '../../server/lib/lobby/snapshots'

function codeOf(run: () => void): string | undefined {
  try {
    run()
  } catch (error) {
    if (error instanceof LobbyError) return error.code
    throw error
  }
  return undefined
}

describe('revision guard (stale-command model)', () => {
  it('accepts only the current revision', () => {
    expect(codeOf(() => assertExpectedRevision(4, 4))).toBeUndefined()
    expect(codeOf(() => assertExpectedRevision(4, 3))).toBe('STALE_REVISION')
    expect(codeOf(() => assertExpectedRevision(4, 5))).toBe('STALE_REVISION')
  })
})

describe('player lifecycle: active vs disabled vs eliminated', () => {
  it('derives the status from the persisted flags; eliminated wins', () => {
    expect(playerStatusOf({ active: 1, eliminated: 0 })).toBe('active')
    expect(playerStatusOf({ active: 0, eliminated: 0 })).toBe('disabled')
    expect(playerStatusOf({ active: 1, eliminated: 1 })).toBe('eliminated')
    expect(playerStatusOf({ active: 0, eliminated: 1 })).toBe('eliminated')
  })

  it('eliminated players are not participants; disabled ones are', () => {
    expect(isParticipant('active')).toBe(true)
    expect(isParticipant('disabled')).toBe(true)
    expect(isParticipant('eliminated')).toBe(false)
  })

  it('allows only meaningful Host transitions', () => {
    expect(codeOf(() => assertHostActionAllowed('player:disable', 'active'))).toBeUndefined()
    expect(codeOf(() => assertHostActionAllowed('player:disable', 'disabled'))).toBe('INVALID_STATE')
    expect(codeOf(() => assertHostActionAllowed('player:reactivate', 'disabled'))).toBeUndefined()
    expect(codeOf(() => assertHostActionAllowed('player:reactivate', 'active'))).toBe('INVALID_STATE')
    expect(codeOf(() => assertHostActionAllowed('player:rename', 'disabled'))).toBeUndefined()
    expect(codeOf(() => assertHostActionAllowed('player:eliminate', 'disabled'))).toBeUndefined()
    for (const action of ['player:rename', 'player:disable', 'player:reactivate', 'player:eliminate'] as const) {
      expect(codeOf(() => assertHostActionAllowed(action, 'eliminated'))).toBe('PLAYER_ELIMINATED')
    }
  })
})

describe('snapshot projection per role', () => {
  const state: LobbyState = {
    game: { id: 'game-1', code: 'ABCDEF', status: 'lobby', revision: 7 },
    players: [
      { id: 'p-1', username: 'Mario', status: 'active', connected: true, joinedAt: '2026-01-01T00:00:00.000Z', turnOrder: 1 },
      { id: 'p-2', username: 'Luigi', status: 'disabled', connected: false, joinedAt: '2026-01-01T00:00:01.000Z', turnOrder: 2 },
      { id: 'p-3', username: 'Wario', status: 'eliminated', connected: false, joinedAt: '2026-01-01T00:00:02.000Z', turnOrder: 3 }
    ]
  }
  // Server-only data that must never be projected.
  const polluted = { ...state, players: state.players.map((player) => ({ ...player, tokenHash: 'f'.repeat(64), sessionToken: 'secret-token' })) }

  it('Board: public data only, eliminated players hidden, no ids', () => {
    const snapshot = toBoardSnapshot(polluted, { joinUrl: 'http://192.168.1.50:3000/join?code=ABCDEF', hostConnected: true })
    expect(snapshot).toEqual({
      view: 'board',
      code: 'ABCDEF',
      status: 'lobby',
      revision: 7,
      joinUrl: 'http://192.168.1.50:3000/join?code=ABCDEF',
      hostConnected: true,
      players: [
        { username: 'Mario', connected: true, disabled: false },
        { username: 'Luigi', connected: false, disabled: true }
      ]
    })
  })

  it('Host: management data for every player, including eliminated, without secrets', () => {
    const snapshot = toHostSnapshot(polluted, {
      joinUrl: 'j',
      joinUrlSource: 'lan',
      boardUrl: 'b',
      settings: { vowelCost: 500, showHints: false },
      catalog: { origin: 'none', sources: [], audiences: emptyAudienceSummaries(), wheels: [] },
      undo: { available: false, label: null }
    })
    expect(snapshot.players.map((player) => [player.id, player.status, player.connected])).toEqual([
      ['p-1', 'active', true],
      ['p-2', 'disabled', false],
      ['p-3', 'eliminated', false]
    ])
    expect(Object.keys(snapshot.players[0] ?? {}).sort()).toEqual(['connected', 'id', 'joinedAt', 'status', 'username'])
    expect(JSON.stringify(snapshot)).not.toMatch(/secret|ffff/)
  })

  it('Player: own identity and public roster, no other ids', () => {
    const snapshot = toPlayerSnapshot(polluted, 'p-2')
    expect(snapshot).toEqual({
      view: 'player',
      gameId: 'game-1',
      code: 'ABCDEF',
      status: 'lobby',
      revision: 7,
      me: { username: 'Luigi', status: 'disabled' },
      roster: [
        { username: 'Mario', connected: true, disabled: false, isMe: false },
        { username: 'Luigi', connected: false, disabled: true, isMe: true }
      ]
    })
    expect(JSON.stringify(snapshot)).not.toMatch(/p-1|p-3|secret|ffff/)
  })

  it('Player: an eliminated player only learns its own status', () => {
    expect(toPlayerSnapshot(state, 'p-3')).toMatchObject({ me: { username: 'Wario', status: 'eliminated' }, roster: [] })
  })

  it('Player: unknown player ids get no snapshot', () => {
    expect(toPlayerSnapshot(state, 'nope')).toBeNull()
  })
})
