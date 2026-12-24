import { describe, expect, it } from 'vitest'
import { emptyAudienceSummaries } from '../../shared/game/pool'
import { HOST_GAME_INTENTS, HostGameIntentSchemas, RoundConfigSchema } from '../../shared/game/intents'
import { indexesOfLetters, jokerTileNumbers, letterIndexes, maskPhrase, normalizePhraseText, phraseCells } from '../../shared/game/phrase'
import { PLAYER_ACTIONS, authorizePlayerAction, playerAvailability, playerViewState, type PlayerAction, type PlayerActionContext } from '../../shared/game/player'
import {
  DEFAULT_REVEAL_PRIZE,
  DEFAULT_REVEAL_SECONDS,
  MAX_REVEAL_PRIZE,
  REVEAL_MAX_SECONDS,
  REVEAL_MIN_SECONDS,
  REVEAL_TIMER_PRESETS,
  isValidRevealPrize,
  isValidRevealSeconds,
  nextQueuePos,
  resolveReveal,
  revealCycleQueue,
  revealPlayerState,
  type RevealPhase,
  type RevealRequest,
  type RevealState
} from '../../shared/game/reveal'
import { createSeededRandom, type RandomSource } from '../../shared/random'
import { toBoardGameSnapshot, toHostGameSnapshot, toPlayerGameSnapshot } from '../../server/lib/game/snapshots'
import type { GameStateRecord, RoundRecord } from '../../server/lib/game/state'
import { engineRecord, pick, scriptedRandom } from '../support/engine-fixtures'

/**
 * Reveal Rounds "Scopri e indovina": pure rules, Player boundary,
 * Host intents and role projections. Rules: fixed Host prize of the manche
 * (0–100.000 €, default 1.000 €) and VOGLIO RISPONDERE freezing the timer.
 */

const NEVER: RandomSource = {
  next() {
    throw new Error('unexpected random draw')
  }
}

/** RandomSource that records how many values were drawn. */
function counting(source: RandomSource): RandomSource & { draws: number } {
  const counter = {
    draws: 0,
    next() {
      counter.draws += 1
      return source.next()
    }
  }
  return counter
}

function revealState(overrides: Partial<RevealState> = {}): RevealState {
  return { phase: 'between_cycles', cycle: 0, turnSeconds: null, queue: [], queuePos: 0, prize: DEFAULT_REVEAL_PRIZE, ...overrides }
}

const envelope = (payload: unknown) => ({ gameId: 'game-1', requestId: 'request-123', expectedRevision: 3, payload })

describe('Reveal timer and prize settings', () => {
  it('offers the canonical presets 5/10/15/20/30 s, all valid, and proposes 20 s before the first cycle', () => {
    expect([...REVEAL_TIMER_PRESETS]).toEqual([5, 10, 15, 20, 30])
    for (const seconds of REVEAL_TIMER_PRESETS) expect(isValidRevealSeconds(seconds)).toBe(true)
    expect(DEFAULT_REVEAL_SECONDS).toBe(20)
    expect(isValidRevealSeconds(DEFAULT_REVEAL_SECONDS)).toBe(true)
    expect([REVEAL_MIN_SECONDS, REVEAL_MAX_SECONDS]).toEqual([3, 300])
  })

  it.each([3, 7, 25, 45, 120, 300])('accepts the custom value %d s', (seconds) => {
    expect(isValidRevealSeconds(seconds)).toBe(true)
  })

  it.each([2, 301, 0, -5, 10.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses %d s', (seconds) => {
    expect(isValidRevealSeconds(seconds)).toBe(false)
  })

  it('bounds the fixed prize of the manche to 0…100.000 €, default 1.000 €, 0 allowed', () => {
    expect(DEFAULT_REVEAL_PRIZE).toBe(1000)
    expect(MAX_REVEAL_PRIZE).toBe(100_000)
    for (const prize of [0, 100, DEFAULT_REVEAL_PRIZE, 25_000, MAX_REVEAL_PRIZE]) expect(isValidRevealPrize(prize)).toBe(true)
    for (const prize of [-1, -100, MAX_REVEAL_PRIZE + 1, 1000.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(isValidRevealPrize(prize)).toBe(false)
  })
})

describe('Cycle turn order', () => {
  const players = (...ids: string[]) => ids.map((id) => ({ id, active: true }))
  const ABC = players('A', 'B', 'C')

  it('from the second cycle the first player follows the previous first player, even when the roster changed', () => {
    // A was disabled in cycle 1 ([B, C]); A is back for cycle 2: C opens it (never B twice in a row).
    expect(revealCycleQueue(ABC, 1, 2, 'B')).toEqual(['C', 'A', 'B'])
    expect(revealCycleQueue(ABC, 1, 3, 'C')).toEqual(['A', 'B', 'C'])
    // The previous first player is now inactive: the next active one after them opens.
    expect(revealCycleQueue([{ id: 'A', active: true }, { id: 'B', active: false }, { id: 'C', active: true }], 1, 2, 'B')).toEqual(['C', 'A'])
    // Stable roster: same order as the cycle-based rotation.
    expect(revealCycleQueue(ABC, 1, 2, 'A')).toEqual(revealCycleQueue(ABC, 1, 2))
    // The first cycle of a manche ignores the previous first player (manche offset).
    expect(revealCycleQueue(ABC, 2, 1, 'A')).toEqual(revealCycleQueue(ABC, 2, 1))
  })

  it('rotates the first player fairly between cycles: A B C → B C A → C A B → A B C', () => {
    expect([1, 2, 3, 4].map((cycle) => revealCycleQueue(ABC, 1, cycle))).toEqual([
      ['A', 'B', 'C'],
      ['B', 'C', 'A'],
      ['C', 'A', 'B'],
      ['A', 'B', 'C']
    ])
  })

  it.each([
    { ordinal: 2, cycle: 1, expected: ['B', 'C', 'A'] },
    { ordinal: 2, cycle: 2, expected: ['C', 'A', 'B'] },
    { ordinal: 3, cycle: 1, expected: ['C', 'A', 'B'] },
    { ordinal: 4, cycle: 1, expected: ['A', 'B', 'C'] },
    { ordinal: 3, cycle: 3, expected: ['B', 'C', 'A'] }
  ])('manche $ordinal, cycle $cycle opens with the rotation offset by the manche ordinal', ({ ordinal, cycle, expected }) => {
    expect(revealCycleQueue(ABC, ordinal, cycle)).toEqual(expected)
  })

  it('over N consecutive cycles every one of N active players opens exactly once, and plays once per cycle', () => {
    for (let count = 1; count <= 6; count++) {
      const ids = Array.from({ length: count }, (_, index) => `p${index + 1}`)
      for (const ordinal of [1, 2, 5]) {
        const queues = Array.from({ length: count }, (_, index) => revealCycleQueue(players(...ids), ordinal, index + 1))
        expect(new Set(queues.map((queue) => queue[0])).size).toBe(count)
        for (const queue of queues) expect([...queue].sort()).toEqual([...ids].sort())
      }
    }
  })

  it('skips inactive (disabled/eliminated) players and rotates among the active ones in join order', () => {
    const roster = [
      { id: 'A', active: false },
      { id: 'B', active: true },
      { id: 'C', active: true },
      { id: 'D', active: true }
    ]
    expect(revealCycleQueue(roster, 1, 1)).toEqual(['B', 'C', 'D'])
    expect(revealCycleQueue(roster, 1, 2)).toEqual(['C', 'D', 'B'])
    expect(revealCycleQueue(roster, 1, 3)).toEqual(['D', 'B', 'C'])
    const middle = [
      { id: 'A', active: true },
      { id: 'B', active: false },
      { id: 'C', active: true }
    ]
    expect(revealCycleQueue(middle, 1, 1)).toEqual(['A', 'C'])
    expect(revealCycleQueue(middle, 1, 2)).toEqual(['C', 'A'])
  })

  it('is empty when no player is active (the server refuses to start such a cycle)', () => {
    expect(revealCycleQueue([], 1, 1)).toEqual([])
    expect(revealCycleQueue([{ id: 'A', active: false }, { id: 'B', active: false }], 2, 3)).toEqual([])
  })

  it.each([
    { from: 0, inactive: [], expected: 1 },
    { from: 2, inactive: [], expected: 3 },
    { from: 3, inactive: [], expected: null },
    { from: 0, inactive: ['B'], expected: 2 },
    { from: 0, inactive: ['B', 'C'], expected: 3 },
    { from: 1, inactive: ['C', 'D'], expected: null },
    { from: 0, inactive: ['A', 'B', 'C', 'D'], expected: null },
    { from: -1, inactive: [], expected: 0 },
    { from: -1, inactive: ['A'], expected: 1 }
  ])('next position after $from with $inactive inactive → $expected (null = cycle complete)', ({ from, inactive, expected }) => {
    const queue = ['A', 'B', 'C', 'D']
    expect(nextQueuePos(queue, from, (id) => !inactive.includes(id))).toBe(expected)
  })

  it('never moves past the end of an empty or exhausted queue', () => {
    expect(nextQueuePos([], -1, () => true)).toBeNull()
    expect(nextQueuePos(['A'], 0, () => true)).toBeNull()
    expect(nextQueuePos(['A', 'B'], 5, () => true)).toBeNull()
  })
})

describe('Player state in the cycle', () => {
  const queue = ['a', 'b', 'c']

  it.each([
    { phase: 'player_turn', cycle: 1, queuePos: 1, expected: { a: 'done', b: 'current', c: 'waiting', z: 'out' } },
    { phase: 'awaiting_judgement', cycle: 1, queuePos: 0, expected: { a: 'current', b: 'waiting', c: 'waiting', z: 'out' } },
    { phase: 'player_turn', cycle: 3, queuePos: 2, expected: { a: 'done', b: 'done', c: 'current', z: 'out' } },
    { phase: 'between_cycles', cycle: 2, queuePos: 2, expected: { a: 'done', b: 'done', c: 'done', z: 'out' } },
    { phase: 'round_ended', cycle: 2, queuePos: 1, expected: { a: 'out', b: 'out', c: 'out', z: 'out' } }
  ] as const)('$phase at position $queuePos → $expected', ({ phase, cycle, queuePos, expected }) => {
    const state = { phase, cycle, queue, queuePos }
    for (const [id, badge] of Object.entries(expected)) expect(revealPlayerState(state, id)).toBe(badge)
  })

  it('before the first cycle nobody has a badge', () => {
    expect(revealPlayerState({ phase: 'between_cycles', cycle: 0, queue: [], queuePos: 0 }, 'a')).toBe('out')
  })
})

describe('Host reveals between cycles', () => {
  // R0 I1 T2 O3 R4 N5 O6 · A8 L9 · F11 U12 T13 U14 R15 O16
  const FUTURO = normalizePhraseText('Ritorno al futuro')
  const between = (phrase: string, revealed: readonly number[] = []) => ({ phase: 'between_cycles' as const, phrase, revealed })

  it.each([
    { text: "È perché l'estate", letter: 'E', expected: [0, 3, 7, 11, 16] },
    { text: 'Città alta', letter: 'A', expected: [4, 6, 9] },
    { text: 'Più uva', letter: 'U', expected: [2, 4] },
    { text: 'Così il pino', letter: 'I', expected: [3, 5, 9] },
    { text: 'Però oro', letter: 'O', expected: [3, 5, 7] },
    // Decomposed input (E + U+0301) is composed by the NFC normalization.
    { text: 'Perche\u0301 e', letter: 'E', expected: [1, 5, 7] }
  ])('letter $letter in "$text" reveals every hidden tile of the base letter, accented variants included', ({ text, letter, expected }) => {
    const phrase = normalizePhraseText(text)
    expect(resolveReveal(between(phrase), { kind: 'letter', letter }, NEVER)).toEqual({ ok: true, indexes: expected, letter })
  })

  it('a letter reveals only its still-hidden tiles', () => {
    expect(resolveReveal(between(FUTURO, [0]), { kind: 'letter', letter: 'R' }, NEVER)).toEqual({ ok: true, indexes: [4, 15], letter: 'R' })
  })

  it('a letter with nothing left to reveal is refused (REVEAL_NOTHING)', () => {
    expect(resolveReveal(between(FUTURO), { kind: 'letter', letter: 'Z' }, NEVER)).toEqual({ ok: false, refusal: 'REVEAL_NOTHING' })
    expect(resolveReveal(between(FUTURO, [0, 4, 15]), { kind: 'letter', letter: 'R' }, NEVER)).toEqual({ ok: false, refusal: 'REVEAL_NOTHING' })
    expect(resolveReveal(between(FUTURO, letterIndexes(FUTURO)), { kind: 'letter', letter: 'O' }, NEVER)).toEqual({ ok: false, refusal: 'REVEAL_NOTHING' })
  })

  // A0 -1 12 ·3 B4 '5 C6 ·7 D8: spaces, punctuation and digits are never numbered.
  const SYMBOLS = normalizePhraseText("A-1 B'C D")

  it('a tile number reveals exactly that hidden letter tile, skipping spaces, punctuation, digits and revealed tiles', () => {
    expect(resolveReveal(between(SYMBOLS), { kind: 'tile', tile: 1 }, NEVER)).toEqual({ ok: true, indexes: [0], letter: null })
    expect(resolveReveal(between(SYMBOLS), { kind: 'tile', tile: 2 }, NEVER)).toEqual({ ok: true, indexes: [4], letter: null })
    expect(resolveReveal(between(SYMBOLS), { kind: 'tile', tile: 4 }, NEVER)).toEqual({ ok: true, indexes: [8], letter: null })
    // With B revealed the numbering is A=1, C=2, D=3.
    expect(resolveReveal(between(SYMBOLS, [4]), { kind: 'tile', tile: 2 }, NEVER)).toEqual({ ok: true, indexes: [6], letter: null })
    expect(resolveReveal(between(SYMBOLS, [4]), { kind: 'tile', tile: 3 }, NEVER)).toEqual({ ok: true, indexes: [8], letter: null })
    // One tile only, not every occurrence of its letter.
    expect(resolveReveal(between(FUTURO), { kind: 'tile', tile: 1 }, NEVER)).toEqual({ ok: true, indexes: [0], letter: null })
  })

  it.each([
    { tile: 0, revealed: [] },
    { tile: 5, revealed: [] },
    { tile: 4, revealed: [4] },
    { tile: -1, revealed: [] },
    { tile: 1.5, revealed: [] },
    { tile: 1, revealed: [0, 4, 6, 8] }
  ])('tile $tile with $revealed revealed is refused (INVALID_TILE)', ({ tile, revealed }) => {
    expect(resolveReveal(between(SYMBOLS, revealed), { kind: 'tile', tile }, NEVER)).toEqual({ ok: false, refusal: 'INVALID_TILE' })
  })

  it('uses the same 1…N numbering the Host and Board see on the masked phrase ("Scopri casella")', () => {
    for (const [text, revealed] of [
      ["Ritorno al futuro", indexesOfLetters(FUTURO, ['O', 'R'])],
      ["A-1 B'C D", [4]],
      ["L'anno 2001: è già tardi!", [2]]
    ] as const) {
      const phrase = normalizePhraseText(text)
      const numbers = jokerTileNumbers(maskPhrase(phrase, revealed)).flat()
      const cells = phraseCells(phrase).filter((cell) => cell.kind !== 'space')
      expect(numbers).toHaveLength(cells.length)
      let count = 0
      numbers.forEach((tile, position) => {
        if (tile === null) return
        count += 1
        expect(resolveReveal(between(phrase, revealed), { kind: 'tile', tile }, NEVER)).toEqual({ ok: true, indexes: [cells[position]?.index], letter: null })
      })
      expect(resolveReveal(between(phrase, revealed), { kind: 'tile', tile: count + 1 }, NEVER)).toEqual({ ok: false, refusal: 'INVALID_TILE' })
    }
  })

  it.each([
    // Hidden bases, sorted: A F I L N O R T U.
    { revealed: [], position: 0, of: 9, letter: 'A', indexes: [8] },
    { revealed: [], position: 6, of: 9, letter: 'R', indexes: [0, 4, 15] },
    { revealed: [], position: 8, of: 9, letter: 'U', indexes: [12, 14] },
    // O and R revealed: A F I L N T U.
    { revealed: [0, 3, 4, 6, 15, 16], position: 5, of: 7, letter: 'T', indexes: [2, 13] },
    { revealed: [0, 3, 4, 6, 15, 16], position: 6, of: 7, letter: 'U', indexes: [12, 14] },
    // Only R hidden.
    { revealed: [1, 2, 3, 5, 6, 8, 9, 11, 12, 13, 14, 16], position: 0, of: 1, letter: 'R', indexes: [0, 4, 15] }
  ])('random draw $position/$of with $revealed revealed → $letter', ({ revealed, position, of, letter, indexes }) => {
    const random = counting(scriptedRandom(pick(position, of)))
    expect(resolveReveal(between(FUTURO, revealed), { kind: 'random' }, random)).toEqual({ ok: true, indexes, letter })
    expect(random.draws).toBe(1)
  })

  it('a random letter reveals all its accented variants', () => {
    // Hidden bases, sorted: A C E H L P R S T.
    const phrase = normalizePhraseText("È perché l'estate")
    expect(resolveReveal(between(phrase), { kind: 'random' }, scriptedRandom(pick(2, 9)))).toEqual({ ok: true, indexes: [0, 3, 7, 11, 16], letter: 'E' })
  })

  it('a seeded random reveal is deterministic and only draws among still-hidden base letters', () => {
    const revealed = indexesOfLetters(FUTURO, ['O', 'R', 'T'])
    const shown = new Set(revealed)
    for (let seed = 1; seed <= 40; seed++) {
      const first = resolveReveal(between(FUTURO, revealed), { kind: 'random' }, createSeededRandom(seed))
      expect(resolveReveal(between(FUTURO, revealed), { kind: 'random' }, createSeededRandom(seed))).toEqual(first)
      if (!first.ok) throw new Error(`unexpected refusal ${first.refusal}`)
      expect(['A', 'F', 'I', 'L', 'N', 'U']).toContain(first.letter)
      expect(first.indexes.length).toBeGreaterThan(0)
      expect(first.indexes.some((index) => shown.has(index))).toBe(false)
      // Same tiles as revealing that letter by hand.
      expect(resolveReveal(between(FUTURO, revealed), { kind: 'letter', letter: first.letter ?? '' }, NEVER)).toEqual(first)
    }
  })

  it('a random reveal with every letter shown is refused without drawing (REVEAL_NOTHING)', () => {
    expect(resolveReveal(between(FUTURO, letterIndexes(FUTURO)), { kind: 'random' }, NEVER)).toEqual({ ok: false, refusal: 'REVEAL_NOTHING' })
  })

  const REQUESTS: RevealRequest[] = [{ kind: 'letter', letter: 'R' }, { kind: 'tile', tile: 1 }, { kind: 'random' }]

  it.each([
    { phase: 'player_turn', refusal: 'CYCLE_ACTIVE' },
    { phase: 'awaiting_judgement', refusal: 'CYCLE_ACTIVE' },
    { phase: 'round_ended', refusal: 'NO_ACTIVE_ROUND' }
  ] as const)('every reveal is refused during $phase ($refusal), without drawing', ({ phase, refusal }) => {
    for (const request of REQUESTS) {
      expect(resolveReveal({ phase, phrase: FUTURO, revealed: [] }, request, NEVER)).toEqual({ ok: false, refusal })
    }
    // The phase check comes first: even a request that would reveal nothing is refused for the phase.
    expect(resolveReveal({ phase, phrase: FUTURO, revealed: letterIndexes(FUTURO) }, { kind: 'random' }, NEVER)).toEqual({ ok: false, refusal })
    expect(resolveReveal({ phase, phrase: FUTURO, revealed: [] }, { kind: 'tile', tile: 0 }, NEVER)).toEqual({ ok: false, refusal })
  })
})

describe('Player boundary in Reveal Rounds', () => {
  type ContextOptions = {
    phase: RevealPhase
    currentPlayerId?: string | null
    status?: 'active' | 'ended'
    playerStatus?: PlayerActionContext['playerStatus']
  }
  const context = ({ phase, currentPlayerId = 'me', status = 'active', playerStatus = 'active' }: ContextOptions): PlayerActionContext => ({
    playerStatus,
    playerId: 'me',
    round: { status, mode: 'reveal_rounds', currentPlayerId },
    classic: null,
    reveal: revealState({ phase, cycle: 1, turnSeconds: 10, queue: ['other', 'me'], queuePos: 1 })
  })

  it.each([
    { phase: 'player_turn', currentPlayerId: 'me', status: 'active', expected: null },
    { phase: 'awaiting_judgement', currentPlayerId: 'me', status: 'active', expected: 'AWAITING_JUDGEMENT' },
    { phase: 'player_turn', currentPlayerId: 'other', status: 'active', expected: 'NOT_YOUR_TURN' },
    { phase: 'awaiting_judgement', currentPlayerId: 'other', status: 'active', expected: 'NOT_YOUR_TURN' },
    { phase: 'between_cycles', currentPlayerId: null, status: 'active', expected: 'NOT_YOUR_TURN' },
    { phase: 'between_cycles', currentPlayerId: 'me', status: 'active', expected: 'NO_ACTIVE_CYCLE' },
    { phase: 'round_ended', currentPlayerId: 'me', status: 'active', expected: 'NO_ACTIVE_CYCLE' },
    { phase: 'round_ended', currentPlayerId: null, status: 'ended', expected: 'NO_ACTIVE_ROUND' }
  ] as const)('VOGLIO RISPONDERE during $phase (current: $currentPlayerId, round $status) → $expected', ({ phase, currentPlayerId, status, expected }) => {
    const ctx = context({ phase, currentPlayerId, status })
    expect(authorizePlayerAction(ctx, 'solution:attempt')).toBe(expected)
    expect(playerAvailability(ctx).solve).toEqual({ allowed: expected === null, reason: expected })
  })

  it('refuses a disabled or eliminated player first', () => {
    expect(authorizePlayerAction(context({ phase: 'player_turn', playerStatus: 'disabled' }), 'solution:attempt')).toBe('PLAYER_DISABLED')
    expect(authorizePlayerAction(context({ phase: 'player_turn', playerStatus: 'eliminated' }), 'solution:attempt')).toBe('PLAYER_ELIMINATED')
  })

  it.each(PLAYER_ACTIONS.filter((action): action is Exclude<PlayerAction, 'solution:attempt'> => action !== 'solution:attempt'))(
    '%s is not part of the mode (ACTION_NOT_IN_MODE), in every phase of the own turn',
    (action) => {
      for (const phase of ['player_turn', 'awaiting_judgement', 'between_cycles'] as const) {
        expect(authorizePlayerAction(context({ phase }), action, { letter: 'R', useFreeVowel: false, tile: 1 })).toBe('ACTION_NOT_IN_MODE')
      }
    }
  )

  it('availability: only the answer, never the wheel, letters, vowels or bonuses', () => {
    const actions = playerAvailability(context({ phase: 'player_turn' }))
    expect(actions.phase).toBeNull()
    expect(actions.solve).toEqual({ allowed: true, reason: null })
    expect(actions.spin).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE' })
    expect(actions.consonant).toMatchObject({ allowed: false, reason: 'ACTION_NOT_IN_MODE', usedConsonants: [] })
    expect(actions.vowel).toMatchObject({ allowed: false, state: 'unavailable', cost: null })
    expect(actions.joker.activate).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE' })
    expect(actions.joker.select).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE' })
    expect(actions.double.arm).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE' })
  })

  it('derives the Player screen state from the server turn', () => {
    expect(playerViewState(context({ phase: 'player_turn' }))).toBe('my_turn')
    expect(playerViewState(context({ phase: 'player_turn', currentPlayerId: 'other' }))).toBe('waiting')
    expect(playerViewState(context({ phase: 'between_cycles', currentPlayerId: null }))).toBe('waiting')
    expect(playerViewState(context({ phase: 'round_ended', currentPlayerId: null, status: 'ended' }))).toBe('round_ended')
  })
})

describe('Reveal Rounds Host intents', () => {
  const letter = HostGameIntentSchemas['reveal:letter']
  const cycleStart = HostGameIntentSchemas['reveal:cycle-start']
  const cycleEnd = HostGameIntentSchemas['reveal:cycle-end']

  it('registers the three reveal intents', () => {
    expect(HOST_GAME_INTENTS).toEqual(expect.arrayContaining(['reveal:letter', 'reveal:cycle-start', 'reveal:cycle-end', 'solution:judge']))
  })

  it('reveal:letter accepts a letter A–Z, a tile number or a random request', () => {
    for (const payload of [{ kind: 'letter', letter: 'E' }, { kind: 'letter', letter: 'Z' }, { kind: 'tile', tile: 1 }, { kind: 'tile', tile: 500 }, { kind: 'random' }]) {
      expect(letter.safeParse(envelope(payload)).success).toBe(true)
    }
  })

  it.each([
    { kind: 'letter', letter: 'e' },
    { kind: 'letter', letter: 'È' },
    { kind: 'letter', letter: 'EE' },
    { kind: 'letter', letter: '1' },
    { kind: 'letter', letter: '' },
    { kind: 'letter' },
    { kind: 'letter', letter: 'E', indexes: [0] },
    { kind: 'tile', tile: 0 },
    { kind: 'tile', tile: 501 },
    { kind: 'tile', tile: 1.5 },
    { kind: 'tile', tile: '2' },
    { kind: 'tile', tile: 2, letter: 'A' },
    { kind: 'random', letter: 'A' },
    { kind: 'random', seed: 42 },
    { kind: 'all' },
    {}
  ])('reveal:letter rejects the forged or malformed payload %j', (payload) => {
    expect(letter.safeParse(envelope(payload)).success).toBe(false)
  })

  it('reveal:letter rejects extra envelope fields (identity is never a payload field)', () => {
    expect(letter.safeParse({ ...envelope({ kind: 'random' }), playerId: 'p1' }).success).toBe(false)
    expect(letter.safeParse({ ...envelope({ kind: 'random' }), role: 'host' }).success).toBe(false)
  })

  it.each([...REVEAL_TIMER_PRESETS, 3, 45, 300])('reveal:cycle-start accepts %d s', (seconds) => {
    expect(cycleStart.safeParse(envelope({ seconds })).success).toBe(true)
  })

  it.each([2, 301, 0, -5, 10.5, '10', null])('reveal:cycle-start rejects %j s', (seconds) => {
    expect(cycleStart.safeParse(envelope({ seconds })).success).toBe(false)
  })

  it('reveal:cycle-start and reveal:cycle-end reject forged fields', () => {
    expect(cycleStart.safeParse(envelope({})).success).toBe(false)
    expect(cycleStart.safeParse(envelope({ seconds: 10, queue: ['p2', 'p1'] })).success).toBe(false)
    expect(cycleStart.safeParse(envelope({ seconds: 10, firstPlayerId: 'p2' })).success).toBe(false)
    expect(cycleEnd.safeParse(envelope({})).success).toBe(true)
    expect(cycleEnd.safeParse(envelope({ cycle: 2 })).success).toBe(false)
  })

  it('solution:judge carries only the verdict, never a prize or a player', () => {
    const judge = HostGameIntentSchemas['solution:judge']
    expect(judge.safeParse(envelope({ verdict: 'correct' })).success).toBe(true)
    expect(judge.safeParse(envelope({ verdict: 'wrong' })).success).toBe(true)
    expect(judge.safeParse(envelope({ verdict: 'correct', prize: 5000 })).success).toBe(false)
    expect(judge.safeParse(envelope({ verdict: 'correct', playerId: 'p1' })).success).toBe(false)
  })

  it('round config: revealPrize is optional and bounded to 0…100.000', () => {
    const config = { mode: 'reveal_rounds', language: 'it', difficulty: 'easy', tag: null, allowRepeat: false, plannedRounds: null }
    expect(RoundConfigSchema.safeParse(config).success).toBe(true)
    for (const revealPrize of [0, 100, 1000, MAX_REVEAL_PRIZE]) expect(RoundConfigSchema.safeParse({ ...config, revealPrize }).success).toBe(true)
    for (const revealPrize of [-1, MAX_REVEAL_PRIZE + 1, 999.5, '1000', null]) expect(RoundConfigSchema.safeParse({ ...config, revealPrize }).success).toBe(false)
  })
})

describe('Reveal Rounds projections', () => {
  const PHRASE = 'RITORNO AL FUTURO'
  const NOW = 1_700_000_000_000
  const NO_BONUSES = { joker: 0, shield: 0, free_vowel: 0, double: 0 }
  const HIDDEN = ['R', 'I', 'T', 'N', 'A', 'L', 'F', 'U']

  function round(overrides: Partial<RoundRecord> = {}, reveal: Partial<RevealState> = {}): RoundRecord {
    return {
      id: 'round-9',
      ordinal: 1,
      mode: 'reveal_rounds',
      status: 'active',
      phraseId: 'it-easy-000777',
      language: 'it',
      phraseText: PHRASE,
      category: 'Cinema e film',
      hints: [{ id: 'h1', text: 'Una DeLorean molto famosa.', enabled: true }],
      selectedHintId: null,
      currentPlayerId: 'p2',
      revealed: indexesOfLetters(PHRASE, ['O']),
      usedLetters: ['O'],
      timer: { durationMs: 15_000, endsAtMs: NOW + 9_000, remainingMs: null },
      engine: engineRecord({ wheel: null, activeBonusTypes: [], lastEvent: { seq: 4, playerId: 'p2', event: { kind: 'cycle_start', cycle: 1, seconds: 15 } } }),
      reveal: revealState({ phase: 'player_turn', cycle: 1, turnSeconds: 15, queue: ['p1', 'p2', 'p3'], queuePos: 1, prize: 2500, ...reveal }),
      flash: null,
      timed: null,
      ...overrides
    }
  }

  function state(record: RoundRecord | null = round()): GameStateRecord {
    return {
      game: { id: 'game-1', code: 'ABCDEF', status: 'playing', revision: 12, vowelCost: 500, showHints: true, plannedRounds: 3, roundsPlayed: 1 },
      players: [
        { id: 'p1', username: 'Anna', status: 'active', connected: true, score: 0, roundScore: 0, turnOrder: 1, joinedAt: 't1', bonuses: NO_BONUSES },
        { id: 'p2', username: 'Bruno', status: 'active', connected: true, score: 0, roundScore: 0, turnOrder: 2, joinedAt: 't2', bonuses: NO_BONUSES },
        { id: 'p3', username: 'Carla', status: 'active', connected: false, score: 0, roundScore: 0, turnOrder: 3, joinedAt: 't3', bonuses: NO_BONUSES },
        { id: 'p4', username: 'Dario', status: 'disabled', connected: true, score: 0, roundScore: 0, turnOrder: 4, joinedAt: 't4', bonuses: NO_BONUSES },
        { id: 'p5', username: 'Elena', status: 'eliminated', connected: false, score: 0, roundScore: 0, turnOrder: 5, joinedAt: 't5', bonuses: NO_BONUSES }
      ],
      round: record
    }
  }

  const board = (record: GameStateRecord) => toBoardGameSnapshot(record, { hostConnected: true, nowMs: NOW })
  const host = (record: GameStateRecord) =>
    toHostGameSnapshot(record, {
      nowMs: NOW,
      joinUrl: 'http://192.168.1.10:3000/join',
      joinUrlSource: 'lan',
      boardUrl: 'http://192.168.1.10:3000/board',
      catalog: { origin: 'none', sources: [], audiences: emptyAudienceSummaries(), wheels: [] },
      undo: { available: false, label: null },
      hintUsage: new Map()
    })

  /** The Player legitimately knows the game id (intent envelope); nobody else's id, the round, the phrase or the hints. */
  const expectNoSecrets = (json: string, gameIdAllowed = false) => {
    for (const secret of [PHRASE, 'RITORNO', 'FUTURO', 'Una DeLorean', 'round-9', 'it-easy-000777']) expect(json).not.toContain(secret)
    if (!gameIdAllowed) expect(json).not.toContain('game-1')
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'h1']) expect(json).not.toContain(`"${id}"`)
    for (const letter of HIDDEN) expect(json).not.toContain(`"letter":"${letter}"`)
  }

  it('Board: cycle state with usernames and badges, masked phrase, never ids or the solution', () => {
    const snapshot = board(state())
    expectNoSecrets(JSON.stringify(snapshot))
    expect(snapshot.round).toMatchObject({ mode: 'reveal_rounds', status: 'active', currentTurn: 'Bruno', winner: null, wheel: null, engine: null, vowelCost: null })
    expect(snapshot.round?.phrase.revealedCount).toBe(3)
    expect(snapshot.round?.reveal).toEqual({
      phase: 'player_turn',
      cycle: 1,
      seconds: 15,
      prize: 2500,
      players: [
        { username: 'Anna', state: 'done' },
        { username: 'Bruno', state: 'current' },
        { username: 'Carla', state: 'waiting' }
      ],
      lastEvent: { seq: 4, username: 'Bruno', event: { kind: 'cycle_start', cycle: 1, seconds: 15 } }
    })
  })

  it('Board: the cycle lists players in queue order and never an eliminated player', () => {
    const snapshot = board(state(round({ currentPlayerId: 'p3' }, { queue: ['p3', 'p5', 'p1', 'p2'], queuePos: 0 })))
    expect(snapshot.round?.reveal?.players).toEqual([
      { username: 'Carla', state: 'current' },
      { username: 'Anna', state: 'waiting' },
      { username: 'Bruno', state: 'waiting' }
    ])
    expect(JSON.stringify(snapshot)).not.toContain('Elena')
  })

  it('Board: while awaiting judgement the timer is frozen and the phrase stays masked', () => {
    const frozen = round({ timer: { durationMs: 15_000, endsAtMs: null, remainingMs: 6_000 } }, { phase: 'awaiting_judgement' })
    const snapshot = board(state(frozen))
    expectNoSecrets(JSON.stringify(snapshot))
    expect(snapshot.round?.reveal).toMatchObject({ phase: 'awaiting_judgement', players: [{ state: 'done' }, { state: 'current' }, { state: 'waiting' }] })
    expect(snapshot.round?.timer).toMatchObject({ status: 'paused', remainingMs: 6_000 })
  })

  it('Board: an active round stays masked even with a winner recorded', () => {
    const snapshot = board(state(round({ engine: engineRecord({ wheel: null, activeBonusTypes: [], winnerPlayerId: 'p2' }) })))
    expect(snapshot.round?.phrase.revealedCount).toBe(3)
    expect(snapshot.round?.winner).toBeNull()
  })

  it('after CORRETTA (round ended with a winner) the whole phrase and the winner are shown', () => {
    const solved = round(
      {
        status: 'ended',
        currentPlayerId: null,
        timer: { durationMs: null, endsAtMs: null, remainingMs: null },
        engine: engineRecord({
          wheel: null,
          activeBonusTypes: [],
          winnerPlayerId: 'p2',
          lastEvent: { seq: 9, playerId: 'p2', event: { kind: 'reveal_judgement', verdict: 'correct', prize: 2500 } }
        })
      },
      { phase: 'round_ended' }
    )
    const snapshot = board(state(solved))
    const phrase = snapshot.round?.phrase
    expect(phrase?.revealedCount).toBe(phrase?.letterCount)
    expect(phrase?.words.flat().every((tile) => tile.kind !== 'letter' || tile.letter !== null)).toBe(true)
    expect(snapshot.round).toMatchObject({ status: 'ended', winner: 'Bruno', currentTurn: null })
    expect(snapshot.round?.reveal).toMatchObject({
      phase: 'round_ended',
      prize: 2500,
      lastEvent: { seq: 9, username: 'Bruno', event: { kind: 'reveal_judgement', verdict: 'correct', prize: 2500 } }
    })
    expect(JSON.stringify(snapshot)).not.toContain('"p2"')
    expect(toPlayerGameSnapshot(state(solved), 'p1', { nowMs: NOW })?.round?.phrase.revealedCount).toBe(phrase?.letterCount)
    expect(host(state(solved)).round?.winner).toEqual({ playerId: 'p2', username: 'Bruno' })
  })

  it('a manche ended by the Host without a winner keeps the phrase masked', () => {
    const ended = round(
      { status: 'ended', currentPlayerId: null, engine: engineRecord({ wheel: null, activeBonusTypes: [], winnerPlayerId: null }) },
      { phase: 'round_ended' }
    )
    const snapshot = board(state(ended))
    expect(snapshot.round?.phrase.revealedCount).toBe(3)
    expect(snapshot.round?.winner).toBeNull()
    expectNoSecrets(JSON.stringify(snapshot))
  })

  it('Player: same public reveal view, own answer availability, never ids or the solution', () => {
    const bruno = toPlayerGameSnapshot(state(), 'p2', { nowMs: NOW })
    expectNoSecrets(JSON.stringify(bruno), true)
    expect(bruno?.round?.reveal).toEqual(board(state()).round?.reveal)
    expect(bruno?.me.state).toBe('my_turn')
    expect(bruno?.actions.solve).toEqual({ allowed: true, reason: null })
    expect(bruno?.actions.spin).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE' })
    const anna = toPlayerGameSnapshot(state(), 'p1', { nowMs: NOW })
    expect(anna?.me.state).toBe('waiting')
    expect(anna?.actions.solve).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })
    const frozen = toPlayerGameSnapshot(state(round({}, { phase: 'awaiting_judgement' })), 'p2', { nowMs: NOW })
    expect(frozen?.actions.solve).toEqual({ allowed: false, reason: 'AWAITING_JUDGEMENT' })
    const between = toPlayerGameSnapshot(state(round({ currentPlayerId: null, timer: { durationMs: null, endsAtMs: null, remainingMs: null } }, { phase: 'between_cycles' })), 'p2', { nowMs: NOW })
    expect(between?.actions.solve.allowed).toBe(false)
    // The cycle ended at position 1 (e.g. TERMINA GIRO): the third player never played and is not marked done.
    expect(between?.round?.reveal?.players.map((player) => player.state)).toEqual(['done', 'done', 'out'])
  })

  it('a disabled player still queued after the current one is shown out, not waiting (the server skips them)', () => {
    const base = state()
    const disabled = { ...base, players: base.players.map((player) => (player.id === 'p3' ? { ...player, status: 'disabled' as const } : player)) }
    expect(toBoardGameSnapshot(disabled, { hostConnected: true, nowMs: NOW }).round?.reveal?.players.map((player) => player.state)).toEqual(['done', 'current', 'out'])
  })

  it('Host: proposes the previous seconds again, the default 20 s before the first cycle', () => {
    expect(host(state()).round?.reveal).toMatchObject({ proposedSeconds: 15, seconds: 15, prize: 2500, cycle: 1 })
    const first = round({ currentPlayerId: null, timer: { durationMs: null, endsAtMs: null, remainingMs: null }, engine: engineRecord({ wheel: null, activeBonusTypes: [] }) }, {
      phase: 'between_cycles',
      cycle: 0,
      turnSeconds: null,
      queue: [],
      prize: DEFAULT_REVEAL_PRIZE
    })
    expect(host(state(first)).round?.reveal).toEqual({
      phase: 'between_cycles',
      cycle: 0,
      seconds: null,
      prize: DEFAULT_REVEAL_PRIZE,
      players: [],
      lastEvent: null,
      proposedSeconds: DEFAULT_REVEAL_SECONDS
    })
    const after = round({ currentPlayerId: null }, { phase: 'between_cycles', cycle: 3, turnSeconds: 7 })
    expect(host(state(after)).round?.reveal?.proposedSeconds).toBe(7)
  })

  it('Host: sees the solution and the current player; no engine or wheel view in this mode', () => {
    const snapshot = host(state())
    expect(snapshot.round).toMatchObject({ solution: PHRASE, currentTurn: { playerId: 'p2', username: 'Bruno' }, engine: null, wheel: null })
  })

  it('non-reveal events are not projected as the reveal last event', () => {
    const classicEvent = round({
      engine: engineRecord({ wheel: null, activeBonusTypes: [], lastEvent: { seq: 2, playerId: 'p1', event: { kind: 'solution_attempt' } } })
    })
    expect(board(state(classicEvent)).round?.reveal?.lastEvent).toBeNull()
  })

  it('rounds of other modes have no reveal view', () => {
    const classic = round({ mode: 'classic', reveal: null, engine: engineRecord() })
    expect(board(state(classic)).round?.reveal).toBeNull()
    expect(host(state(classic)).round?.reveal).toBeNull()
  })
})
