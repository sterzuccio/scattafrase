import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROGRESSIVE_STEPS,
  FlashConfigSchema,
  currentFlashPrize,
  cumulativeStepTiles,
  flashBuzzRefusal,
  flashJudgeRefusal,
  flashStepState,
  flashShowRefusal,
  flashTilesOf,
  flashWindowOpen,
  hideFlashLetters,
  isFlashMode,
  progressiveTileTotal,
  resolveFlashConfig,
  selectFlashTiles,
  stepsAreNonIncreasing,
  type FlashState
} from '../../shared/game/flash'
import { letterIndexes, maskPhrase } from '../../shared/game/phrase'
import { authorizePlayerAction, playerAvailability, playerViewState, type PlayerActionContext } from '../../shared/game/player'
import { HostGameIntentSchemas, RoundConfigSchema } from '../../shared/game/intents'
import { createSeededRandom } from '../../shared/random'

/**
 * Flash / Flash Progressive pure rules: random distinct letter tiles, replayed set vs cumulative
 * steps, prize of the current step, Host show/judge refusals, buzz-in
 * boundary without turn, lockouts, and the local end of a flash window.
 */

const PHRASE = "L'ORO È OK"
const flash = (overrides: Partial<FlashState> = {}): FlashState => ({ phase: 'open', count: 0, tiles: [], seconds: 3, prize: 1000, steps: null, lockouts: [], ticks: { base: null, last: null }, ...overrides })
const progressive = (overrides: Partial<FlashState> = {}): FlashState => flash({ prize: null, steps: DEFAULT_PROGRESSIVE_STEPS.map((step) => ({ ...step })), ...overrides })

describe('flash tiles', () => {
  it('draws distinct letter tiles only, capped by the phrase, reproducibly with the injected source', () => {
    const letters = letterIndexes(PHRASE)
    for (let seed = 1; seed <= 25; seed++) {
      const tiles = selectFlashTiles(PHRASE, 4, createSeededRandom(seed))
      expect(tiles).toHaveLength(4)
      expect(new Set(tiles).size).toBe(4)
      expect(tiles.every((index) => letters.includes(index))).toBe(true)
      expect(selectFlashTiles(PHRASE, 4, createSeededRandom(seed))).toEqual(tiles)
    }
    // Never the whole phrase: at least one letter tile is never flashed (the solution never reaches Board/Player during the manche).
    const capped = selectFlashTiles(PHRASE, 50, createSeededRandom(3))
    expect(capped).toHaveLength(letters.length - 1)
    expect(capped.every((index) => letters.includes(index))).toBe(true)
    expect(selectFlashTiles('OK', 20, createSeededRandom(3))).toHaveLength(1)
    expect(selectFlashTiles('A', 20, createSeededRandom(3))).toEqual([])
    expect(selectFlashTiles(PHRASE, 0, createSeededRandom(3))).toEqual([])
    // Source always 0: the first letter tiles in reading order.
    expect(selectFlashTiles(PHRASE, 3, { next: () => 0 })).toEqual(letters.slice(0, 3))
  })

  it('Flash replays the same set; Flash Progressive shows the cumulative tiles of steps 1…K', () => {
    const tiles = [9, 8, 7, 6, 5, 4]
    expect(flashTilesOf(flash({ tiles, count: 1 }))).toEqual(tiles)
    expect(flashTilesOf(flash({ tiles, count: 7 }))).toEqual(tiles)
    expect(flashTilesOf(progressive({ tiles, count: 0 }))).toEqual([])
    expect(flashTilesOf(progressive({ tiles, count: 1 }))).toEqual([9, 8, 7])
    expect(flashTilesOf(progressive({ tiles, count: 2 }))).toEqual([9, 8, 7, 6, 5])
    expect(flashTilesOf(progressive({ tiles, count: 3 }))).toEqual(tiles)
    expect(progressiveTileTotal(DEFAULT_PROGRESSIVE_STEPS)).toBe(6)
    expect(cumulativeStepTiles(DEFAULT_PROGRESSIVE_STEPS, 2)).toBe(5)
  })
})

describe('configuration and prize', () => {
  it('default values: Flash 5 tiles, 3 s, 1.000 €; Flash Progressive +3/5.000, +2/3.000, +1/1.500', () => {
    expect(resolveFlashConfig('flash', undefined)).toEqual({ tiles: 5, seconds: 3, prize: 1000, steps: null })
    expect(resolveFlashConfig('flash_progressive', undefined)).toEqual({
      tiles: 6,
      seconds: 3,
      prize: null,
      steps: [
        { tiles: 3, prize: 5000 },
        { tiles: 2, prize: 3000 },
        { tiles: 1, prize: 1500 }
      ]
    })
    expect(resolveFlashConfig('flash', { tiles: 2, seconds: 10, prize: 0 })).toEqual({ tiles: 2, seconds: 10, prize: 0, steps: null })
  })

  it('validates bounds: tiles 1–20, seconds 1–15, prize 0–100.000, 1–6 non-increasing steps', () => {
    const ok = (value: unknown) => FlashConfigSchema.safeParse(value).success
    expect(ok({ tiles: 1, seconds: 1, prize: 0 })).toBe(true)
    expect(ok({ tiles: 20, seconds: 15, prize: 100_000 })).toBe(true)
    for (const bad of [{ tiles: 0 }, { tiles: 21 }, { seconds: 0 }, { seconds: 16 }, { prize: -1 }, { prize: 100_001 }, { tiles: 2.5 }, { extra: 1 }]) expect(ok(bad)).toBe(false)
    expect(ok({ steps: [{ tiles: 1, prize: 100 }] })).toBe(true)
    expect(ok({ steps: Array.from({ length: 6 }, () => ({ tiles: 1, prize: 100 })) })).toBe(true)
    expect(ok({ steps: Array.from({ length: 7 }, () => ({ tiles: 1, prize: 100 })) })).toBe(false)
    expect(ok({ steps: [] })).toBe(false)
    expect(ok({ steps: [{ tiles: 1, prize: 100 }, { tiles: 1, prize: 200 }] })).toBe(false)
    expect(stepsAreNonIncreasing([{ tiles: 1, prize: 5 }, { tiles: 1, prize: 5 }, { tiles: 1, prize: 0 }])).toBe(true)
    const base = { mode: 'flash', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }
    expect(RoundConfigSchema.safeParse({ ...base, flash: { tiles: 4 } }).success).toBe(true)
    expect(RoundConfigSchema.safeParse({ ...base, flash: { tiles: 99 } }).success).toBe(false)
    for (const intent of ['flash:show', 'timed:start', 'timed:skip'] as const) {
      expect(HostGameIntentSchemas[intent].safeParse({ gameId: 'g', requestId: 'request-0001', expectedRevision: 0, payload: {} }).success).toBe(true)
      expect(HostGameIntentSchemas[intent].safeParse({ gameId: 'g', requestId: 'request-0001', expectedRevision: 0, payload: { tiles: [1] } }).success).toBe(false)
    }
  })

  it('CORRETTA pays the Flash prize, or the activated step (0 € before step 1; the last after all)', () => {
    expect(currentFlashPrize(flash({ prize: 2500 }))).toBe(2500)
    expect(currentFlashPrize(flash({ prize: 2500, count: 0 }))).toBe(2500)
    expect(currentFlashPrize(progressive({ count: 0 }))).toBe(0)
    expect(currentFlashPrize(progressive({ count: 1 }))).toBe(5000)
    expect(currentFlashPrize(progressive({ count: 2 }))).toBe(3000)
    expect(currentFlashPrize(progressive({ count: 3 }))).toBe(1500)
    expect(currentFlashPrize(progressive({ count: 0, steps: [{ tiles: 1, prize: 9000 }] }))).toBe(0)
  })

  it('no step is current before step 1; afterwards only the activated step is', () => {
    expect([1, 2, 3].map((step) => flashStepState(step, 0))).toEqual(['next', 'next', 'next'])
    expect([1, 2, 3].map((step) => flashStepState(step, 1))).toEqual(['current', 'next', 'next'])
    expect([1, 2, 3].map((step) => flashStepState(step, 2))).toEqual(['done', 'current', 'next'])
    expect([1, 2, 3].map((step) => flashStepState(step, 3))).toEqual(['done', 'done', 'current'])
  })
})

describe('Host and buzz refusals', () => {
  it('a flash starts only when nothing is on screen and nobody answers; progressive steps end', () => {
    expect(flashShowRefusal(flash())).toBeNull()
    expect(flashShowRefusal(flash({ count: 9 }))).toBeNull()
    expect(flashShowRefusal(flash({ phase: 'flashing' }))).toBe('FLASH_ACTIVE')
    expect(flashShowRefusal(flash({ phase: 'awaiting_judgement' }))).toBe('AWAITING_JUDGEMENT')
    expect(flashShowRefusal(flash({ phase: 'round_ended' }))).toBe('NO_ACTIVE_ROUND')
    expect(flashShowRefusal(progressive({ count: 2 }))).toBeNull()
    expect(flashShowRefusal(progressive({ count: 3 }))).toBe('NO_MORE_STEPS')
  })

  it('anyone not locked out may buzz, also during a flash; one judgement per buzz', () => {
    expect(flashBuzzRefusal(flash(), 'p1')).toBeNull()
    expect(flashBuzzRefusal(flash({ phase: 'flashing' }), 'p1')).toBeNull()
    expect(flashBuzzRefusal(flash({ lockouts: ['p1'] }), 'p1')).toBe('LOCKED_OUT')
    expect(flashBuzzRefusal(flash({ lockouts: ['p1'] }), 'p2')).toBeNull()
    expect(flashBuzzRefusal(flash({ phase: 'awaiting_judgement' }), 'p2')).toBe('AWAITING_JUDGEMENT')
    expect(flashBuzzRefusal(flash({ phase: 'round_ended' }), 'p2')).toBe('NO_ACTIVE_ROUND')
    expect(flashJudgeRefusal(flash({ phase: 'awaiting_judgement' }))).toBeNull()
    expect(flashJudgeRefusal(flash())).toBe('NO_PENDING_SOLUTION')
    expect(flashJudgeRefusal(flash({ phase: 'flashing' }))).toBe('NO_PENDING_SOLUTION')
    expect(flashJudgeRefusal(flash({ phase: 'round_ended' }))).toBe('NO_ACTIVE_ROUND')
  })

  it('the Player boundary has no turn in Flash modes and shows buzz_open / locked_out / waiting', () => {
    const context = (state: FlashState, currentPlayerId: string | null = null, mode: 'flash' | 'flash_progressive' = 'flash'): PlayerActionContext => ({
      playerStatus: 'active',
      playerId: 'me',
      round: { status: 'active', mode, currentPlayerId },
      classic: null,
      flash: state
    })
    expect(isFlashMode('flash')).toBe(true)
    expect(isFlashMode('timed')).toBe(false)
    expect(authorizePlayerAction(context(flash()), 'solution:attempt')).toBeNull()
    expect(authorizePlayerAction(context(progressive(), null, 'flash_progressive'), 'solution:attempt')).toBeNull()
    for (const action of ['wheel:spin-request', 'letter:call', 'vowel:purchase', 'joker:activate', 'double:arm', 'phrase:skip'] as const) {
      expect(authorizePlayerAction(context(flash()), action, { letter: 'B', useFreeVowel: false })).toBe('ACTION_NOT_IN_MODE')
    }
    expect(authorizePlayerAction(context(flash({ lockouts: ['me'] })), 'solution:attempt')).toBe('LOCKED_OUT')
    expect(authorizePlayerAction(context(flash({ phase: 'awaiting_judgement' }), 'other'), 'solution:attempt')).toBe('AWAITING_JUDGEMENT')
    expect(authorizePlayerAction({ ...context(flash()), playerStatus: 'disabled' }, 'solution:attempt')).toBe('PLAYER_DISABLED')
    expect(playerViewState(context(flash()))).toBe('buzz_open')
    expect(playerViewState(context(flash({ lockouts: ['me'] })))).toBe('locked_out')
    expect(playerViewState(context(flash({ phase: 'awaiting_judgement' }), 'other'))).toBe('waiting')
    expect(playerViewState(context(flash({ phase: 'awaiting_judgement' }), 'me'))).toBe('my_turn')
    expect(playerAvailability(context(flash({ lockouts: ['me'] }))).solve).toEqual({ allowed: false, reason: 'LOCKED_OUT' })
    expect(playerAvailability(context(flash())).skip).toEqual({ allowed: false, reason: 'ACTION_NOT_IN_MODE', allowedInRun: false })
  })
})

describe('flash window on the client (reduced motion)', () => {
  it('is open strictly before the server deadline, whatever the animation preference', () => {
    expect(flashWindowOpen({ phase: 'flashing', endsAt: 1000 }, 999)).toBe(true)
    expect(flashWindowOpen({ phase: 'flashing', endsAt: 1000 }, 1000)).toBe(false)
    expect(flashWindowOpen({ phase: 'open', endsAt: 1000 }, 0)).toBe(false)
    expect(flashWindowOpen({ phase: 'flashing', endsAt: null }, 0)).toBe(false)
  })

  it('hiding the flash keeps every symbol and the layout, and no letter', () => {
    const shown = maskPhrase(PHRASE, letterIndexes(PHRASE))
    const hidden = hideFlashLetters(shown)
    expect(hidden.letterCount).toBe(shown.letterCount)
    expect(hidden.revealedCount).toBe(0)
    expect(hidden.words.map((word) => word.length)).toEqual(shown.words.map((word) => word.length))
    expect(JSON.stringify(hidden)).not.toMatch(/"letter":"[^"]/)
    expect(hidden.words[0]?.[1]).toEqual({ kind: 'symbol', char: "'" })
  })
})
