import { describe, expect, it } from 'vitest'
import { connectClient, createGame, joinGame, sendIntent, waitFor } from '../support/lobby-server'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'

/**
 * Timed over the real stack (SQLite file + migrations + Socket.IO)
 * with a manual clock and scheduler. Rules: one runner per manche through several phrases under
 * one overall clock, AVVIA TEMPO, one random hidden tile revealed every K
 * seconds (current phrase only), VOGLIO RISPONDERE freezes clock and
 * reveals, CORRETTA credits at once (+ bonus time) and moves on, ERRATA and
 * skip cost time, a penalty that empties the clock ends the run, Termina
 * manche / time up keep the points, unsolved phrases are never disclosed;
 * absolute server deadlines across restarts.
 *
 * Game randomness is 0: phrases come in file order (lowest usage, first of
 * the ties) and every automatic reveal uncovers the first hidden tile.
 */

const h = useModeHarness({
  facile: [
    { id: 'it-timed-1', text: 'Sole', tags: ['cielo'], hints: [{ id: 'h1', text: 'Splende di giorno' }] },
    { id: 'it-timed-2', text: 'Luna piena', tags: ['cielo'] },
    { id: 'it-timed-3', text: 'Cielo blu', tags: ['cielo'] },
    { id: 'it-timed-4', text: 'Vento forte', tags: ['cielo'] }
  ],
  medio: [{ id: 'it-timed-5', text: 'Mare mosso', tags: ['mare'] }]
})

const RULES = { durationSeconds: 60, phraseLimit: 3, revealSeconds: 5, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipAllowed: true, skipPenaltySeconds: 5 }
const TIMED = { mode: 'timed', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null, timed: RULES }
const UNSOLVED = ['LUNA', 'PIENA', 'CIELO', 'VENTO', 'FORTE', 'it-timed-2', 'it-timed-3', 'it-timed-4']

const timedOf = (ctx: ModeCtx) => {
  const timed = h.boardView(ctx).round?.timed
  if (!timed) throw new Error('no timed view')
  return timed
}
const boardWords = (ctx: ModeCtx) => h.wordsOf(h.boardView(ctx).round?.phrase)
const remaining = (ctx: ModeCtx) => {
  const timer = h.boardView(ctx).round?.timer
  if (!timer) return null
  return timer.status === 'running' ? (timer.endsAt ?? 0) - ctx.clock.now() : timer.remainingMs
}
const start = async (ctx: ModeCtx) => expect(await h.act(ctx, ctx.host, 'timed:start', {})).toMatchObject({ ok: true })
const answer = (ctx: ModeCtx, name = 'Anna') => h.act(ctx, h.client(ctx, name), 'solution:attempt', {})
const judge = (ctx: ModeCtx, verdict: 'correct' | 'wrong') => h.act(ctx, ctx.host, 'solution:judge', { verdict })

function expectUndisclosed(ctx: ModeCtx, secrets: string[]): void {
  for (const snapshots of [ctx.board.snapshots, ...Object.values(ctx.players).map((item) => item.snapshots)]) {
    const json = JSON.stringify(snapshots)
    for (const secret of secrets) expect(json).not.toContain(secret)
  }
}

describe('Timed: manche start and AVVIA TEMPO', () => {
  it('starts ready with the runner of the rotation, the full clock idle and nothing scheduled', async () => {
    const ctx = await h.setup({ config: TIMED })
    const host = h.hostView(ctx)
    expect(host.round).toMatchObject({ mode: 'timed', status: 'active', solution: 'SOLE', currentTurn: { username: 'Anna' }, timer: { status: 'idle', durationMs: 60_000 } })
    expect(host.round?.timed).toMatchObject({ phase: 'ready', runner: 'Anna', phraseIndex: 1, rules: RULES, points: 0, solved: 0, skipped: 0, history: [], hostHistory: [] })
    expect(timedOf(ctx)).toMatchObject({ phase: 'ready', started: false, runner: 'Anna', nextRevealAt: null, endReason: null })
    // Before AVVIA TEMPO: no phrase, structure or category before AVVIA TEMPO (the Host keeps them).
    expect(boardWords(ctx)).toEqual([])
    expect(host.round).toMatchObject({ category: 'Cielo' })
    expect(h.playerView(ctx, 'Anna').me.state).toBe('my_turn')
    expect(h.playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'RUN_NOT_STARTED' })
    expect(h.playerView(ctx, 'Bruno').actions.solve).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })
    expect(await answer(ctx)).toMatchObject({ ok: false, code: 'RUN_NOT_STARTED' })
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(await h.act(ctx, ctx.host, 'timed:skip', {})).toMatchObject({ ok: false, code: 'RUN_NOT_STARTED' })
    expect(ctx.scheduler.pending()).toEqual([])
    expect(h.roundRow(ctx)).toMatchObject({ timed_phase: 'ready', timed_phrase_index: 1, timer_duration_ms: 60_000, timer_ends_at_ms: null })
  })

  it('Passa turno changes the runner before the start only, and is not undoable', async () => {
    const ctx = await h.setup({ config: TIMED })
    expect(await h.act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(timedOf(ctx).runner).toBe('Bruno')
    expect(h.hostView(ctx).undo.available).toBe(false)
    await start(ctx)
    expect(await h.act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: false, code: 'RUN_ACTIVE' })
    expect(await h.act(ctx, ctx.host, 'timed:start', {})).toMatchObject({ ok: false, code: 'RUN_ACTIVE' })
    expect(await answer(ctx, 'Anna')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(await answer(ctx, 'Bruno')).toMatchObject({ ok: true })
  })

  it('reveals one random hidden tile every K seconds while the clock runs', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    expect(timedOf(ctx)).toMatchObject({ phase: 'running', nextRevealAt: ctx.clock.now() + 5000, lastEvent: { event: { kind: 'timed_start', durationSeconds: 60 } } })
    expect(remaining(ctx)).toBe(60_000)
    expect(await h.advance(ctx, 4999)).toBe(0)
    expect(await h.advance(ctx, 1)).toBe(1)
    expect(boardWords(ctx)).toEqual(['S___'])
    expect(timedOf(ctx).lastEvent?.event).toEqual({ kind: 'timed_reveal', phraseIndex: 1 })
    await h.advance(ctx, 5000)
    expect(boardWords(ctx)).toEqual(['SO__'])
    expect(h.boardView(ctx).round?.usedLetters).toEqual([])
    expect(h.actions(ctx, 'timed:reveal')).toEqual([
      { kind: 'timed_reveal', phraseIndex: 1, count: 1 },
      { kind: 'timed_reveal', phraseIndex: 1, count: 1 }
    ])
  })
})

describe('Timed: answers, skips, points and penalties', () => {
  it('VOGLIO RISPONDERE freezes clock and reveals; ERRATA costs the penalty and the same phrase continues', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await h.advance(ctx, 7000)
    expect(boardWords(ctx)).toEqual(['S___'])
    expect(await answer(ctx)).toMatchObject({ ok: true })
    expect(timedOf(ctx).phase).toBe('awaiting_judgement')
    expect(h.boardView(ctx).round?.timer).toMatchObject({ status: 'paused', remainingMs: 53_000 })
    expect(h.playerView(ctx, 'Anna').actions.solve.reason).toBe('AWAITING_JUDGEMENT')
    expect(h.playerView(ctx, 'Anna').actions.skip).toMatchObject({ allowed: false, reason: 'AWAITING_JUDGEMENT', allowedInRun: true })
    // Frozen: nothing expires and nothing is revealed, however long the Host takes.
    await h.advance(ctx, 120_000)
    expect(timedOf(ctx).phase).toBe('awaiting_judgement')
    expect(boardWords(ctx)).toEqual(['S___'])
    expect(await judge(ctx, 'wrong')).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phase: 'running', phraseIndex: 1, lastEvent: { event: { kind: 'timed_judgement', verdict: 'wrong', points: 0, bonusSeconds: 0, penaltySeconds: 5 } } })
    expect(remaining(ctx)).toBe(48_000)
    // The reveal interval resumes where it froze (3 s left).
    expect(timedOf(ctx).nextRevealAt).toBe(ctx.clock.now() + 3000)
    await h.advance(ctx, 3000)
    expect(boardWords(ctx)).toEqual(['SO__'])
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
  })

  it('CORRETTA credits the phrase points at once and moves to a fresh phrase; the solved phrase may be shown', async () => {
    const ctx = await h.setup({ config: TIMED })
    expect(await h.act(ctx, ctx.host, 'hint:toggle', { enabled: true })).toMatchObject({ ok: true })
    expect(await h.act(ctx, ctx.host, 'hint:select', { hintId: 'h1' })).toMatchObject({ ok: true })
    // Before AVVIA TEMPO the hint is withheld like the phrase and its category; it arrives with the run start.
    expect(h.boardView(ctx).round?.hint).toEqual({ enabled: true, text: null })
    await start(ctx)
    expect(h.boardView(ctx).round?.hint.text).toBe('Splende di giorno')
    await h.advance(ctx, 5000)
    await answer(ctx)
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: true })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
    const timed = timedOf(ctx)
    expect(timed).toMatchObject({ phase: 'running', phraseIndex: 2, points: 1000, solved: 1, history: [{ seq: 1, outcome: 'solved', points: 1000, text: 'SOLE' }] })
    expect(boardWords(ctx)).toEqual(['____', '_____'])
    expect(h.boardView(ctx).round?.hint).toEqual({ enabled: true, text: null })
    expect(remaining(ctx)).toBe(55_000)
    expect(timed.nextRevealAt).toBe(ctx.clock.now() + 5000)
    expect(h.hostView(ctx).round?.solution).toBe('LUNA PIENA')
    expectUndisclosed(ctx, UNSOLVED)
  })

  it('direct Host judgement while the clock runs, bonus time beyond the duration', async () => {
    const ctx = await h.setup({ config: { ...TIMED, timed: { ...RULES, bonusSeconds: 10 } } })
    await start(ctx)
    await h.advance(ctx, 2000)
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: true })
    expect(remaining(ctx)).toBe(68_000)
    expect(h.boardView(ctx).round?.timer).toMatchObject({ durationMs: 68_000 })
    expect(timedOf(ctx).lastEvent?.event).toEqual({ kind: 'timed_judgement', verdict: 'correct', points: 1000, bonusSeconds: 10, penaltySeconds: 0 })
  })

  it('PASSA FRASE (runner or Host) costs the skip penalty; skipped phrases never return nor appear', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    expect(await h.act(ctx, h.client(ctx, 'Bruno'), 'phrase:skip', {})).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {})).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phraseIndex: 2, skipped: 1, history: [{ seq: 1, outcome: 'skipped', points: 0, text: null }], lastEvent: { event: { kind: 'timed_skip', by: 'runner', penaltySeconds: 5 } } })
    expect(remaining(ctx)).toBe(55_000)
    expect(await h.act(ctx, ctx.host, 'timed:skip', {})).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phraseIndex: 3, skipped: 2 })
    expect(remaining(ctx)).toBe(50_000)
    expect(h.hostView(ctx).round?.timed?.hostHistory.map((entry) => entry.text)).toEqual(['SOLE', 'LUNA PIENA'])
    expectUndisclosed(ctx, ['SOLE', 'LUNA', 'PIENA', 'it-timed-1', 'it-timed-2', 'it-timed-3'])
    // The last allowed phrase skipped: the run ends at the phrase limit.
    await h.act(ctx, ctx.host, 'timed:skip', {})
    expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', winner: null, timer: null })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'phrase_limit', skipped: 3 })
    expect(boardWords(ctx)).toEqual(['_____', '___'])
    expectUndisclosed(ctx, ['CIELO'])
  })

  it('refuses skipping when the Host disabled it', async () => {
    const ctx = await h.setup({ config: { ...TIMED, timed: { ...RULES, skipAllowed: false } } })
    await start(ctx)
    expect(h.playerView(ctx, 'Anna').actions.skip).toEqual({ allowed: false, reason: 'SKIP_NOT_ALLOWED', allowedInRun: false })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {})).toMatchObject({ ok: false, code: 'SKIP_NOT_ALLOWED' })
    expect(await h.act(ctx, ctx.host, 'timed:skip', {})).toMatchObject({ ok: false, code: 'SKIP_NOT_ALLOWED' })
  })

  it('the last phrase solved ends the run at the phrase limit, with the summary and the solved phrase shown', async () => {
    const ctx = await h.setup({ config: { ...TIMED, timed: { ...RULES, phraseLimit: 2 } } })
    await start(ctx)
    await judge(ctx, 'correct')
    await judge(ctx, 'correct')
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 2000, roundScore: 2000 })
    expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', winner: null, timer: null })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'phrase_limit', solved: 2, points: 2000 })
    expect(boardWords(ctx)).toEqual(['LUNA', 'PIENA'])
    expect(h.playerView(ctx, 'Anna').me.state).toBe('round_ended')
    expect(ctx.scheduler.pending().every((task) => task.cleared)).toBe(true)
  })

  it('time up ends the run: current phrase undisclosed, points kept', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await judge(ctx, 'correct')
    await h.advance(ctx, 59_999)
    expect(timedOf(ctx).phase).toBe('running')
    await h.advance(ctx, 1)
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'time_up', history: [{ outcome: 'solved' }, { outcome: 'unsolved', text: null }] })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
    expect(h.boardView(ctx).round?.status).toBe('ended')
    expectUndisclosed(ctx, UNSOLVED)
    expect(h.actions(ctx, 'timed:time-up')).toHaveLength(1)
  })

  it('a penalty that empties the clock ends the run at once', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await h.advance(ctx, 56_000)
    await answer(ctx)
    expect(await judge(ctx, 'wrong')).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'penalty' })
    expect(h.boardView(ctx).round?.status).toBe('ended')
    expectUndisclosed(ctx, ['SOLE'])
  })

  it('Termina manche ends the run and keeps the points; the next Timed manche needs enough new phrases', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await judge(ctx, 'correct')
    expect(await h.act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'host_end', points: 1000 })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
    expectUndisclosed(ctx, UNSOLVED)
    // Two phrases used (solved + interrupted): two new ones are left for a run of three.
    expect(await h.act(ctx, ctx.host, 'round:start', TIMED)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(ctx, ctx.host, 'round:start', { ...TIMED, timed: { ...RULES, phraseLimit: 2 } })).toMatchObject({ ok: true })
    // Manche 2: the next player of the rotation runs; the new manche starts every round balance from zero.
    expect(timedOf(ctx)).toMatchObject({ phase: 'ready', runner: 'Bruno', phraseIndex: 1, points: 0 })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 0 })
  })

  it('a runner disabled before the start passes the run to the next active player; during the run ends it', async () => {
    const ctx = await h.setup({ config: TIMED })
    expect(await h.act(ctx, ctx.host, 'player:disable', { playerId: h.idOf(ctx, 'Anna') })).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phase: 'ready', runner: 'Bruno', lastEvent: { event: { kind: 'timed_runner', reason: 'player_inactive' } } })
    await start(ctx)
    await judge(ctx, 'correct')
    expect(await h.act(ctx, ctx.host, 'player:disable', { playerId: h.idOf(ctx, 'Bruno') })).toMatchObject({ ok: true })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'runner_inactive', points: 1000 })
    expect(h.scores(ctx, 'Bruno')).toEqual({ score: 1000, roundScore: 1000 })
  })

  it('needs enough new phrases for the whole run, unless repeats are allowed', async () => {
    const ctx = await h.setup({ config: null })
    expect(await h.act(ctx, ctx.host, 'game:start', { ...TIMED, timed: { ...RULES, phraseLimit: 5 } })).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(ctx, ctx.host, 'game:start', { ...TIMED, allowRepeat: true, timed: { ...RULES, phraseLimit: 5 } })).toMatchObject({ ok: true })
    for (const timed of [{ durationSeconds: 29 }, { durationSeconds: 601 }, { phraseLimit: 0 }, { phraseLimit: 21 }, { revealSeconds: 1 }, { bonusSeconds: 61 }, { wrongPenaltySeconds: -1 }, { points: 100_001 }]) {
      expect(await h.act(ctx, ctx.host, 'round:start', { ...TIMED, timed })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
  })
})

describe('Timed: restart', () => {
  it('keeps the absolute clock across a restart and ends the run at restart if it expired meanwhile', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await judge(ctx, 'correct')
    await h.restart(ctx, 10_000)
    // The reveal due during the downtime applies at startup; the clock kept running.
    h.runDue(ctx)
    await h.settle(ctx, h.dbRevision(ctx))
    expect(timedOf(ctx)).toMatchObject({ phase: 'running', phraseIndex: 2 })
    expect(remaining(ctx)).toBe(50_000)
    expect(boardWords(ctx)).not.toEqual(['____', '_____'])
    await h.restart(ctx, 60_000)
    h.runDue(ctx)
    await h.settle(ctx, h.dbRevision(ctx))
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'time_up', points: 1000 })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
  })

  it('a frozen answer stays frozen across a long restart', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    await h.advance(ctx, 10_000)
    await answer(ctx)
    await h.restart(ctx, 600_000)
    expect(h.runDue(ctx)).toBe(0)
    expect(timedOf(ctx).phase).toBe('awaiting_judgement')
    expect(h.boardView(ctx).round?.timer).toMatchObject({ status: 'paused', remainingMs: 50_000 })
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: true })
    expect(remaining(ctx)).toBe(50_000)
  })
})

describe('Timed: review regressions', () => {
  it('automatic reveals never uncover the last hidden tile: an unsolved phrase stays undisclosed', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    for (let step = 0; step < 6; step++) await h.advance(ctx, 5000)
    expect(boardWords(ctx)).toEqual(['SOL_'])
    expect(timedOf(ctx).nextRevealAt).toBeNull()
    await h.advance(ctx, 30_000)
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'time_up' })
    expect(boardWords(ctx)).toEqual(['SOL_'])
    expectUndisclosed(ctx, ['SOLE'])
  })

  it('a phrase already played in the run never returns, even with repeats allowed; the run ends when none is left', async () => {
    const ctx = await h.setup({ config: { ...TIMED, difficulty: 'medio', allowRepeat: true, timed: { ...RULES, phraseLimit: 5 } } })
    await start(ctx)
    expect(h.hostView(ctx).round?.solution).toBe('MARE MOSSO')
    await judge(ctx, 'correct')
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
    expect(timedOf(ctx)).toMatchObject({ phase: 'round_ended', endReason: 'no_phrases', solved: 1, history: [{ seq: 1, outcome: 'solved', text: 'MARE MOSSO' }] })
    expect(boardWords(ctx)).toEqual(['MARE', 'MOSSO'])

    const skipping = await h.setup({ config: { ...TIMED, allowRepeat: true, timed: { ...RULES, phraseLimit: 6 } } })
    await start(skipping)
    const seen: string[] = []
    for (let index = 0; index < 4; index++) {
      seen.push(h.hostView(skipping).round?.solution ?? '')
      expect(await h.act(skipping, skipping.host, 'timed:skip', {})).toMatchObject({ ok: true })
    }
    expect(new Set(seen).size).toBe(4)
    expect(timedOf(skipping)).toMatchObject({ phase: 'round_ended', endReason: 'no_phrases', skipped: 4 })
  })

  it('an answer or skip on the current phrase is not refused because an automatic reveal happened in between', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    const seen = h.dbRevision(ctx)
    await h.advance(ctx, 5000)
    expect(h.dbRevision(ctx)).toBe(seen + 1)
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: seen })).toMatchObject({ ok: true })
    // Host judgements stay strictly revision-guarded (idempotent, stale-safe).
    expect(await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' }, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    await judge(ctx, 'correct')
    // A tap seen on the previous phrase is stale once the phrase changed.
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {}, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
  })

  it('a phrase change closes the undo of a hint choice made on the previous phrase', async () => {
    const ctx = await h.setup({ config: TIMED })
    await h.act(ctx, ctx.host, 'hint:toggle', { enabled: true })
    await h.act(ctx, ctx.host, 'hint:select', { hintId: 'h1' })
    await h.act(ctx, ctx.host, 'hint:select', { hintId: null })
    expect(h.hostView(ctx).undo).toMatchObject({ available: true, label: 'Scelta del suggerimento' })
    await start(ctx)
    await h.act(ctx, ctx.host, 'timed:skip', {})
    expect(h.hostView(ctx).undo.available).toBe(false)
    expect(await h.act(ctx, ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
  })

  it('startup recovery of the Timed deadlines skips an unreadable game without blocking the others', async () => {
    const ctx = await h.setup({ config: TIMED })
    await start(ctx)
    const other = await createGame(ctx.server)
    const runner = await joinGame(ctx.server, other.code, 'Zeno')
    const host = await connectClient(ctx.server, { auth: { view: 'host' }, cookie: other.hostCookie })
    await connectClient(ctx.server, { auth: { view: 'player' }, cookie: runner.playerCookie })
    expect(await sendIntent(host, 'game:start', TIMED)).toMatchObject({ ok: true })
    await waitFor(() => (host.snapshots.at(-1) as { status?: string } | undefined)?.status === 'playing')
    expect(await sendIntent(host, 'timed:start', {})).toMatchObject({ ok: true })
    ctx.server.runtime.db.prepare("UPDATE rounds SET timed_config_json = '{}' WHERE id = ?").run(h.roundRow(ctx).id)
    const deadlines = ctx.server.runtime.lobby.timed.deadlines()
    expect(deadlines.map((deadline) => deadline.gameId)).toEqual([other.gameId])
  })
})
