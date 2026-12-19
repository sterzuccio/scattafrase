import { describe, expect, it } from 'vitest'
import { BONUS_REGISTRY } from '../../shared/game/bonuses'
import {
  DEFAULT_DUPLICATE_RULE,
  IDLE_TURN,
  allLettersRevealed,
  classicRefusal,
  discardTurn,
  hiddenConsonantCount,
  resolveClassicAction,
  type ClassicAction,
  type ClassicOutcome,
  type ClassicRefusal,
  type ClassicState,
  type ClassicTurn
} from '../../shared/game/classic'
import { hiddenLetterIndexes, jokerTileNumbers, letterBase, letterKind, maskPhrase, normalizePhraseText, phraseCells } from '../../shared/game/phrase'
import { authorizePlayerAction, playerAvailability, type PlayerActionContext } from '../../shared/game/player'
import { nextTurnPlayer } from '../../shared/game/rules'
import { eligibleSectors } from '../../shared/game/wheel'
import type { RandomSource } from '../../shared/random'
import { classicState, pick, scriptedRandom, wheel } from '../support/engine-fixtures'

/**
 * Classic engine state machine and Hidden Used Letters.
 * Pure rules: every non-spin action is resolved with a RandomSource that
 * throws, proving that only the spin draws.
 */

type StateOverrides = Parameters<typeof classicState>[0]

// Default fixture phrase: R0 I1 T2 O3 R4 N5 O6 · A8 L9 · F11 U12 T13 U14 R15 O16
const CONSONANT_TILES = [0, 2, 4, 5, 9, 11, 13, 15]
const VOWEL_TILES = [1, 3, 6, 8, 12, 14, 16]
const ALL_TILES = [...CONSONANT_TILES, ...VOWEL_TILES]

/** Every canonical sector type (STANDARD_WHEEL lacks jackpot, bankrupt_total, shield and double). */
const FULL_WHEEL = wheel([
  { id: 'm500', type: 'money', value: 500 },
  { id: 'jp', type: 'jackpot', value: 5000 },
  { id: 'br', type: 'bankrupt_round' },
  { id: 'bt', type: 'bankrupt_total' },
  { id: 'lt', type: 'lose_turn' },
  { id: 'jk', type: 'joker' },
  { id: 'sh', type: 'shield' },
  { id: 'fv', type: 'free_vowel' },
  { id: 'x2', type: 'double' }
])
const ALL_ACTIVE = { activeBonusTypes: ['joker', 'shield', 'free_vowel', 'double'], consumedSectorIds: [] }
const full = (overrides: StateOverrides = {}) => classicState({ wheel: FULL_WHEEL, availability: ALL_ACTIVE, ...overrides })

const NEVER: RandomSource = {
  next() {
    throw new Error('unexpected random draw')
  }
}

const pendingTurn = (value = 500, doubled = false): ClassicTurn => ({
  phase: 'awaiting_consonant',
  doubleArmed: false,
  pendingSpin: { sectorId: 's2', sectorIndex: 1, type: 'money', value, doubled }
})
const ARMED: ClassicTurn = { phase: 'awaiting_action', doubleArmed: true, pendingSpin: null }
const JUDGEMENT: ClassicTurn = { phase: 'awaiting_judgement', doubleArmed: false, pendingSpin: null }
const JOKER_SELECTION: ClassicTurn = { phase: 'joker_select_tile', doubleArmed: false, pendingSpin: null }
const ENDED: ClassicTurn = { phase: 'round_ended', doubleArmed: false, pendingSpin: null }

const EVERY_ACTION: ClassicAction[] = [
  { type: 'spin' },
  { type: 'consonant', letter: 'B' },
  { type: 'vowel', letter: 'A', useFreeVowel: false },
  { type: 'solve' },
  { type: 'joker_activate' },
  { type: 'joker_cancel' },
  { type: 'joker_select', tile: 1 },
  { type: 'double_arm' }
]

function run(state: ClassicState, action: ClassicAction, random: RandomSource = NEVER): ClassicOutcome {
  const result = resolveClassicAction(state, action, random)
  if (!result.ok) throw new Error(`unexpected refusal ${result.refusal}`)
  return result.outcome
}

/** Availability check; when it refuses, the resolver refuses identically (no draw, no outcome). */
function refusalOf(state: ClassicState, action: ClassicAction): ClassicRefusal | null {
  const refusal = classicRefusal(state, action)
  if (refusal) expect(resolveClassicAction(state, action, NEVER)).toEqual({ ok: false, refusal })
  return refusal
}

function spinTo(state: ClassicState, sectorId: string): ClassicOutcome {
  if (!state.wheel) throw new Error('no wheel')
  const eligible = eligibleSectors(state.wheel, state.availability)
  const position = eligible.findIndex((sector) => sector.id === sectorId)
  if (position < 0) throw new Error(`sector ${sectorId} is not eligible`)
  return run(state, { type: 'spin' }, scriptedRandom(pick(position, eligible.length)))
}

/** Applies an outcome as the server would for a single-player round (a passed turn comes back to the same player). */
function apply(state: ClassicState, outcome: ClassicOutcome): ClassicState {
  const bonuses: Record<string, number> = { ...state.player.bonuses }
  for (const [id, delta] of Object.entries(outcome.bonusDelta)) bonuses[id] = (bonuses[id] ?? 0) + delta
  return {
    ...state,
    revealed: [...state.revealed, ...outcome.reveal],
    usedLetters: outcome.useLetter ? [...state.usedLetters, outcome.useLetter] : state.usedLetters,
    turn: outcome.turn,
    availability: outcome.consumeSectorId
      ? { ...state.availability, consumedSectorIds: [...state.availability.consumedSectorIds, outcome.consumeSectorId] }
      : state.availability,
    player: { roundScore: outcome.roundScore, score: outcome.score, bonuses }
  }
}

describe('Wheel spin outcomes', () => {
  it('money → awaiting_consonant with the pending spin; nothing else changes, same player', () => {
    const outcome = spinTo(classicState({ player: { roundScore: 200, score: 900 } }), 's2')
    expect(outcome).toMatchObject({ passTurn: false, roundScore: 200, score: 900, bonusDelta: {}, consumeSectorId: null, endRound: false, reveal: [], useLetter: null })
    expect(outcome.turn).toEqual({ phase: 'awaiting_consonant', doubleArmed: false, pendingSpin: { sectorId: 's2', sectorIndex: 1, type: 'money', value: 500, doubled: false } })
    expect(outcome.event).toEqual({ kind: 'spin', sectorId: 's2', sectorIndex: 1, sectorType: 'money', value: 500, outcome: 'consonant_pending', doubled: false, doubleDisarmed: false })
  })

  it('jackpot: pending with the segment value, gain = value × occurrences, no accumulation', () => {
    const spun = apply(full(), spinTo(full(), 'jp'))
    expect(spun.turn.pendingSpin).toEqual({ sectorId: 'jp', sectorIndex: 1, type: 'jackpot', value: 5000, doubled: false })
    const hit = run(spun, { type: 'consonant', letter: 'R' })
    expect(hit).toMatchObject({ roundScore: 15000, passTurn: false, reveal: [0, 4, 15] })
    expect(hit.event).toMatchObject({ kind: 'consonant', letter: 'R', count: 3, gain: 15000, outcome: 'hit' })
    expect(spinTo(apply(spun, hit), 'jp').turn.pendingSpin?.value).toBe(5000)
  })

  it.each([
    { sector: 'br', shield: 0, roundScore: 0, score: 2000, bonusDelta: {}, outcome: 'bankrupt' },
    { sector: 'br', shield: 2, roundScore: 800, score: 2000, bonusDelta: { shield: -1 }, outcome: 'shielded' },
    { sector: 'bt', shield: 0, roundScore: 0, score: 0, bonusDelta: {}, outcome: 'bankrupt' },
    { sector: 'bt', shield: 1, roundScore: 800, score: 2000, bonusDelta: { shield: -1 }, outcome: 'shielded' }
  ])('$sector with $shield Shield(s) → $outcome, inventory otherwise unchanged, the turn passes', ({ sector, shield, roundScore, score, bonusDelta, outcome }) => {
    const state = full({ player: { roundScore: 800, score: 2000, bonuses: { shield, joker: 1, double: 1, free_vowel: 1 } } })
    const result = spinTo(state, sector)
    expect(result).toMatchObject({ passTurn: true, turn: IDLE_TURN, roundScore, score, reveal: [], useLetter: null, consumeSectorId: null, endRound: false })
    expect(result.bonusDelta).toEqual(bonusDelta)
    expect(result.event).toMatchObject({ kind: 'spin', sectorId: sector, outcome })
  })

  it('lose_turn: the turn passes, no score change, the Shield does not apply', () => {
    const result = spinTo(full({ player: { roundScore: 800, score: 2000, bonuses: { shield: 1 } } }), 'lt')
    expect(result).toMatchObject({ passTurn: true, turn: IDLE_TURN, roundScore: 800, score: 2000, bonusDelta: {}, consumeSectorId: null })
    expect(result.event).toMatchObject({ outcome: 'lose_turn' })
  })

  it.each([
    ['jk', 'joker'],
    ['sh', 'shield'],
    ['fv', 'free_vowel'],
    ['x2', 'double']
  ])('admitted bonus sector %s: +1 %s, instance consumed, no consonant, same player', (sectorId, type) => {
    const state = full({ player: { roundScore: 300, bonuses: { [type]: 7 } } })
    const result = spinTo(state, sectorId)
    expect(result).toMatchObject({ passTurn: false, roundScore: 300, consumeSectorId: sectorId, reveal: [], useLetter: null })
    expect(result.bonusDelta).toEqual({ [type]: 1 })
    expect(result.turn).toEqual({ phase: 'awaiting_action', doubleArmed: false, pendingSpin: null })
    expect(result.event).toMatchObject({ outcome: 'bonus_awarded', sectorType: type })
    const after = apply(state, result)
    expect(after.player.bonuses[type]).toBe(8)
    expect(eligibleSectors(FULL_WHEEL, after.availability).map((sector) => sector.id)).not.toContain(sectorId)
  })
})

describe('Consonant calls', () => {
  it.each([
    ['N', [5], 500],
    ['T', [2, 13], 1000],
    ['R', [0, 4, 15], 1500]
  ])('hit %s: reveals %o, gain %i, letter used, same player', (letter, reveal, gain) => {
    const outcome = run(classicState({ turn: pendingTurn(500), player: { roundScore: 100 } }), { type: 'consonant', letter })
    expect(outcome).toMatchObject({ passTurn: false, turn: IDLE_TURN, reveal, useLetter: letter, roundScore: 100 + gain, score: 0, bonusDelta: {}, endRound: false })
    expect(outcome.event).toEqual({ kind: 'consonant', letter, count: reveal.length, gain, doubled: false, outcome: 'hit' })
  })

  it('miss: the turn passes, letter recorded as used, no gain', () => {
    const outcome = run(classicState({ turn: pendingTurn(500), player: { roundScore: 100 } }), { type: 'consonant', letter: 'B' })
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, reveal: [], useLetter: 'B', roundScore: 100, bonusDelta: {} })
    expect(outcome.event).toMatchObject({ count: 0, gain: 0, outcome: 'miss' })
  })

  it.each([
    ['R', [0, 4, 15]],
    ['B', []]
  ])('Classic duplicate %s with a pending spin: 0 €, spin consumed, turn passes, no debit', (letter, revealed) => {
    const state = classicState({ turn: pendingTurn(1000), revealed, usedLetters: [letter], player: { roundScore: 800, score: 50 } })
    expect(refusalOf(state, { type: 'consonant', letter })).toBeNull()
    const outcome = run(state, { type: 'consonant', letter })
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, reveal: [], useLetter: null, roundScore: 800, score: 50, bonusDelta: {} })
    expect(outcome.event).toEqual({ kind: 'consonant', letter, count: 0, gain: 0, doubled: false, outcome: 'duplicate' })
  })

  it('Classic ignores the Hidden Used Letters setting: a duplicate always loses the spin', () => {
    const state = classicState({ duplicateRule: 'avviso', turn: pendingTurn(), usedLetters: ['B'] })
    expect(run(state, { type: 'consonant', letter: 'B' }).event).toMatchObject({ outcome: 'duplicate' })
  })

  it.each(['A', 'r', 'È', 'RR'])('refuses the non-consonant payload %j', (letter) => {
    expect(refusalOf(classicState({ turn: pendingTurn() }), { type: 'consonant', letter })).toBe('INVALID_PAYLOAD')
  })

  it('an empty letter is only an availability probe: allowed to ask, never resolved', () => {
    const state = classicState({ turn: pendingTurn() })
    expect(classicRefusal(state, { type: 'consonant', letter: '' })).toBeNull()
    expect(resolveClassicAction(state, { type: 'consonant', letter: '' }, NEVER)).toEqual({ ok: false, refusal: 'INVALID_PAYLOAD' })
    expect(resolveClassicAction(classicState({ player: { roundScore: 900 } }), { type: 'vowel', letter: '', useFreeVowel: false }, NEVER)).toEqual({ ok: false, refusal: 'INVALID_PAYLOAD' })
  })
})

describe('Accented letters', () => {
  // PERCHÉ È BELLO: P0 E1 R2 C3 H4 É5 · È7 · B9 E10 L11 L12 O13
  const ACCENTED = normalizePhraseText('Perché è bello')

  it('maps accented variants to their base letter', () => {
    for (const [char, base] of [['È', 'E'], ['É', 'E'], ['E', 'E'], ['è', 'E'], ['À', 'A'], ['Ì', 'I'], ['Ò', 'O'], ['Ù', 'U'], ['R', 'R']]) {
      expect(letterBase(char as string)).toBe(base)
    }
    expect([letterKind('E'), letterKind('R'), letterKind(letterBase('Ø'))]).toEqual(['vowel', 'consonant', 'other'])
  })

  it('buying E reveals E, È and É, each counting as an occurrence', () => {
    const outcome = run(classicState({ phrase: ACCENTED, player: { roundScore: 600 } }), { type: 'vowel', letter: 'E', useFreeVowel: false })
    expect(outcome).toMatchObject({ reveal: [1, 5, 7, 10], useLetter: 'E', roundScore: 100, passTurn: false })
    expect(outcome.event).toEqual({ kind: 'vowel', letter: 'E', count: 4, cost: 500, free: false, outcome: 'hit' })
  })

  it('a consonant counts only its own tiles next to accented vowels', () => {
    const outcome = run(classicState({ phrase: ACCENTED, turn: pendingTurn(300) }), { type: 'consonant', letter: 'L' })
    expect(outcome).toMatchObject({ reveal: [11, 12], roundScore: 600, passTurn: false })
  })
})

describe('Vowels (Vocali)', () => {
  it('hit: cost charged, tiles revealed, same player', () => {
    const outcome = run(classicState({ player: { roundScore: 900 } }), { type: 'vowel', letter: 'O', useFreeVowel: false })
    expect(outcome).toMatchObject({ passTurn: false, turn: IDLE_TURN, reveal: [3, 6, 16], useLetter: 'O', roundScore: 400, bonusDelta: {} })
    expect(outcome.event).toEqual({ kind: 'vowel', letter: 'O', count: 3, cost: 500, free: false, outcome: 'hit' })
  })

  it('miss: cost charged anyway, letter used, the turn passes', () => {
    const outcome = run(classicState({ player: { roundScore: 700 } }), { type: 'vowel', letter: 'E', useFreeVowel: false })
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, reveal: [], useLetter: 'E', roundScore: 200 })
    expect(outcome.event).toMatchObject({ count: 0, cost: 500, outcome: 'miss' })
  })

  it.each([
    [499, 500, 'INSUFFICIENT_CREDIT'],
    [500, 500, null],
    [299, 300, 'INSUFFICIENT_CREDIT'],
    [300, 300, null]
  ])('round score %i with cost %i → %s', (roundScore, vowelCost, refusal) => {
    const state = classicState({ vowelCost, player: { roundScore } })
    expect(refusalOf(state, { type: 'vowel', letter: 'A', useFreeVowel: false })).toBe(refusal)
    if (refusal === null) expect(run(state, { type: 'vowel', letter: 'A', useFreeVowel: false }).roundScore).toBe(0)
  })

  it.each([
    ['O', false],
    ['E', true]
  ])('free vowel %s consumes exactly one free_vowel and debits nothing (passTurn %s)', (letter, passTurn) => {
    const outcome = run(classicState({ player: { roundScore: 900, bonuses: { free_vowel: 2 } } }), { type: 'vowel', letter, useFreeVowel: true })
    expect(outcome).toMatchObject({ roundScore: 900, bonusDelta: { free_vowel: -1 }, passTurn })
    expect(outcome.event).toMatchObject({ cost: 0, free: true })
    expect(refusalOf(classicState({ player: { roundScore: 900 } }), { type: 'vowel', letter, useFreeVowel: true })).toBe('NO_FREE_VOWEL')
  })

  it('Classic: a used vowel cannot be bought again (paid or free)', () => {
    const state = classicState({ revealed: [3, 6, 16], usedLetters: ['O'], player: { roundScore: 900, bonuses: { free_vowel: 1 } } })
    expect(refusalOf(state, { type: 'vowel', letter: 'O', useFreeVowel: false })).toBe('LETTER_ALREADY_USED')
    expect(refusalOf(state, { type: 'vowel', letter: 'O', useFreeVowel: true })).toBe('LETTER_ALREADY_USED')
  })

  it('refuses consonant payloads and, with every letter revealed, any vowel (NO_HIDDEN_LETTERS)', () => {
    expect(refusalOf(classicState({ player: { roundScore: 900 } }), { type: 'vowel', letter: 'B', useFreeVowel: false })).toBe('INVALID_PAYLOAD')
    const done = classicState({ revealed: ALL_TILES, player: { roundScore: 900, bonuses: { free_vowel: 1 } } })
    expect(refusalOf(done, { type: 'vowel', letter: 'E', useFreeVowel: false })).toBe('NO_HIDDEN_LETTERS')
    expect(refusalOf(done, { type: 'vowel', letter: 'E', useFreeVowel: true })).toBe('NO_HIDDEN_LETTERS')
  })
})

describe('Hidden Used Letters duplicates', () => {
  const hul = (duplicateRule: 'avviso' | 'perdi_turno', overrides: StateOverrides = {}) =>
    classicState({ mode: 'hidden_used_letters', duplicateRule, revealed: [0, 4, 15, 3, 6, 16], usedLetters: ['R', 'B', 'O'], ...overrides })

  it('defaults to perdi_turno', () => {
    expect(DEFAULT_DUPLICATE_RULE).toBe('perdi_turno')
  })

  it('avviso: a duplicate consonant is refused without mutation; the spin stays pending', () => {
    const state = hul('avviso', { turn: pendingTurn(500) })
    expect(refusalOf(state, { type: 'consonant', letter: 'R' })).toBe('LETTER_ALREADY_USED')
    expect(refusalOf(state, { type: 'consonant', letter: 'B' })).toBe('LETTER_ALREADY_USED')
    // Same pending spin, same player: a new choice resolves it.
    expect(run(state, { type: 'consonant', letter: 'T' })).toMatchObject({ roundScore: 1000, passTurn: false, reveal: [2, 13] })
  })

  it('avviso: a duplicate vowel is refused without debit; the player stays in turn', () => {
    const state = hul('avviso', { player: { roundScore: 900, bonuses: { free_vowel: 1 } } })
    expect(refusalOf(state, { type: 'vowel', letter: 'O', useFreeVowel: false })).toBe('LETTER_ALREADY_USED')
    expect(refusalOf(state, { type: 'vowel', letter: 'O', useFreeVowel: true })).toBe('LETTER_ALREADY_USED')
    expect(run(state, { type: 'vowel', letter: 'A', useFreeVowel: false })).toMatchObject({ roundScore: 400, passTurn: false })
  })

  it('perdi_turno: a duplicate consonant is like Classic (0 €, spin consumed, turn passes)', () => {
    const outcome = run(hul('perdi_turno', { turn: pendingTurn(500), player: { roundScore: 800 } }), { type: 'consonant', letter: 'R' })
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, reveal: [], useLetter: null, roundScore: 800, bonusDelta: {} })
    expect(outcome.event).toMatchObject({ gain: 0, outcome: 'duplicate' })
  })

  it('perdi_turno: a duplicate vowel is paid (or the chosen free vowel consumed), reveals nothing, the turn passes', () => {
    const paid = run(hul('perdi_turno', { player: { roundScore: 900, bonuses: { free_vowel: 1 } } }), { type: 'vowel', letter: 'O', useFreeVowel: false })
    expect(paid).toMatchObject({ passTurn: true, turn: IDLE_TURN, reveal: [], useLetter: null, roundScore: 400, bonusDelta: {} })
    expect(paid.event).toEqual({ kind: 'vowel', letter: 'O', count: 0, cost: 500, free: false, outcome: 'duplicate' })
    const free = run(hul('perdi_turno', { player: { roundScore: 900, bonuses: { free_vowel: 1 } } }), { type: 'vowel', letter: 'O', useFreeVowel: true })
    expect(free).toMatchObject({ passTurn: true, reveal: [], roundScore: 900, bonusDelta: { free_vowel: -1 } })
    expect(refusalOf(hul('perdi_turno', { player: { roundScore: 499 } }), { type: 'vowel', letter: 'O', useFreeVowel: false })).toBe('INSUFFICIENT_CREDIT')
  })
})

describe('Jolly with numbered tiles', () => {
  // PERCHÉ L'ANNO 2000 È BELLO? → P0 E1 R2 C3 H4 É5 · L7 '8 A9 N10 N11 O12 · 2 0 0 0 · È19 · B21 E22 L23 L24 O25 ?26
  const PHRASE = normalizePhraseText("Perché l'anno 2000 è bello?")
  const REVEALED = [2, 10, 11]
  const HIDDEN = [0, 1, 3, 4, 5, 7, 9, 12, 19, 21, 22, 23, 24, 25]
  const selecting = (overrides: StateOverrides = {}) =>
    classicState({ phrase: PHRASE, revealed: REVEALED, usedLetters: ['R', 'N'], turn: JOKER_SELECTION, player: { roundScore: 300, score: 40, bonuses: { joker: 3 } }, ...overrides })

  it('numbers only hidden letters left to right (no spaces, apostrophe, digits, punctuation, revealed tiles)', () => {
    expect(hiddenLetterIndexes(PHRASE, REVEALED)).toEqual(HIDDEN)
    const numbers = jokerTileNumbers(maskPhrase(PHRASE, REVEALED)).flat()
    const cells = phraseCells(PHRASE).filter((cell) => cell.kind !== 'space')
    expect(numbers).toHaveLength(cells.length)
    const numbered = cells.flatMap((cell, position) => {
      const number = numbers[position]
      return number === null || number === undefined ? [] : [[number, cell.index]]
    })
    expect(numbered).toEqual(HIDDEN.map((index, position) => [position + 1, index]))
    for (const index of [2, 8, 10, 11, 14, 15, 16, 17, 26]) expect(numbered.some(([, cellIndex]) => cellIndex === index)).toBe(false)
  })

  it('activation needs a Jolly and a hidden letter; it consumes nothing', () => {
    expect(refusalOf(classicState(), { type: 'joker_activate' })).toBe('NO_JOKER')
    expect(refusalOf(classicState({ revealed: ALL_TILES, player: { bonuses: { joker: 1 } } }), { type: 'joker_activate' })).toBe('NO_HIDDEN_LETTERS')
    const outcome = run(classicState({ player: { bonuses: { joker: 1 } } }), { type: 'joker_activate' })
    expect(outcome).toMatchObject({ passTurn: false, bonusDelta: {}, reveal: [], turn: JOKER_SELECTION, event: { kind: 'joker_activate' } })
  })

  it.each([
    ['a pending money spin', pendingTurn(), 'CONSONANT_REQUIRED'],
    ['a pending judgement', JUDGEMENT, 'AWAITING_JUDGEMENT'],
    ['an armed Double', ARMED, 'DOUBLE_ARMED'],
    ['an open selection', JOKER_SELECTION, 'JOKER_SELECTION_PENDING'],
    ['a round ended', ENDED, 'NO_ACTIVE_ROUND']
  ])('activation is refused with %s', (_label, turn, refusal) => {
    expect(refusalOf(classicState({ turn, player: { bonuses: { joker: 2, double: 1 } } }), { type: 'joker_activate' })).toBe(refusal)
  })

  it('cancel returns to awaiting_action without consuming anything', () => {
    const outcome = run(selecting(), { type: 'joker_cancel' })
    expect(outcome).toMatchObject({ passTurn: false, turn: IDLE_TURN, bonusDelta: {}, reveal: [], useLetter: null, event: { kind: 'joker_cancel' } })
    expect(refusalOf(classicState(), { type: 'joker_cancel' })).toBe('NO_JOKER_SELECTION')
    expect(refusalOf(classicState({ player: { bonuses: { joker: 1 } } }), { type: 'joker_select', tile: 1 })).toBe('NO_JOKER_SELECTION')
  })

  it('while selecting, only cancel or a tile are accepted', () => {
    for (const action of EVERY_ACTION.filter((candidate) => candidate.type !== 'joker_cancel' && candidate.type !== 'joker_select')) {
      expect(refusalOf(selecting(), action)).toBe('JOKER_SELECTION_PENDING')
    }
    expect(refusalOf(selecting(), { type: 'judge', verdict: 'correct' })).toBe('NO_PENDING_SOLUTION')
  })

  it.each([
    [5, 'E', [1, 5, 19, 22]],
    [9, 'E', [1, 5, 19, 22]],
    [2, 'E', [1, 5, 19, 22]],
    [6, 'L', [7, 23, 24]],
    [1, 'P', [0]],
    [14, 'O', [12, 25]]
  ])('tile #%i → base %s: reveals %o with accented variants, exactly 1 Jolly, no money, same player', (tile, letter, reveal) => {
    const outcome = run(selecting(), { type: 'joker_select', tile })
    expect(outcome).toMatchObject({ passTurn: false, turn: IDLE_TURN, reveal, useLetter: letter, roundScore: 300, score: 40, endRound: false })
    expect(outcome.bonusDelta).toEqual({ joker: -1 })
    expect(outcome.event).toEqual({ kind: 'joker_reveal', tile, letter, count: reveal.length })
  })

  it.each([0, 15, -1, 2.5, Number.NaN])('tile %d is refused (INVALID_TILE)', (tile) => {
    expect(refusalOf(selecting(), { type: 'joker_select', tile })).toBe('INVALID_TILE')
  })

  it('a selection without a Jolly left is refused', () => {
    expect(refusalOf(selecting({ player: { bonuses: { joker: 0 } } }), { type: 'joker_select', tile: 1 })).toBe('NO_JOKER')
  })
})

describe('Last hidden tile: no automatic end, only the answer remains', () => {
  // BAR: B0 A1 R2
  const bar = (overrides: StateOverrides) => classicState({ phrase: 'BAR', ...overrides })
  const base = { roundScore: 500, score: 1000, bonuses: { joker: 2, double: 1, free_vowel: 1 } }

  it.each([
    ['a consonant', bar({ revealed: [1, 2], usedLetters: ['A', 'R'], turn: pendingTurn(300), player: base }), { type: 'consonant', letter: 'B' } as ClassicAction, [0], 800],
    ['a vowel', bar({ revealed: [0, 2], usedLetters: ['B', 'R'], player: base }), { type: 'vowel', letter: 'A', useFreeVowel: false } as ClassicAction, [1], 0],
    ['the Jolly', bar({ revealed: [0, 1], usedLetters: ['B', 'A'], turn: JOKER_SELECTION, player: base }), { type: 'joker_select', tile: 1 } as ClassicAction, [2], 500]
  ])('revealed by %s', (_label, state, action, reveal, roundScore) => {
    const outcome = run(state, action)
    expect(outcome).toMatchObject({ reveal, roundScore, score: 1000, endRound: false, passTurn: false, turn: IDLE_TURN })
    const after = apply(state, outcome)
    expect(allLettersRevealed(after)).toBe(true)
    expect(hiddenConsonantCount(after)).toBe(0)
    expect(refusalOf(after, { type: 'spin' })).toBe('NO_CONSONANTS_LEFT')
    expect(refusalOf(after, { type: 'vowel', letter: 'E', useFreeVowel: true })).toBe('NO_HIDDEN_LETTERS')
    expect(refusalOf(after, { type: 'joker_activate' })).toBe('NO_HIDDEN_LETTERS')
    expect(refusalOf(after, { type: 'double_arm' })).toBe('NO_CONSONANTS_LEFT')
    const answering = run(after, { type: 'solve' })
    expect(answering).toMatchObject({ turn: JUDGEMENT, endRound: false, score: 1000 })
    // The round closes with a winner only through the Host's correct judgement.
    expect(run(apply(after, answering), { type: 'judge', verdict: 'correct' })).toMatchObject({ endRound: true, score: 1000 + roundScore })
  })
})

describe('Double x2 (manual USA ORA)', () => {
  const withDouble = (overrides: StateOverrides = {}, double = 1) => full({ ...overrides, player: { roundScore: 200, score: 0, bonuses: { double, shield: 0, joker: 1 } } })

  it('arming needs a Double and an available spin; nothing is consumed', () => {
    expect(refusalOf(full(), { type: 'double_arm' })).toBe('NO_DOUBLE')
    expect(refusalOf(withDouble({ revealed: CONSONANT_TILES }), { type: 'double_arm' })).toBe('NO_CONSONANTS_LEFT')
    const outcome = run(withDouble(), { type: 'double_arm' })
    expect(outcome).toMatchObject({ passTurn: false, bonusDelta: {}, roundScore: 200, turn: ARMED, event: { kind: 'double_arm' } })
  })

  it('an owned Double works even when the double type is inactive in the round', () => {
    expect(refusalOf(withDouble({ availability: { activeBonusTypes: [], consumedSectorIds: [] } }), { type: 'double_arm' })).toBeNull()
  })

  it('while armed only spinning is allowed: no second Double (no x4), vowel, answer or Jolly', () => {
    const armed = withDouble({ turn: ARMED }, 5)
    expect(refusalOf(armed, { type: 'double_arm' })).toBe('DOUBLE_ALREADY_ARMED')
    expect(refusalOf(armed, { type: 'vowel', letter: 'A', useFreeVowel: false })).toBe('DOUBLE_ARMED')
    expect(refusalOf(armed, { type: 'solve' })).toBe('DOUBLE_ARMED')
    expect(refusalOf(armed, { type: 'joker_activate' })).toBe('DOUBLE_ARMED')
    expect(refusalOf(armed, { type: 'consonant', letter: 'R' })).toBe('SPIN_REQUIRED')
    expect(classicRefusal(armed, { type: 'spin' })).toBeNull()
  })

  it.each(['m500', 'jp'])('armed + monetary spin %s commits the Double without consuming it', (sectorId) => {
    const outcome = spinTo(withDouble({ turn: ARMED }), sectorId)
    expect(outcome.turn).toMatchObject({ phase: 'awaiting_consonant', doubleArmed: false, pendingSpin: { sectorId, doubled: true } })
    expect(outcome).toMatchObject({ bonusDelta: {}, passTurn: false, event: { doubled: true, outcome: 'consonant_pending' } })
    expect(refusalOf(apply(withDouble({ turn: ARMED }), outcome), { type: 'double_arm' })).toBe('CONSONANT_REQUIRED')
  })

  it.each([
    { label: 'hit', mode: 'classic' as const, letter: 'R', used: [] as string[], gain: 3000, passTurn: false, outcome: 'hit' },
    { label: 'miss', mode: 'classic' as const, letter: 'B', used: [], gain: 0, passTurn: true, outcome: 'miss' },
    { label: 'Classic duplicate', mode: 'classic' as const, letter: 'L', used: ['L'], gain: 0, passTurn: true, outcome: 'duplicate' },
    { label: 'HUL perdi_turno duplicate', mode: 'hidden_used_letters' as const, letter: 'L', used: ['L'], gain: 0, passTurn: true, outcome: 'duplicate' }
  ])('committed Double, $label: gain $gain (×2, never ×4), exactly 1 Double consumed', ({ mode, letter, used, gain, passTurn, outcome }) => {
    const state = withDouble({ mode, turn: pendingTurn(500, true), usedLetters: used, revealed: used.length ? [9] : [] }, 3)
    const result = run(state, { type: 'consonant', letter })
    expect(result).toMatchObject({ roundScore: 200 + gain, passTurn, turn: IDLE_TURN })
    expect(result.bonusDelta).toEqual({ double: -1 })
    expect(result.event).toMatchObject({ kind: 'consonant', gain, doubled: true, outcome })
  })

  it('HUL avviso duplicate with a committed Double is refused: spin and Double stay committed', () => {
    const state = withDouble({ mode: 'hidden_used_letters', duplicateRule: 'avviso', turn: pendingTurn(500, true), usedLetters: ['L'], revealed: [9] })
    expect(refusalOf(state, { type: 'consonant', letter: 'L' })).toBe('LETTER_ALREADY_USED')
    expect(run(state, { type: 'consonant', letter: 'T' })).toMatchObject({ roundScore: 2200, bonusDelta: { double: -1 }, passTurn: false })
  })

  it('armed + admitted bonus sector: the Double stays armed (not consumed), then the next money spin commits it', () => {
    const armed = withDouble({ turn: ARMED })
    const bonus = spinTo(armed, 'jk')
    expect(bonus).toMatchObject({ passTurn: false, turn: ARMED, consumeSectorId: 'jk' })
    expect(bonus.bonusDelta).toEqual({ joker: 1 })
    const again = spinTo(apply(armed, bonus), 'm500')
    expect(again.turn.pendingSpin?.doubled).toBe(true)
  })

  it.each([
    ['br', { roundScore: 0, score: 0 }],
    ['bt', { roundScore: 0, score: 0 }],
    ['lt', { roundScore: 200, score: 0 }]
  ])('armed + %s: the turn passes, the Double is disarmed and stays in the inventory', (sectorId, scores) => {
    const outcome = spinTo(withDouble({ turn: ARMED }), sectorId)
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, ...scores, bonusDelta: {} })
    expect(outcome.event).toMatchObject({ doubleDisarmed: true, doubled: false })
  })

  it('armed + bankruptcy with a Shield: only the Shield is consumed', () => {
    const state = full({ turn: ARMED, player: { roundScore: 900, score: 50, bonuses: { double: 1, shield: 1 } } })
    const outcome = spinTo(state, 'bt')
    expect(outcome).toMatchObject({ passTurn: true, turn: IDLE_TURN, roundScore: 900, score: 50 })
    expect(outcome.bonusDelta).toEqual({ shield: -1 })
  })
})

describe('Host discard of the current turn (pass, disable/eliminate, end round)', () => {
  it.each([
    ['committed Double', pendingTurn(500, true), { consumeDouble: true, discarded: 'awaiting_consonant', doubleDisarmed: false }],
    ['pending spin without Double', pendingTurn(500, false), { consumeDouble: false, discarded: 'awaiting_consonant', doubleDisarmed: false }],
    ['armed Double only', ARMED, { consumeDouble: false, discarded: 'awaiting_action', doubleDisarmed: true }],
    ['idle', IDLE_TURN, { consumeDouble: false, discarded: 'awaiting_action', doubleDisarmed: false }],
    ['pending judgement', JUDGEMENT, { consumeDouble: false, discarded: 'awaiting_judgement', doubleDisarmed: false }],
    ['open Jolly selection', JOKER_SELECTION, { consumeDouble: false, discarded: 'joker_select_tile', doubleDisarmed: false }]
  ])('%s', (_label, turn, expected) => {
    expect(discardTurn(turn)).toEqual(expected)
  })
})

describe('Spoken answer and Host judgement', () => {
  const judging = () => classicState({ turn: JUDGEMENT, player: { roundScore: 1200, score: 3000, bonuses: { joker: 1 } } })

  it('solve → awaiting_judgement with no other change', () => {
    const outcome = run(classicState({ player: { roundScore: 1200, score: 3000 } }), { type: 'solve' })
    expect(outcome).toMatchObject({ turn: JUDGEMENT, passTurn: false, endRound: false, roundScore: 1200, score: 3000, reveal: [], bonusDelta: {}, event: { kind: 'solution_attempt' } })
  })

  it('correct: the round ends, only the solver round score is added to the total', () => {
    const outcome = run(judging(), { type: 'judge', verdict: 'correct' })
    expect(outcome).toMatchObject({ endRound: true, passTurn: false, roundScore: 1200, score: 4200, bonusDelta: {}, reveal: [] })
    expect(outcome.turn.phase).toBe('round_ended')
    expect(outcome.event).toEqual({ kind: 'judgement', verdict: 'correct', credited: 1200 })
  })

  it('wrong: the turn passes, scores unchanged', () => {
    const outcome = run(judging(), { type: 'judge', verdict: 'wrong' })
    expect(outcome).toMatchObject({ endRound: false, passTurn: true, turn: IDLE_TURN, roundScore: 1200, score: 3000 })
    expect(outcome.event).toEqual({ kind: 'judgement', verdict: 'wrong', credited: 0 })
  })

  it.each([
    ['awaiting_action', IDLE_TURN, 'NO_PENDING_SOLUTION'],
    ['armed Double', ARMED, 'NO_PENDING_SOLUTION'],
    ['awaiting_consonant', pendingTurn(), 'NO_PENDING_SOLUTION'],
    ['joker_select_tile', JOKER_SELECTION, 'NO_PENDING_SOLUTION'],
    ['round_ended', ENDED, 'NO_ACTIVE_ROUND']
  ])('a judgement in %s is refused', (_label, turn, refusal) => {
    expect(refusalOf(classicState({ turn }), { type: 'judge', verdict: 'correct' })).toBe(refusal)
  })

  it.each(EVERY_ACTION)('while awaiting judgement the player action %o is refused', (action) => {
    expect(refusalOf(judging(), action)).toBe('AWAITING_JUDGEMENT')
  })
})

describe('Action order and illegal transitions', () => {
  it('a consonant needs a pending money spin', () => {
    expect(refusalOf(classicState(), { type: 'consonant', letter: 'R' })).toBe('SPIN_REQUIRED')
  })

  it.each(EVERY_ACTION.filter((action) => action.type !== 'consonant'))('with a pending money spin, %o is refused (consonant required)', (action) => {
    expect(refusalOf(classicState({ turn: pendingTurn(), player: { roundScore: 900, bonuses: { joker: 1, double: 1, free_vowel: 1 } } }), action)).toBe('CONSONANT_REQUIRED')
  })

  it.each(EVERY_ACTION)('after the round ended, %o is refused', (action) => {
    expect(refusalOf(classicState({ turn: ENDED, player: { roundScore: 900, bonuses: { joker: 1, double: 1 } } }), action)).toBe('NO_ACTIVE_ROUND')
  })

  it('without hidden consonants the spin is blocked; vowels and the answer remain', () => {
    const state = classicState({ revealed: CONSONANT_TILES, usedLetters: ['R', 'T', 'N', 'L', 'F'], player: { roundScore: 900 } })
    expect(hiddenConsonantCount(state)).toBe(0)
    expect(allLettersRevealed(state)).toBe(false)
    expect(refusalOf(state, { type: 'spin' })).toBe('NO_CONSONANTS_LEFT')
    expect(run(state, { type: 'vowel', letter: 'O', useFreeVowel: false })).toMatchObject({ reveal: [3, 6, 16], passTurn: false })
    expect(refusalOf(state, { type: 'solve' })).toBeNull()
    expect(VOWEL_TILES).toHaveLength(7)
  })

  it('without a wheel snapshot the spin and the Double are unavailable', () => {
    const state = classicState({ wheel: null, player: { bonuses: { double: 1 } } })
    expect(refusalOf(state, { type: 'spin' })).toBe('WHEEL_UNAVAILABLE')
    expect(refusalOf(state, { type: 'double_arm' })).toBe('WHEEL_UNAVAILABLE')
  })
})

describe('Next active player (turn passing)', () => {
  const players = [
    { id: 'a', active: true },
    { id: 'b', active: false },
    { id: 'c', active: true },
    { id: 'd', active: false }
  ]
  it.each([
    ['a', 'c'],
    ['c', 'a'],
    ['b', 'c'],
    [null, 'a'],
    ['unknown', 'a']
  ])('after %s → %s (disabled/eliminated skipped, wrapping)', (current, next) => {
    expect(nextTurnPlayer(players, current)).toBe(next)
  })

  it('a single active player passes the turn to himself; nobody active → null', () => {
    expect(nextTurnPlayer([{ id: 'a', active: true }, { id: 'b', active: false }], 'a')).toBe('a')
    expect(nextTurnPlayer([{ id: 'a', active: false }], 'a')).toBeNull()
  })
})

describe('Player availability (engine-aware boundary)', () => {
  const ctx = (classic: ClassicState, round: { currentPlayerId?: string; status?: 'active' | 'ended' } = {}): PlayerActionContext => ({
    playerStatus: 'active',
    playerId: 'me',
    round: { status: round.status ?? 'active', mode: classic.mode, currentPlayerId: round.currentPlayerId ?? 'me' },
    classic
  })

  it('exposes the persisted phase and follows the pending consonant', () => {
    const availability = playerAvailability(ctx(classicState({ turn: pendingTurn() })))
    expect(availability.phase).toBe('awaiting_consonant')
    expect(availability.spin).toEqual({ allowed: false, reason: 'CONSONANT_REQUIRED' })
    expect(availability.consonant).toMatchObject({ allowed: true, reason: null })
    expect(playerAvailability(ctx(classicState({ turn: ENDED }), { status: 'ended' })).phase).toBeNull()
  })

  it('reports the armed Double and the Jolly quantity', () => {
    const armed = playerAvailability(ctx(classicState({ turn: ARMED, player: { bonuses: { double: 2, joker: 3 } } })))
    expect(armed.double).toEqual({ arm: { allowed: false, reason: 'DOUBLE_ALREADY_ARMED' }, quantity: 2, armed: true })
    expect(armed.spin.allowed).toBe(true)
    expect(armed.solve.reason).toBe('DOUBLE_ARMED')
    expect(armed.joker).toMatchObject({ quantity: 3, activate: { allowed: false, reason: 'DOUBLE_ARMED' } })
    const selecting = playerAvailability(ctx(classicState({ turn: JOKER_SELECTION, player: { bonuses: { joker: 1 } } })))
    expect(selecting.joker).toMatchObject({ cancel: { allowed: true }, select: { allowed: true }, activate: { reason: 'JOKER_SELECTION_PENDING' } })
    expect(authorizePlayerAction(ctx(classicState({ turn: JOKER_SELECTION, player: { bonuses: { joker: 1 } } })), 'joker:select', { tile: 99 })).toBe('INVALID_TILE')
  })

  it('shows used consonants in Classic and hides them in Hidden Used Letters', () => {
    const used = { usedLetters: ['R', 'B', 'O'], revealed: [0, 4, 15, 3, 6, 16] }
    expect(playerAvailability(ctx(classicState(used))).consonant.usedConsonants).toEqual(['R', 'B'])
    const hidden = playerAvailability(ctx(classicState({ ...used, mode: 'hidden_used_letters' })))
    expect(hidden.consonant.usedConsonants).toEqual([])
    expect(hidden.vowel.usedVowels).toEqual([])
  })

  it('refuses everything out of turn (NOT_YOUR_TURN)', () => {
    const availability = playerAvailability(ctx(classicState({ player: { roundScore: 900, bonuses: { joker: 1, double: 1, free_vowel: 1 } } }), { currentPlayerId: 'other' }))
    const refusals = [
      availability.spin,
      availability.consonant,
      availability.vowel,
      availability.solve,
      availability.joker.activate,
      availability.joker.cancel,
      availability.joker.select,
      availability.double.arm
    ].map((entry) => [entry.allowed, entry.reason])
    expect(refusals).toEqual(Array.from({ length: 8 }, () => [false, 'NOT_YOUR_TURN']))
    expect(availability.vowel.state).toBe('unavailable')
  })

  // Hidden Used Letters: called letters are never shown to Players. With avviso and a pending
  // spin, calling consonants is allowed; the availability must not reveal that the probe letter was used.
  it('Hidden Used Letters avviso: the consonant availability never discloses a used letter', () => {
    const state = classicState({ mode: 'hidden_used_letters', duplicateRule: 'avviso', turn: pendingTurn(), usedLetters: ['B'] })
    expect(playerAvailability(ctx(state)).consonant).toEqual({ allowed: true, reason: null, usedConsonants: [] })
  })
})

it('separates Spanish Ñ from N for calls, scoring and Jolly while preserving Italian normalization', () => {
  const state = { ...classicState({ turn: pendingTurn() }), phrase: 'NIÑO Ñ', language: 'es' }
  const selecting = { ...classicState({turn:JOKER_SELECTION,player:{bonuses:{joker:1}}}), phrase:state.phrase, language:'es' }
  expect(run(selecting, { type:'joker_select',tile:3 })).toMatchObject({reveal:[2,5],useLetter:'Ñ'})
  expect(run(state, { type: 'consonant', letter: 'Ñ' })).toMatchObject({ reveal: [2,5], useLetter:'Ñ', event: { gain:1000 } })
  expect(run(state, { type: 'consonant', letter: 'N' }).reveal).toEqual([0])
  expect(refusalOf({ ...state, language:'it' }, { type:'consonant', letter:'Ñ' })).toBe('INVALID_PAYLOAD')
  expect(run({ ...state, language:'it' }, { type:'consonant',letter:'N' }).reveal).toEqual([0,2,5])
})

it.each([['de','Ä','A'],['de','Ö','O'],['de','Ü','U'],['fr','Œ','O'],['fr','Æ','A']])('charges %s %s independently from the base key', (language, letter, base) => {
  const state = { ...classicState({ player: { roundScore: 900 }, usedLetters:[base] }), phrase: base + letter + letter, language }
  const action = { type:'vowel' as const, letter, useFreeVowel:false }
  expect(run(state,action)).toMatchObject({ reveal:[1,2], useLetter:letter, event:{ count:2, cost:500 } })
  expect(refusalOf({ ...state, language:'it' },action)).toBe('INVALID_PAYLOAD')
  expect(refusalOf({ ...state, usedLetters:[letter] },action)).toBe('LETTER_ALREADY_USED')
})

it('keeps German ẞ separate from S on a money spin', () => {
  const state = { ...classicState({ turn: pendingTurn() }), phrase:'STRAẞE', language:'de' }
  expect(run(state, { type:'consonant',letter:'ẞ' })).toMatchObject({reveal:[4],event:{gain:500}})
  expect(run(state, { type:'consonant',letter:'S' }).reveal).toEqual([0])
})
