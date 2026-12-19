import { describe, expect, it } from 'vitest'
import { formatPoints, modeHasVowelPurchase, modeShowsUsedLetters } from '../../shared/game/contract'
import { indexesOfLetters } from '../../shared/game/phrase'
import { GAME_MODES } from '../../shared/schemas/content'
import { toBoardGameSnapshot } from '../../server/lib/game/snapshots'
import type { GameStateRecord, RoundRecord } from '../../server/lib/game/state'
import { engineRecord } from '../support/engine-fixtures'

const PHRASE = 'RITORNO AL FUTURO'
const NO_BONUSES = { joker: 0, shield: 0, free_vowel: 0, double: 0 }
const NOW = 1_700_000_000_000

function round(overrides: Partial<RoundRecord> = {}): RoundRecord {
  return {
    id: 'round-1',
    ordinal: 1,
    mode: 'classic',
    status: 'active',
    phraseId: 'it-easy-000123',
      language: 'it',
    phraseText: PHRASE,
    category: 'Cinema e film',
    hints: [
      { id: 'h1', text: 'Un viaggio nel tempo cambia il destino dei protagonisti.', enabled: true },
      { id: 'h2', text: 'Una DeLorean molto famosa.', enabled: true }
    ],
    selectedHintId: 'h1',
    currentPlayerId: 'p2',
    revealed: indexesOfLetters(PHRASE, ['O', 'R']),
    usedLetters: ['O', 'R', 'S'],
    timer: { durationMs: 20_000, endsAtMs: NOW + 15_000, remainingMs: null },
    engine: engineRecord(),
    reveal: null,
    flash: null,
    timed: null,
    ...overrides
  }
}

function state(overrides: { round?: RoundRecord | null; showHints?: boolean; vowelCost?: number } = {}): GameStateRecord {
  return {
    game: {
      id: 'game-1',
      code: 'ABCDEF',
      status: 'playing',
      revision: 7,
      vowelCost: overrides.vowelCost ?? 500,
      showHints: overrides.showHints ?? true,
      plannedRounds: 3,
      roundsPlayed: 1
    },
    players: [
      { id: 'p1', username: 'Stefano', status: 'active', connected: true, score: 3450, roundScore: 2450, turnOrder: 1, joinedAt: '2026-10-07T10:01:00.000Z', bonuses: NO_BONUSES },
      { id: 'p2', username: 'Marco', status: 'active', connected: false, score: 1200, roundScore: 1200, turnOrder: 2, joinedAt: '2026-10-07T10:02:00.000Z', bonuses: NO_BONUSES },
      { id: 'p3', username: 'Giulia', status: 'disabled', connected: true, score: 900, roundScore: 900, turnOrder: 3, joinedAt: '2026-10-07T10:03:00.000Z', bonuses: NO_BONUSES },
      { id: 'p4', username: 'Luca', status: 'eliminated', connected: false, score: 0, roundScore: 0, turnOrder: 4, joinedAt: '2026-10-07T10:04:00.000Z', bonuses: NO_BONUSES }
    ],
    round: overrides.round === undefined ? round() : overrides.round
  }
}

const board = (record: GameStateRecord) => toBoardGameSnapshot(record, { hostConnected: true, nowMs: NOW })

describe('Board game snapshot', () => {
  it('never contains the solution, the hint list, ids or hidden letters', () => {
    const snapshot = board(state())
    const json = JSON.stringify(snapshot)
    expect(json).not.toContain(PHRASE)
    for (const word of ['RITORNO', 'FUTURO']) expect(json).not.toContain(word)
    for (const hidden of ['I', 'T', 'N', 'A', 'L', 'F', 'U']) expect(json).not.toContain(`"letter":"${hidden}"`)
    expect(json).not.toContain('Una DeLorean')
    for (const id of ['game-1', 'round-1', 'p1', 'p2', 'it-easy-000123', 'h1']) expect(json).not.toContain(`"${id}"`)
    expect(snapshot.round?.phrase.revealedCount).toBe(6)
  })

  it('projects the round header, turn, timer, scores and vowel cost', () => {
    const snapshot = board(state())
    expect(snapshot).toMatchObject({ view: 'board', status: 'playing', code: 'ABCDEF', revision: 7, serverNow: NOW, hostConnected: true })
    expect(snapshot.round).toMatchObject({
      ordinal: 1,
      plannedRounds: 3,
      mode: 'classic',
      status: 'active',
      category: 'Cinema e film',
      usedLetters: ['O', 'R', 'S'],
      currentTurn: 'Marco',
      timer: { status: 'running', durationMs: 20_000, remainingMs: 15_000, endsAt: NOW + 15_000 },
      hint: { enabled: true, text: 'Un viaggio nel tempo cambia il destino dei protagonisti.' },
      vowelCost: 500
    })
    expect(snapshot.players).toEqual([
      { username: 'Stefano', roundScore: 2450, score: 3450, connected: true, disabled: false, isCurrentTurn: false },
      { username: 'Marco', roundScore: 1200, score: 1200, connected: false, disabled: false, isCurrentTurn: true },
      { username: 'Giulia', roundScore: 900, score: 900, connected: true, disabled: true, isCurrentTurn: false }
    ])
  })

  it('hint OFF hides the hint text even when one is selected; ON without selection shows none', () => {
    expect(board(state({ showHints: false })).round?.hint).toEqual({ enabled: false, text: null })
    expect(JSON.stringify(board(state({ showHints: false })))).not.toContain('Un viaggio')
    expect(board(state({ round: round({ selectedHintId: null }) })).round?.hint).toEqual({ enabled: true, text: null })
    expect(board(state({ round: round({ selectedHintId: 'missing' }) })).round?.hint).toEqual({ enabled: true, text: null })
    const disabled = round({ hints: [{ id: 'h1', text: 'Suggerimento disattivato', enabled: false }] })
    expect(board(state({ round: disabled })).round?.hint).toEqual({ enabled: true, text: null })
  })

  it('hides used letters in Hidden Used Letters and the vowel cost where vowels are not bought', () => {
    expect(board(state({ round: round({ mode: 'hidden_used_letters' }) })).round).toMatchObject({ usedLetters: null, vowelCost: 500 })
    expect(board(state({ round: round({ mode: 'reveal_rounds' }) })).round).toMatchObject({ usedLetters: ['O', 'R', 'S'], vowelCost: null })
    expect(board(state({ vowelCost: 750 })).round?.vowelCost).toBe(750)
  })

  it('has no current turn for an eliminated player or an ended round', () => {
    expect(board(state({ round: round({ currentPlayerId: 'p4' }) })).round?.currentTurn).toBeNull()
    const ended = board(state({ round: round({ status: 'ended' }) }))
    expect(ended.round?.currentTurn).toBeNull()
    expect(ended.players.some((player) => player.isCurrentTurn)).toBe(false)
  })

  it('represents the time between rounds and rounds without a timer', () => {
    const between = board(state({ round: null }))
    expect(between.round).toBeNull()
    expect(between.players).toHaveLength(3)
    expect(board(state({ round: round({ timer: { durationMs: null, endsAtMs: null, remainingMs: null } }) })).round?.timer).toBeNull()
  })
})

describe('mode presentation rules', () => {
  it('vowel purchase only in Classic and Hidden Used Letters; used letters hidden only there', () => {
    expect(GAME_MODES.filter(modeHasVowelPurchase)).toEqual(['classic', 'hidden_used_letters'])
    expect(GAME_MODES.filter((mode) => !modeShowsUsedLetters(mode))).toEqual(['hidden_used_letters'])
  })

  it('formats amounts with Italian grouping', () => {
    expect(formatPoints(500)).toBe('500')
    expect(formatPoints(2450)).toBe('2.450')
    expect(formatPoints(12000)).toBe('12.000')
    expect(formatPoints(-500)).toBe('-500')
  })
})
