import { describe, expect, it } from 'vitest'
import { BONUS_REGISTRY } from '../../shared/game/bonuses'
import {
  PlayerIntentSchemas,
  authorizePlayerAction,
  playerAvailability,
  playerViewState,
  type PlayerActionContext
} from '../../shared/game/player'
import { toPlayerGameSnapshot } from '../../server/lib/game/snapshots'
import type { GameStateRecord } from '../../server/lib/game/state'
import { indexesOfLetters } from '../../shared/game/phrase'
import type { GameMode } from '../../shared/schemas/content'
import { classicState, engineRecord } from '../support/engine-fixtures'

type Overrides = { playerStatus?: PlayerActionContext['playerStatus']; roundScore?: number; freeVowels?: number }
type RoundOverrides = { status?: 'active' | 'ended'; mode?: GameMode; currentPlayerId?: string | null; usedLetters?: string[] }

/** Boundary context: player state, round, and the engine view of a Classic/HUL round. */
const context = (overrides: Overrides = {}, round: RoundOverrides | null = {}): PlayerActionContext => {
  const mode = round?.mode ?? 'classic'
  const wheelMode = mode === 'classic' || mode === 'hidden_used_letters'
  return {
    playerStatus: overrides.playerStatus ?? 'active',
    playerId: 'me',
    round: round === null ? null : { status: round.status ?? 'active', mode, currentPlayerId: round.currentPlayerId === undefined ? 'me' : round.currentPlayerId },
    classic:
      round === null || !wheelMode
        ? null
        : classicState({
            mode: mode as 'classic' | 'hidden_used_letters',
            usedLetters: round.usedLetters ?? [],
            player: { roundScore: overrides.roundScore ?? 0, bonuses: { free_vowel: overrides.freeVowels ?? 0 } }
          })
  }
}

describe('Player action boundary (server-side authorization)', () => {
  it('refuses every action out of turn, without a round, or for a disabled/eliminated player', () => {
    for (const action of ['wheel:spin-request', 'letter:call', 'vowel:purchase', 'solution:attempt'] as const) {
      expect(authorizePlayerAction(context({}, { currentPlayerId: 'other' }), action, { letter: 'A' })).toBe('NOT_YOUR_TURN')
      expect(authorizePlayerAction(context({}, null), action)).toBe('NO_ACTIVE_ROUND')
      expect(authorizePlayerAction(context({}, { status: 'ended' }), action)).toBe('NO_ACTIVE_ROUND')
      expect(authorizePlayerAction(context({ playerStatus: 'disabled' }), action)).toBe('PLAYER_DISABLED')
      expect(authorizePlayerAction(context({ playerStatus: 'eliminated' }), action)).toBe('PLAYER_ELIMINATED')
    }
  })

  it('in turn: spin and answer pass to the engine; a consonant needs a spin first', () => {
    expect(authorizePlayerAction(context(), 'wheel:spin-request')).toBeNull()
    expect(authorizePlayerAction(context(), 'solution:attempt')).toBeNull()
    expect(authorizePlayerAction(context(), 'letter:call', { letter: 'R' })).toBe('SPIN_REQUIRED')
  })

  it('applies the canonical vowel rules (499 vs 500, free vowel, used vowel)', () => {
    expect(authorizePlayerAction(context({ roundScore: 499 }), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toBe('INSUFFICIENT_CREDIT')
    expect(authorizePlayerAction(context({ roundScore: 500 }), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toBeNull()
    expect(authorizePlayerAction(context({ roundScore: 0 }), 'vowel:purchase', { letter: 'A', useFreeVowel: true })).toBe('NO_FREE_VOWEL')
    expect(authorizePlayerAction(context({ roundScore: 0, freeVowels: 1 }), 'vowel:purchase', { letter: 'A', useFreeVowel: true })).toBeNull()
    expect(authorizePlayerAction(context({ roundScore: 900 }, { usedLetters: ['A'] }), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toBe('LETTER_ALREADY_USED')
    // Hidden Used Letters: the repeated-letter reaction is the round's setting (default perdi_turno: paid, no reveal, turn passes).
    expect(authorizePlayerAction(context({ roundScore: 900 }, { mode: 'hidden_used_letters', usedLetters: ['A'] }), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toBeNull()
  })

  it('allows only the answer in modes without the wheel', () => {
    for (const mode of ['reveal_rounds', 'flash', 'flash_progressive', 'timed'] as const) {
      expect(authorizePlayerAction(context({}, { mode }), 'wheel:spin-request')).toBe('ACTION_NOT_IN_MODE')
      expect(authorizePlayerAction(context({ roundScore: 900 }, { mode }), 'vowel:purchase', { letter: 'E', useFreeVowel: false })).toBe('ACTION_NOT_IN_MODE')
      expect(authorizePlayerAction(context({}, { mode }), 'solution:attempt')).toBeNull()
    }
  })

  it('validates request payloads strictly', () => {
    const envelope = (payload: unknown) => ({ gameId: 'g', requestId: 'request-123', expectedRevision: 1, payload })
    expect(PlayerIntentSchemas['letter:call'].safeParse(envelope({ letter: 'R' })).success).toBe(true)
    for (const letter of ['A', 'r', 'RR', '1', 'É']) expect(PlayerIntentSchemas['letter:call'].safeParse(envelope({ letter })).success).toBe(false)
    expect(PlayerIntentSchemas['vowel:purchase'].safeParse(envelope({ letter: 'E', useFreeVowel: false })).success).toBe(true)
    expect(PlayerIntentSchemas['vowel:purchase'].safeParse(envelope({ letter: 'B', useFreeVowel: false })).success).toBe(false)
    expect(PlayerIntentSchemas['wheel:spin-request'].safeParse(envelope({ sector: 3 })).success).toBe(false)
  })
})

describe('Player availability and view state', () => {
  it('maps the vowel credit states: affordable, unaffordable, free, unavailable', () => {
    expect(playerAvailability(context({ roundScore: 500 })).vowel).toMatchObject({ state: 'affordable', allowed: true, cost: 500 })
    expect(playerAvailability(context({ roundScore: 300 })).vowel).toMatchObject({ state: 'unaffordable', allowed: false, reason: 'INSUFFICIENT_CREDIT' })
    expect(playerAvailability(context({ roundScore: 0, freeVowels: 2 })).vowel).toMatchObject({ state: 'free', allowed: true, freeVowels: 2 })
    expect(playerAvailability(context({ roundScore: 900 }, { currentPlayerId: 'other' })).vowel).toMatchObject({ state: 'unavailable', reason: 'NOT_YOUR_TURN' })
    expect(playerAvailability(context({ roundScore: 900 }, { mode: 'reveal_rounds' })).vowel).toMatchObject({ state: 'unavailable', cost: null })
    expect(playerAvailability(context({ roundScore: 900 }, { usedLetters: ['A', 'E', 'I', 'O', 'U'] })).vowel).toMatchObject({ state: 'unavailable', reason: 'LETTER_ALREADY_USED' })
    expect(playerAvailability(context({ roundScore: 900 }, { usedLetters: ['A', 'R'] })).vowel.usedVowels).toEqual(['A'])
    expect(playerAvailability(context({ roundScore: 900 }, { mode: 'hidden_used_letters', usedLetters: ['A'] })).vowel.usedVowels).toEqual([])
  })

  it('summarizes spin/consonant/answer availability', () => {
    expect(playerAvailability(context())).toMatchObject({
      spin: { allowed: true, reason: null },
      consonant: { allowed: false, reason: 'SPIN_REQUIRED' },
      solve: { allowed: true, reason: null }
    })
    expect(playerAvailability(context({}, { currentPlayerId: 'x' })).spin).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })
  })

  it('derives the Player screen state', () => {
    expect(playerViewState(context())).toBe('my_turn')
    expect(playerViewState(context({}, { currentPlayerId: 'x' }))).toBe('waiting')
    expect(playerViewState(context({ playerStatus: 'disabled' }))).toBe('disabled')
    expect(playerViewState(context({}, null))).toBe('between_rounds')
    expect(playerViewState(context({}, { status: 'ended' }))).toBe('round_ended')
  })
})

describe('Player game snapshot', () => {
  const PHRASE = 'RITORNO AL FUTURO'
  const bonuses = (free = 0) => ({ joker: 0, shield: 1, free_vowel: free, double: 0 })
  const state = (showHints = true): GameStateRecord => ({
    game: { id: 'game-1', code: 'ABCDEF', status: 'playing', revision: 4, vowelCost: 500, showHints, plannedRounds: null, roundsPlayed: 1 },
    players: [
      { id: 'p1', username: 'Stefano', status: 'active', connected: true, score: 100, roundScore: 600, turnOrder: 1, joinedAt: 't1', bonuses: bonuses(1) },
      { id: 'p2', username: 'Marco', status: 'active', connected: true, score: 0, roundScore: 0, turnOrder: 2, joinedAt: 't2', bonuses: bonuses() },
      { id: 'p3', username: 'Luca', status: 'eliminated', connected: false, score: 0, roundScore: 0, turnOrder: 3, joinedAt: 't3', bonuses: bonuses() }
    ],
    round: {
      id: 'round-1',
      ordinal: 1,
      mode: 'classic',
      status: 'active',
      phraseId: 'it-easy-1',
      language: 'it',
      phraseText: PHRASE,
      category: 'Cinema',
      hints: [
        { id: 'h1', text: 'Viaggio nel tempo.', enabled: true },
        { id: 'h2', text: 'Segreto.', enabled: true }
      ],
      selectedHintId: 'h1',
      currentPlayerId: 'p2',
      revealed: indexesOfLetters(PHRASE, ['O']),
      usedLetters: ['O'],
      timer: { durationMs: null, endsAtMs: null, remainingMs: null },
      engine: engineRecord(),
      reveal: null,
      flash: null,
      timed: null
    }
  })

  it('never contains the solution, the hint list, ids or other players\' private data', () => {
    const snapshot = toPlayerGameSnapshot(state(), 'p1', { nowMs: 1 })
    const json = JSON.stringify(snapshot)
    for (const secret of [PHRASE, 'RITORNO', 'FUTURO', 'Segreto.', 'round-1', 'it-easy-1', '"p1"', '"p2"', '"p3"']) expect(json).not.toContain(secret)
    expect(snapshot?.round?.phrase.revealedCount).toBe(3)
    expect(snapshot?.round?.hint).toEqual({ enabled: true, text: 'Viaggio nel tempo.' })
    expect(toPlayerGameSnapshot(state(false), 'p1', { nowMs: 1 })?.round?.hint).toEqual({ enabled: false, text: null })
  })

  it('projects own state, inventory, availability and the public roster', () => {
    const snapshot = toPlayerGameSnapshot(state(), 'p1', { nowMs: 1 })
    expect(snapshot?.me).toMatchObject({ username: 'Stefano', status: 'active', score: 100, roundScore: 600, state: 'waiting' })
    expect(snapshot?.me.inventory.map((bonus) => [bonus.type, bonus.quantity, bonus.available])).toEqual([
      ['joker', 0, false],
      ['shield', 1, true],
      ['free_vowel', 1, true],
      ['double', 0, false]
    ])
    // Built from the registry, not from a fixed list.
    expect(snapshot?.me.inventory.map((bonus) => bonus.type)).toEqual(BONUS_REGISTRY.definitions.map((definition) => definition.id))
    expect(snapshot?.actions.spin).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })
    expect(snapshot?.roster.map((entry) => [entry.username, entry.isCurrentTurn, entry.isMe])).toEqual([
      ['Stefano', false, true],
      ['Marco', true, false]
    ])
    const marco = toPlayerGameSnapshot(state(), 'p2', { nowMs: 1 })
    expect(marco?.me.state).toBe('my_turn')
    expect(marco?.actions.vowel).toMatchObject({ state: 'unaffordable' })
    expect(toPlayerGameSnapshot(state(), 'p3', { nowMs: 1 })).toBeNull()
    expect(toPlayerGameSnapshot(state(), 'nobody', { nowMs: 1 })).toBeNull()
  })
})
