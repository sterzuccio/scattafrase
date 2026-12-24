import { describe, expect, it } from 'vitest'
import { emptyAudienceSummaries } from '../../shared/game/pool'
import { buildTimeModePayload, defaultTimeModeSetup, flashDisplayPhrase, flashEventText, flashStatusText, lastSolvedText, timedEventText, timedStatusText, timedSummaryText } from '../../app/composables/timeModes'
import type { FlashView, TimedView } from '../../shared/game/contract'
import { letterIndexes, maskPhrase } from '../../shared/game/phrase'
import { resolveTimedRules } from '../../shared/game/timed'
import { toBoardGameSnapshot, toHostGameSnapshot } from '../../server/lib/game/snapshots'
import type { GameStateRecord, RoundRecord } from '../../server/lib/game/state'
import { engineRecord } from '../support/engine-fixtures'

/**
 * Presentation: Host setup validation of the time modes, the local
 * end of a flash window (same window with or without reduced motion: only
 * the animation differs), Italian status/event texts, and the role
 * projections (flashed letters only inside the server window, Timed phrase
 * text only when solved, Host sees everything).
 */

const NOW = 1_700_000_000_000

describe('Host setup of the time modes', () => {
  it('builds the default values and validates every field before the intent', () => {
    const setup = defaultTimeModeSetup()
    expect(buildTimeModePayload('flash', setup)).toEqual({ ok: true, payload: { flash: { tiles: 5, seconds: 3, prize: 1000 } } })
    expect(buildTimeModePayload('flash_progressive', setup)).toEqual({
      ok: true,
      payload: { flash: { seconds: 3, steps: [{ tiles: 3, prize: 5000 }, { tiles: 2, prize: 3000 }, { tiles: 1, prize: 1500 }] } }
    })
    expect(buildTimeModePayload('timed', setup)).toEqual({
      ok: true,
      payload: { timed: { skipAllowed: true, durationSeconds: 90, phraseLimit: 5, revealSeconds: 5, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipPenaltySeconds: 5 } }
    })
    expect(buildTimeModePayload('classic', setup)).toEqual({ ok: true, payload: {} })
    expect(buildTimeModePayload('flash', { ...setup, flashPrize: '1.500' })).toMatchObject({ ok: true, payload: { flash: { prize: 1500 } } })
    expect(buildTimeModePayload('flash', { ...setup, flashTiles: '0' })).toMatchObject({ ok: false })
    expect(buildTimeModePayload('flash', { ...setup, flashSeconds: '16' })).toMatchObject({ ok: false })
    expect(buildTimeModePayload('flash_progressive', { ...setup, flashSteps: [{ tiles: '1', prize: '100' }, { tiles: '1', prize: '200' }] })).toMatchObject({ ok: false, error: expect.stringContaining('non possono crescere') })
    expect(buildTimeModePayload('flash_progressive', { ...setup, flashSteps: [] })).toMatchObject({ ok: false })
    expect(buildTimeModePayload('timed', { ...setup, timedDuration: '20' })).toMatchObject({ ok: false, error: expect.stringContaining('Durata') })
    expect(buildTimeModePayload('timed', { ...setup, timedBonus: 'abc' })).toMatchObject({ ok: false })
  })
})

const flashView = (overrides: Partial<FlashView> = {}): FlashView => ({
  phase: 'open',
  count: 0,
  seconds: 3,
  prize: 1000,
  steps: null,
  endsAt: null,
  answering: null,
  lockedOut: [],
  allLockedOut: false,
  lastEvent: null,
  ...overrides
})

describe('flash window and texts on the client', () => {
  it('hides the flashed letters at the server deadline, before the next snapshot', () => {
    const phrase = maskPhrase('MARE BLU', [0, 1, 2])
    const round = { phrase, status: 'active' as const, flash: flashView({ phase: 'flashing', endsAt: NOW + 3000 }) }
    expect(flashDisplayPhrase(round, NOW + 2999)).toBe(phrase)
    expect(flashDisplayPhrase(round, NOW + 3000).revealedCount).toBe(0)
    // Ended (solved) rounds and other modes are never altered.
    expect(flashDisplayPhrase({ ...round, status: 'ended' }, NOW + 9999)).toBe(phrase)
    expect(flashDisplayPhrase({ phrase, status: 'active', flash: null }, NOW + 9999)).toBe(phrase)
  })

  it('describes the flash state and events in Italian', () => {
    expect(flashStatusText(flashView(), null, 'active', NOW)).toBe("Pronti: l'Host sta per mostrare il flash")
    expect(flashStatusText(flashView({ phase: 'flashing', endsAt: NOW + 1 }), null, 'active', NOW)).toBe('Le lettere sono visibili solo per pochi secondi!')
    expect(flashStatusText(flashView({ phase: 'awaiting_judgement', answering: 'Anna' }), null, 'active', NOW)).toContain('Anna risponde')
    expect(flashStatusText(flashView({ count: 1, steps: [{ tiles: 3, prize: 5000, state: 'current' }, { tiles: 2, prize: 3000, state: 'next' }, { tiles: 1, prize: 1500, state: 'next' }] }), null, 'active', NOW)).toBe('Flash 1 di 3 – Altre lettere tra poco…')
    expect(flashStatusText(flashView({ prize: 3000 }), 'Bruno', 'ended', NOW)).toBe('Risposta corretta! Vince Bruno (+3.000 €)')
    expect(flashEventText(flashView({ lastEvent: { seq: 2, username: null, event: { kind: 'flash_show', count: 2, tiles: 5 } } }))).toBe('Flash 2: 5 caselle')
    expect(flashEventText(flashView({ lastEvent: { seq: 3, username: 'Anna', event: { kind: 'flash_judgement', verdict: 'wrong', prize: 0 } } }))).toContain('aspetta il prossimo flash')
  })
})

const timedView = (overrides: Partial<TimedView> = {}): TimedView => ({
  phase: 'running',
  started: true,
  runner: 'Anna',
  phraseIndex: 2,
  rules: resolveTimedRules(undefined),
  points: 1000,
  solved: 1,
  skipped: 0,
  history: [{ seq: 1, outcome: 'solved', points: 1000, text: 'SOLE' }],
  nextRevealAt: null,
  endReason: null,
  lastEvent: null,
  ...overrides
})

describe('Timed texts', () => {
  it('status, summary, events and the last solved phrase', () => {
    expect(timedStatusText(timedView(), 'active')).toBe('Frase 2 di 5 · Anna · +1.000 €')
    expect(timedStatusText(timedView({ phase: 'awaiting_judgement' }), 'active')).toBe('Anna risponde a voce: tempo fermo')
    expect(timedStatusText(timedView({ phase: 'round_ended', endReason: 'time_up', history: [...timedView().history, { seq: 2, outcome: 'unsolved', points: 0, text: null }] }), 'ended')).toBe(
      'Tempo scaduto. Anna: 1 frase risolta su 2, +1.000 €'
    )
    expect(timedSummaryText(timedView())).toBe('Anna: 1 frase risolta su 1, +1.000 €')
    expect(timedEventText(timedView({ lastEvent: { seq: 4, username: 'Anna', event: { kind: 'timed_judgement', verdict: 'correct', points: 1000, bonusSeconds: 5, penaltySeconds: 0 } } }))).toBe('Risposta corretta! +1.000 €, +5 s')
    expect(timedEventText(timedView({ lastEvent: { seq: 5, username: 'Anna', event: { kind: 'timed_skip', by: 'host', penaltySeconds: 5 } } }))).toBe("Frase passata dall'Host: −5 s")
    expect(lastSolvedText(timedView({ history: [{ seq: 1, outcome: 'solved', points: 1, text: 'SOLE' }, { seq: 2, outcome: 'skipped', points: 0, text: null }] }))).toBe('SOLE')
    expect(lastSolvedText(timedView({ history: [] }))).toBeNull()
  })
})

describe('role projections of the time modes', () => {
  const players = [
    { id: 'p1', username: 'Anna', status: 'active' as const, connected: true, score: 0, roundScore: 0, turnOrder: 1, joinedAt: 't1', bonuses: {} },
    { id: 'p2', username: 'Bruno', status: 'active' as const, connected: true, score: 0, roundScore: 0, turnOrder: 2, joinedAt: 't2', bonuses: {} }
  ]
  const base = (overrides: Partial<RoundRecord>): RoundRecord => ({
    id: 'r1',
    ordinal: 1,
    mode: 'flash',
    status: 'active',
    phraseId: 'it-1',
      language: 'it',
    phraseText: 'MARE BLU',
    category: null,
    hints: [],
    selectedHintId: null,
    currentPlayerId: null,
    revealed: [],
    usedLetters: [],
    timer: { durationMs: null, endsAtMs: null, remainingMs: null },
    engine: engineRecord({ wheel: null, activeBonusTypes: [] }),
    reveal: null,
    flash: null,
    timed: null,
    ...overrides
  })
  const state = (round: RoundRecord): GameStateRecord => ({
    game: { id: 'g1', code: 'ABCDEF', status: 'playing', revision: 3, vowelCost: 500, showHints: false, plannedRounds: null, roundsPlayed: 1 },
    players,
    round
  })
  const words = (phrase: { words: Array<Array<{ kind: string; letter?: string | null }>> } | undefined) =>
    (phrase?.words ?? []).map((word) => word.map((tile) => (tile.kind === 'letter' ? (tile.letter ?? '_') : '')).join(''))

  it('Flash: the flashed letters only inside the server window; the Host also gets the tiles', () => {
    const flashing = base({
      timer: { durationMs: 3000, endsAtMs: NOW + 3000, remainingMs: null },
      flash: { phase: 'flashing', count: 1, tiles: [5, 6, 7], seconds: 3, prize: 1000, steps: null, lockouts: ['p2'], ticks: { base: null, last: null } }
    })
    const board = toBoardGameSnapshot(state(flashing), { hostConnected: true, nowMs: NOW })
    expect(words(board.round?.phrase)).toEqual(['____', 'BLU'])
    expect(board.round?.flash).toMatchObject({ phase: 'flashing', endsAt: NOW + 3000, lockedOut: ['Bruno'], answering: null })
    expect(JSON.stringify(board)).not.toContain('MARE')
    expect(JSON.stringify(board)).not.toContain('"tiles":[')
    // Past the deadline (timer not yet applied): nothing flashed any more.
    expect(words(toBoardGameSnapshot(state(flashing), { hostConnected: true, nowMs: NOW + 3000 }).round?.phrase)).toEqual(['____', '___'])
    const host = toHostGameSnapshot(state(flashing), {
      nowMs: NOW,
      joinUrl: 'u',
      joinUrlSource: 'lan',
      boardUrl: 'b',
      catalog: { origin: 'examples', sources: [], audiences: emptyAudienceSummaries(), wheels: [] },
      undo: { available: false, label: null },
      hintUsage: new Map()
    })
    expect(host.round?.flash).toMatchObject({ tiles: [5, 6, 7], visibleTiles: [5, 6, 7] })
    expect(words(host.round?.phrase)).toEqual(['____', 'BLU'])
  })

  it('Timed: only solved phrase texts reach Board and Player; the current phrase only when the run ended on it solved', () => {
    const config = { ...resolveTimedRules(undefined), language: 'it', difficulty: 'facile', tag: null, allowRepeat: false }
    const history = [
      { seq: 1, phraseId: 'a', text: 'SOLE', outcome: 'solved' as const, points: 1000 },
      { seq: 2, phraseId: 'b', text: 'LUNA PIENA', outcome: 'skipped' as const, points: 0 }
    ]
    const running = base({
      mode: 'timed',
      currentPlayerId: 'p1',
      language: 'it',
      phraseText: 'CIELO BLU',
      timer: { durationMs: 90_000, endsAtMs: NOW + 30_000, remainingMs: null },
      timed: { phase: 'running', config, phraseIndex: 3, nextRevealAtMs: NOW + 2000, revealRemainingMs: null, history, ticks: { base: 1, last: 2 }, startedAtMs: NOW - 60_000 }
    })
    const board = toBoardGameSnapshot(state(running), { hostConnected: true, nowMs: NOW })
    expect(board.round?.timed).toMatchObject({ runner: 'Anna', phraseIndex: 3, points: 1000, solved: 1, skipped: 1, history: [{ text: 'SOLE' }, { text: null }] })
    expect(board.round?.language).toBe('it')
    const { language, ...publicRound } = board.round!
    const json = JSON.stringify({ ...board, round: publicRound })
    for (const secret of ['LUNA', 'PIENA', 'CIELO', 'facile', '"sources"', '"additionalSources"', '"language"']) expect(json).not.toContain(secret)

    const endedUnsolved = { ...running, status: 'ended' as const, timed: { ...running.timed!, phase: 'round_ended' as const, history: [...history, { seq: 3, phraseId: 'c', text: 'CIELO BLU', outcome: 'unsolved' as const, points: 0 }] } }
    expect(words(toBoardGameSnapshot(state(endedUnsolved), { hostConnected: true, nowMs: NOW }).round?.phrase)).toEqual(['_____', '___'])
    const endedSolved = { ...endedUnsolved, timed: { ...endedUnsolved.timed, history: [...history, { seq: 3, phraseId: 'c', text: 'CIELO BLU', outcome: 'solved' as const, points: 1000 }] } }
    expect(words(toBoardGameSnapshot(state(endedSolved), { hostConnected: true, nowMs: NOW }).round?.phrase)).toEqual(['CIELO', 'BLU'])
    expect(letterIndexes('CIELO BLU')).toHaveLength(8)
  })
})
