import { describe, expect, it } from 'vitest'
import { authorizePlayerAction, playerAvailability, type PlayerActionContext } from '../../shared/game/player'
import { RoundConfigSchema } from '../../shared/game/intents'
import { hiddenLetterIndexes } from '../../shared/game/phrase'
import { createSeededRandom } from '../../shared/random'
import {
  TimedConfigSchema,
  canAutoReveal,
  TimedStoredConfigSchema,
  clockRemainingMs,
  pickRevealTile,
  resolveTimedJudgement,
  resolveTimedRules,
  resolveTimedSkip,
  timedDue,
  timedNextDeadline,
  timedRefusal,
  timedRunPoints,
  type TimedState
} from '../../shared/game/timed'

/**
 * Timed pure rules: default values
 * (bonus 0 s, wrong 5 s, skip 5 s), judgement and skip resolution on the
 * overall clock (bonus, penalties, phrase limit, a penalty that empties the
 * clock ends the run), automatic reveal schedule, refusals by phase and the
 * runner-only Player boundary.
 */

const rules = resolveTimedRules(undefined)
const state = (overrides: Partial<TimedState> = {}): TimedState => ({
  phase: 'running',
  config: { ...rules, language: 'it', difficulty: 'facile', tag: null, allowRepeat: false },
  phraseIndex: 1,
  nextRevealAtMs: 5000,
  revealRemainingMs: null,
  history: [],
  ticks: { base: null, last: null },
  startedAtMs: 1,
  ...overrides
})

describe('Timed rules and bounds', () => {
  it('default values: 90 s, 5 phrases, reveal every 5 s, 1.000 €, bonus 0 s, wrong −5 s, skip allowed −5 s', () => {
    expect(rules).toEqual({ durationSeconds: 90, phraseLimit: 5, revealSeconds: 5, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipAllowed: true, skipPenaltySeconds: 5 })
    expect(resolveTimedRules({ bonusSeconds: 10, skipAllowed: false })).toMatchObject({ bonusSeconds: 10, skipAllowed: false, skipPenaltySeconds: 5 })
  })

  it('validates every bound and refuses unknown fields', () => {
    const ok = (value: unknown) => TimedConfigSchema.safeParse(value).success
    expect(ok({ durationSeconds: 30, phraseLimit: 1, revealSeconds: 2, points: 0, bonusSeconds: 0, wrongPenaltySeconds: 0, skipPenaltySeconds: 0, skipAllowed: false })).toBe(true)
    expect(ok({ durationSeconds: 600, phraseLimit: 20, revealSeconds: 30, points: 100_000, bonusSeconds: 60, wrongPenaltySeconds: 60, skipPenaltySeconds: 60 })).toBe(true)
    for (const bad of [
      { durationSeconds: 29 },
      { durationSeconds: 601 },
      { phraseLimit: 0 },
      { phraseLimit: 21 },
      { revealSeconds: 1 },
      { revealSeconds: 31 },
      { points: -1 },
      { points: 100_001 },
      { bonusSeconds: 61 },
      { wrongPenaltySeconds: 61 },
      { skipPenaltySeconds: -1 },
      { skipAllowed: 'yes' },
      { durationSeconds: 90.5 },
      { extra: true }
    ]) {
      expect(ok(bad)).toBe(false)
    }
    expect(TimedStoredConfigSchema.safeParse({ ...rules, language: 'it', difficulty: 'facile', tag: null, allowRepeat: true }).success).toBe(true)
    expect(TimedStoredConfigSchema.safeParse({ ...rules, language: 'it' }).success).toBe(false)
    const base = { mode: 'timed', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }
    expect(RoundConfigSchema.safeParse({ ...base, timed: { phraseLimit: 3 } }).success).toBe(true)
    expect(RoundConfigSchema.safeParse({ ...base, timed: { phraseLimit: 30 } }).success).toBe(false)
  })
})

describe('judgement and skip on the overall clock', () => {
  it('CORRETTA: points + bonus, next phrase, or the end at the phrase limit', () => {
    expect(resolveTimedJudgement({ ...rules, bonusSeconds: 10 }, 1, 'correct', 20_000)).toEqual({ outcome: 'solved', points: 1000, remainingMs: 30_000, next: true, end: null, bonusMs: 10_000, penaltyMs: 0 })
    expect(resolveTimedJudgement(rules, 5, 'correct', 20_000)).toMatchObject({ outcome: 'solved', points: 1000, next: false, end: 'phrase_limit' })
    expect(resolveTimedJudgement({ ...rules, points: 0 }, 1, 'correct', 1)).toMatchObject({ points: 0, next: true, remainingMs: 1 })
  })

  it('ERRATA: time penalty, same phrase; a penalty that reaches zero ends the run at once', () => {
    expect(resolveTimedJudgement(rules, 2, 'wrong', 20_000)).toEqual({ outcome: null, points: 0, remainingMs: 15_000, next: false, end: null, bonusMs: 0, penaltyMs: 5000 })
    expect(resolveTimedJudgement(rules, 2, 'wrong', 5000)).toMatchObject({ outcome: 'unsolved', end: 'penalty', remainingMs: 0 })
    expect(resolveTimedJudgement(rules, 2, 'wrong', 4000)).toMatchObject({ end: 'penalty' })
    expect(resolveTimedJudgement({ ...rules, wrongPenaltySeconds: 0 }, 2, 'wrong', 1)).toMatchObject({ end: null, remainingMs: 1 })
  })

  it('skip: penalty, next phrase (never back), the phrase limit or an empty clock ends the run', () => {
    expect(resolveTimedSkip(rules, 1, 20_000)).toEqual({ outcome: 'skipped', points: 0, remainingMs: 15_000, next: true, end: null, bonusMs: 0, penaltyMs: 5000 })
    expect(resolveTimedSkip(rules, 5, 20_000)).toMatchObject({ outcome: 'skipped', next: false, end: 'phrase_limit' })
    expect(resolveTimedSkip(rules, 1, 5000)).toMatchObject({ outcome: 'skipped', next: false, end: 'penalty' })
    expect(resolveTimedSkip({ ...rules, skipPenaltySeconds: 0 }, 1, 1)).toMatchObject({ next: true, remainingMs: 1 })
  })

  it('run points are the sum of the credited phrases', () => {
    expect(
      timedRunPoints([
        { seq: 1, phraseId: 'a', text: 'A', outcome: 'solved', points: 1000 },
        { seq: 2, phraseId: 'b', text: 'B', outcome: 'skipped', points: 0 },
        { seq: 3, phraseId: 'c', text: 'C', outcome: 'solved', points: 500 }
      ])
    ).toBe(1500)
  })
})

describe('clock, deadlines and automatic reveals', () => {
  it('remaining time, next deadline and what is due', () => {
    expect(clockRemainingMs({ endsAtMs: 10_000, remainingMs: null }, 4000)).toBe(6000)
    expect(clockRemainingMs({ endsAtMs: 10_000, remainingMs: null }, 12_000)).toBe(0)
    expect(clockRemainingMs({ endsAtMs: null, remainingMs: 7000 }, 99_999)).toBe(7000)
    const clock = { endsAtMs: 10_000, remainingMs: null }
    expect(timedNextDeadline(state(), clock)).toBe(5000)
    expect(timedNextDeadline(state({ nextRevealAtMs: 12_000 }), clock)).toBe(10_000)
    expect(timedNextDeadline(state({ nextRevealAtMs: null }), clock)).toBe(10_000)
    expect(timedNextDeadline(state({ phase: 'awaiting_judgement' }), clock)).toBeNull()
    expect(timedNextDeadline(state({ phase: 'ready' }), { endsAtMs: null, remainingMs: null })).toBeNull()
    expect(timedDue(state(), clock, 4999)).toBeNull()
    expect(timedDue(state(), clock, 5000)).toBe('reveal')
    expect(timedDue(state({ nextRevealAtMs: 10_000 }), clock, 10_000)).toBe('clock_end')
    expect(timedDue(state({ phase: 'awaiting_judgement' }), clock, 99_999)).toBeNull()
  })

  it('reveals one random hidden letter tile, never the last hidden one (an unsolved phrase is never disclosed)', () => {
    const phrase = 'LUNA PIENA'
    const hidden = hiddenLetterIndexes(phrase, [0, 1])
    for (let seed = 1; seed <= 20; seed++) expect(hidden).toContain(pickRevealTile(phrase, [0, 1], createSeededRandom(seed)))
    expect(pickRevealTile(phrase, [], { next: () => 0 })).toBe(0)
    expect(canAutoReveal('OK', [])).toBe(true)
    expect(canAutoReveal('OK', [0])).toBe(false)
    expect(pickRevealTile('OK', [0], createSeededRandom(1))).toBeNull()
    expect(pickRevealTile('OK', [0, 1], createSeededRandom(1))).toBeNull()
    expect(canAutoReveal('A', [])).toBe(false)
  })
})

describe('refusals and the runner-only boundary', () => {
  it('by phase: start only when ready, answers and skips only while running, judgement after an answer or directly', () => {
    expect(timedRefusal(state({ phase: 'ready' }), 'start', false)).toBeNull()
    expect(timedRefusal(state(), 'start', false)).toBe('RUN_ACTIVE')
    expect(timedRefusal(state({ phase: 'ready' }), 'attempt', false)).toBe('RUN_NOT_STARTED')
    expect(timedRefusal(state({ phase: 'ready' }), 'skip', false)).toBe('RUN_NOT_STARTED')
    expect(timedRefusal(state({ phase: 'ready' }), 'judge', false)).toBe('NO_PENDING_SOLUTION')
    expect(timedRefusal(state(), 'attempt', false)).toBeNull()
    expect(timedRefusal(state(), 'judge', false)).toBeNull()
    expect(timedRefusal(state(), 'attempt', true)).toBe('TIME_EXPIRED')
    expect(timedRefusal(state(), 'skip', false)).toBeNull()
    expect(timedRefusal(state({ config: { ...state().config, skipAllowed: false } }), 'skip', false)).toBe('SKIP_NOT_ALLOWED')
    expect(timedRefusal(state({ phase: 'awaiting_judgement' }), 'judge', true)).toBeNull()
    expect(timedRefusal(state({ phase: 'awaiting_judgement' }), 'attempt', false)).toBe('AWAITING_JUDGEMENT')
    expect(timedRefusal(state({ phase: 'awaiting_judgement' }), 'skip', false)).toBe('AWAITING_JUDGEMENT')
    expect(timedRefusal(state({ phase: 'round_ended' }), 'judge', false)).toBe('NO_ACTIVE_ROUND')
  })

  it('only the runner answers or skips; other actions are not in the mode', () => {
    const context = (timed: TimedState, playerId = 'runner'): PlayerActionContext => ({
      playerStatus: 'active',
      playerId,
      round: { status: 'active', mode: 'timed', currentPlayerId: 'runner' },
      classic: null,
      timed
    })
    expect(authorizePlayerAction(context(state()), 'solution:attempt')).toBeNull()
    expect(authorizePlayerAction(context(state()), 'phrase:skip')).toBeNull()
    expect(authorizePlayerAction(context(state(), 'other'), 'solution:attempt')).toBe('NOT_YOUR_TURN')
    expect(authorizePlayerAction(context(state(), 'other'), 'phrase:skip')).toBe('NOT_YOUR_TURN')
    expect(authorizePlayerAction(context(state()), 'wheel:spin-request')).toBe('ACTION_NOT_IN_MODE')
    expect(authorizePlayerAction(context(state()), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toBe('ACTION_NOT_IN_MODE')
    expect(authorizePlayerAction(context(state({ phase: 'ready' })), 'solution:attempt')).toBe('RUN_NOT_STARTED')
    expect(playerAvailability(context(state())).skip).toEqual({ allowed: true, reason: null, allowedInRun: true })
    // Classic modes never accept the Timed skip.
    expect(
      authorizePlayerAction({ playerStatus: 'active', playerId: 'runner', round: { status: 'active', mode: 'reveal_rounds', currentPlayerId: 'runner' }, classic: null }, 'phrase:skip')
    ).toBe('ACTION_NOT_IN_MODE')
  })
})

describe('example game definitions (examples/games) mirror the default values', () => {
  it('Timed, Flash and Flash Progressive examples never drift from the engine defaults', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolveFlashConfig } = await import('../../shared/game/flash')
    const read = (name: string) => JSON.parse(readFileSync(new URL(`../../examples/games/${name}.json`, import.meta.url), 'utf8')) as { rules: Record<string, unknown> }
    const timed = read('timed').rules
    expect({
      durationSeconds: timed.duration_seconds,
      phraseLimit: timed.phrase_limit,
      revealSeconds: timed.reveal_seconds,
      points: timed.points,
      bonusSeconds: timed.bonus_seconds,
      wrongPenaltySeconds: timed.wrong_penalty_seconds,
      skipAllowed: timed.skip_allowed,
      skipPenaltySeconds: timed.skip_penalty_seconds
    }).toEqual(resolveTimedRules(undefined))
    const flash = read('flash').rules
    expect({ tiles: flash.flash_tiles, seconds: flash.flash_seconds, prize: flash.prize, steps: null }).toEqual(resolveFlashConfig('flash', undefined))
    const progressive = read('flash_progressive').rules
    expect(progressive.steps).toEqual(resolveFlashConfig('flash_progressive', undefined).steps)
    expect(progressive.flash_seconds).toBe(resolveFlashConfig('flash_progressive', undefined).seconds)
  })
})

describe('autonomous ticks and stale Player actions', () => {
  it('accepts an older revision only when every later revision is an autonomous tick', async () => {
    const { afterTick, onlyTicksSince, NO_TICKS } = await import('../../shared/game/timer')
    // Revision 10 produced by a Host/Player mutation; ticks at 10→11 and 11→12.
    const one = afterTick(NO_TICKS, 10)
    expect(one).toEqual({ base: 10, last: 11 })
    const two = afterTick(one, 11)
    expect(two).toEqual({ base: 10, last: 12 })
    expect(onlyTicksSince(two, 12, 12)).toBe(true)
    expect(onlyTicksSince(two, 12, 10)).toBe(true)
    expect(onlyTicksSince(two, 12, 11)).toBe(true)
    expect(onlyTicksSince(two, 12, 9)).toBe(false)
    // A non-autonomous mutation after the ticks (revision 13): everything before it is stale.
    expect(onlyTicksSince(two, 13, 12)).toBe(false)
    // A new tick after that mutation starts a new chain from 13.
    expect(afterTick(two, 13)).toEqual({ base: 13, last: 14 })
    expect(onlyTicksSince(afterTick(two, 13), 14, 12)).toBe(false)
    expect(onlyTicksSince(NO_TICKS, 5, 4)).toBe(false)
    expect(onlyTicksSince(NO_TICKS, 5, 5)).toBe(true)
  })
})
