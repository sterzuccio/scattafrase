import { describe, expect, it } from 'vitest'
import { requestId } from '../support/lobby-server'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'

/**
 * Flash and Flash Progressive over the real stack (SQLite file +
 * migrations + Socket.IO) with a manual clock and scheduler.
 * Buzz-in (first committed buzz wins, nobody else while a
 * judgement is pending), N random tiles for a configured window then hidden
 * again, Flash replays the SAME tiles, ERRATA locks out until the next
 * flash/step, fixed Flash prize, progressive cumulative steps with
 * non-increasing prizes and Host-paced FLASH SUCCESSIVO; absolute server
 * deadlines across restarts.
 *
 * Game randomness is 0 (queue empty): the phrase is the only one of its file
 * and the drawn tiles are the first letter tiles of the phrase.
 */

/** "MARE BLU": M0 A1 R2 E3 · B5 L6 U7 (7 letter tiles). */
const FLASH_SOLUTION = 'MARE BLU'
/** "CHI DORME NON PIGLIA PESCI": the first six letter tiles are C H I D O R. */
const PROGRESSIVE_SOLUTION = 'CHI DORME NON PIGLIA PESCI'
const h = useModeHarness({
  facile: [{ id: 'it-flash-1', text: 'Mare blu', tags: ['natura'] }],
  medio: [{ id: 'it-flash-2', text: 'Chi dorme non piglia pesci', tags: ['proverbi'] }]
})

const FLASH = { mode: 'flash', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null, flash: { tiles: 3, seconds: 3, prize: 2000 } }
const PROGRESSIVE = { mode: 'flash_progressive', language: 'it', difficulty: 'medio', tag: null, allowRepeat: false, plannedRounds: null }

const flashOf = (ctx: ModeCtx) => {
  const flash = h.boardView(ctx).round?.flash
  if (!flash) throw new Error('no flash view')
  return flash
}
const boardWords = (ctx: ModeCtx) => h.wordsOf(h.boardView(ctx).round?.phrase)
const show = async (ctx: ModeCtx) => expect(await h.act(ctx, ctx.host, 'flash:show', {})).toMatchObject({ ok: true })
const buzz = (ctx: ModeCtx, name: string) => h.act(ctx, h.client(ctx, name), 'solution:attempt', {})
const judge = (ctx: ModeCtx, verdict: 'correct' | 'wrong') => h.act(ctx, ctx.host, 'solution:judge', { verdict })

/** Board and Player snapshots never carry the full solution, the phrase id, player ids or session tokens. */
function expectNoSecrets(ctx: ModeCtx, solution: string, words: string[]): void {
  const ids = h.hostView(ctx).players.map((player) => player.id)
  const tokens = [ctx.game.hostCookie, ...Object.values(ctx.cookies)].map((cookie) => cookie.split('=').slice(1).join('='))
  for (const snapshots of [ctx.board.snapshots, ...Object.values(ctx.players).map((item) => item.snapshots)]) {
    const json = JSON.stringify(snapshots)
    for (const secret of [solution, ...words, 'it-flash-1', 'it-flash-2', ...ids, ...tokens]) expect(json).not.toContain(secret)
  }
}

describe('Flash: manche start and Host-paced flashes', () => {
  it('starts open with nobody in turn, everybody may buzz, no timer, the Host prize and server-drawn tiles', async () => {
    const ctx = await h.setup({ config: FLASH })
    const host = h.hostView(ctx)
    expect(host.round).toMatchObject({ mode: 'flash', status: 'active', solution: FLASH_SOLUTION, currentTurn: null, timer: null, wheel: null, engine: null, reveal: null })
    expect(host.round?.flash).toMatchObject({ phase: 'open', count: 0, seconds: 3, prize: 2000, steps: null, endsAt: null, answering: null, lockedOut: [], tiles: [0, 1, 2], visibleTiles: [0, 1, 2] })
    expect(boardWords(ctx)).toEqual(['____', '___'])
    expect(flashOf(ctx)).toEqual({ phase: 'open', count: 0, seconds: 3, prize: 2000, steps: null, endsAt: null, answering: null, lockedOut: [], allLockedOut: false, lastEvent: null })
    expect(h.boardView(ctx).players.every((player) => !player.isCurrentTurn)).toBe(true)
    for (const name of ['Anna', 'Bruno', 'Carla']) {
      expect(h.playerView(ctx, name).me.state).toBe('buzz_open')
      expect(h.playerView(ctx, name).actions.solve).toEqual({ allowed: true, reason: null })
    }
    expect(h.roundRow(ctx)).toMatchObject({ flash_phase: 'open', flash_count: 0, flash_tiles_json: '[0,1,2]', flash_seconds: 3, flash_prize: 2000, flash_steps_json: null, current_player_id: null })
    expect(ctx.scheduler.pending()).toEqual([])
  })

  it('shows the selected tiles for the configured window only, then hides them at the server deadline', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    expect(boardWords(ctx)).toEqual(['MAR_', '___'])
    expect(h.wordsOf(h.playerView(ctx, 'Anna').round?.phrase)).toEqual(['MAR_', '___'])
    expect(flashOf(ctx)).toMatchObject({ phase: 'flashing', count: 1, endsAt: ctx.clock.now() + 3000, lastEvent: { event: { kind: 'flash_show', count: 1, tiles: 3 } } })
    expect(h.boardView(ctx).round?.timer).toMatchObject({ status: 'running', durationMs: 3000 })
    expect(h.boardView(ctx).round?.usedLetters).toEqual([])
    // Nothing happens before the deadline.
    expect(await h.advance(ctx, 2999)).toBe(0)
    expect(flashOf(ctx).phase).toBe('flashing')
    expect(await h.advance(ctx, 1)).toBe(1)
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', count: 1, endsAt: null, lastEvent: { event: { kind: 'flash_end', count: 1 } } })
    expect(boardWords(ctx)).toEqual(['____', '___'])
    expect(h.boardView(ctx).round?.timer).toBeNull()
    expect(h.roundRow(ctx)).toMatchObject({ flash_phase: 'open', revealed_json: '[]', used_letters: '', timer_ends_at_ms: null })
    // RIPETI FLASH replays the SAME tiles.
    await show(ctx)
    expect(boardWords(ctx)).toEqual(['MAR_', '___'])
    expect(flashOf(ctx).count).toBe(2)
    expect(await h.act(ctx, ctx.host, 'flash:show', {})).toMatchObject({ ok: false, code: 'FLASH_ACTIVE' })
    expectNoSecrets(ctx, FLASH_SOLUTION, ['BLU'])
    // Audit: counts only, never letters.
    expect(h.actions(ctx, 'flash:show')).toEqual([
      { kind: 'flash_show', count: 1, tiles: 3 },
      { kind: 'flash_show', count: 2, tiles: 3 }
    ])
  })
})

describe('Flash: buzz-in, judgement and lockouts', () => {
  it('a buzz hides a running flash at once and blocks every other buzz until the judgement', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    expect(await buzz(ctx, 'Bruno')).toMatchObject({ ok: true })
    expect(flashOf(ctx)).toMatchObject({ phase: 'awaiting_judgement', answering: 'Bruno', endsAt: null })
    expect(boardWords(ctx)).toEqual(['____', '___'])
    expect(h.boardView(ctx).round?.timer).toBeNull()
    expect(h.boardView(ctx).round?.currentTurn).toBe('Bruno')
    expect(h.playerView(ctx, 'Bruno').me.state).toBe('my_turn')
    expect(h.playerView(ctx, 'Anna').me.state).toBe('waiting')
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: false, code: 'AWAITING_JUDGEMENT' })
    // The deadline armed for the hidden flash never acts.
    const revision = h.dbRevision(ctx)
    await h.advance(ctx, 5000)
    expect(h.dbRevision(ctx)).toBe(revision)
    expect(flashOf(ctx).phase).toBe('awaiting_judgement')
  })

  it('two simultaneous buzzes: exactly one answers', async () => {
    const ctx = await h.setup({ config: FLASH })
    const acks = await Promise.all(['Anna', 'Bruno', 'Carla'].map((name) => buzz(ctx, name)))
    expect(acks.filter((ack) => ack.ok)).toHaveLength(1)
    expect(acks.filter((ack) => !ack.ok).every((ack) => ack.code === 'STALE_REVISION' || ack.code === 'AWAITING_JUDGEMENT')).toBe(true)
    expect(h.roundRow(ctx).current_player_id).not.toBeNull()
    expect(h.actions(ctx, 'solution:attempt')).toHaveLength(1)
  })

  it('ERRATA locks the player out until the next flash; the next flash resets every lockout', async () => {
    const ctx = await h.setup({ config: FLASH })
    await buzz(ctx, 'Anna')
    expect(await judge(ctx, 'wrong')).toMatchObject({ ok: true })
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', answering: null, lockedOut: ['Anna'], lastEvent: { username: 'Anna', event: { kind: 'flash_judgement', verdict: 'wrong', prize: 0 } } })
    expect(h.playerView(ctx, 'Anna').me.state).toBe('locked_out')
    expect(h.playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'LOCKED_OUT' })
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: false, code: 'LOCKED_OUT' })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
    await buzz(ctx, 'Bruno')
    await judge(ctx, 'wrong')
    expect(flashOf(ctx).lockedOut).toEqual(['Anna', 'Bruno'])
    await show(ctx)
    expect(flashOf(ctx).lockedOut).toEqual([])
    expect(h.playerView(ctx, 'Anna').me.state).toBe('buzz_open')
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: true })
  })

  it('CORRETTA credits the Host prize to the solver only, ends the manche and shows the full phrase; judgement is idempotent', async () => {
    const ctx = await h.setup({ config: FLASH })
    await buzz(ctx, 'Carla')
    const id = requestId()
    const first = await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' }, { requestId: id })
    expect(first).toMatchObject({ ok: true })
    // Same requestId: same ack, no second credit.
    expect(await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' }, { requestId: id, expectedRevision: first.revision - 1 })).toEqual(first)
    // A later judgement has nothing to judge.
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(h.scores(ctx, 'Carla')).toEqual({ score: 2000, roundScore: 2000 })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
    const round = h.boardView(ctx).round
    expect(round).toMatchObject({ status: 'ended', winner: 'Carla' })
    expect(h.wordsOf(round?.phrase)).toEqual(['MARE', 'BLU'])
    expect(round?.flash?.lastEvent?.event).toEqual({ kind: 'flash_judgement', verdict: 'correct', prize: 2000 })
    expect(h.playerView(ctx, 'Anna').me.state).toBe('round_ended')
    expect(h.actions(ctx, 'solution:correct')).toHaveLength(1)
  })

  it('refuses judgements without a buzz, Passa turno and actions of other modes', async () => {
    const ctx = await h.setup({ config: FLASH })
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(await h.act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await h.act(ctx, ctx.host, 'timed:start', {})).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await h.act(ctx, ctx.host, 'reveal:cycle-start', { seconds: 5 })).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'letter:call', { letter: 'B' })).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'flash:show', {})).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await h.act(ctx, ctx.board, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('Termina manche: no winner, no prize, the phrase stays hidden', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    expect(await h.act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    const round = h.boardView(ctx).round
    expect(round).toMatchObject({ status: 'ended', winner: null, timer: null })
    expect(h.wordsOf(round?.phrase)).toEqual(['____', '___'])
    expect(h.scores(ctx, 'Anna').score + h.scores(ctx, 'Bruno').score + h.scores(ctx, 'Carla').score).toBe(0)
    expectNoSecrets(ctx, FLASH_SOLUTION, ['BLU'])
  })

  it('a disabled answering player loses the answer (no prize, no lockout) and buzzing reopens', async () => {
    const ctx = await h.setup({ config: FLASH })
    await buzz(ctx, 'Anna')
    expect(await h.act(ctx, ctx.host, 'player:disable', { playerId: h.idOf(ctx, 'Anna') })).toMatchObject({ ok: true })
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', answering: null, lockedOut: [], lastEvent: { username: 'Anna', event: { kind: 'flash_answer_discarded', reason: 'player_inactive' } } })
    expect(h.playerView(ctx, 'Anna').me.state).toBe('disabled')
    expect(await buzz(ctx, 'Bruno')).toMatchObject({ ok: true })
  })
})

describe('Flash: restart and reconnect', () => {
  it('hides a flash whose deadline passed while the server was down, and keeps a pending answer across a restart', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    await h.restart(ctx, 10_000)
    // Startup recovery armed the passed deadline: it applies at once.
    expect(h.runDue(ctx)).toBe(1)
    await h.settle(ctx, h.dbRevision(ctx))
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', endsAt: null })
    expect(boardWords(ctx)).toEqual(['____', '___'])

    await buzz(ctx, 'Bruno')
    await h.restart(ctx)
    expect(flashOf(ctx)).toMatchObject({ phase: 'awaiting_judgement', answering: 'Bruno' })
    expect(h.playerView(ctx, 'Bruno').me.state).toBe('my_turn')
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: true })
    expect(h.scores(ctx, 'Bruno')).toEqual({ score: 2000, roundScore: 2000 })
  })

  it('a running flash survives a short restart with its original deadline', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    const endsAt = flashOf(ctx).endsAt
    await h.restart(ctx, 1000)
    expect(flashOf(ctx)).toMatchObject({ phase: 'flashing', endsAt })
    expect(boardWords(ctx)).toEqual(['MAR_', '___'])
    await h.advance(ctx, 2000)
    expect(flashOf(ctx).phase).toBe('open')
  })
})

describe('Flash Progressive', () => {
  it('uses the default steps 3/2/1 at 5.000/3.000/1.500 €, cumulative tiles, Host-paced, no automatic step', async () => {
    const ctx = await h.setup({ config: PROGRESSIVE })
    // No step is active before the Host's first FLASH SUCCESSIVO, so the current prize is 0 €.
    expect(flashOf(ctx)).toMatchObject({
      phase: 'open',
      count: 0,
      prize: 0,
      steps: [
        { tiles: 3, prize: 5000, state: 'next' },
        { tiles: 2, prize: 3000, state: 'next' },
        { tiles: 1, prize: 1500, state: 'next' }
      ]
    })
    expect(h.hostView(ctx).round?.flash).toMatchObject({ tiles: [0, 1, 2, 4, 5, 6], visibleTiles: [] })
    await show(ctx)
    expect(boardWords(ctx)).toEqual(['CHI', '_____', '___', '______', '_____'])
    expect(flashOf(ctx)).toMatchObject({ count: 1, prize: 5000, steps: [{ state: 'current' }, { state: 'next' }, { state: 'next' }] })
    await h.advance(ctx, 3000)
    expect(boardWords(ctx)).toEqual(['___', '_____', '___', '______', '_____'])
    // No automatic step, however long the wait.
    await h.advance(ctx, 600_000)
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', count: 1, prize: 5000 })
    await show(ctx)
    expect(boardWords(ctx)).toEqual(['CHI', 'DO___', '___', '______', '_____'])
    expect(flashOf(ctx)).toMatchObject({ count: 2, prize: 3000, steps: [{ state: 'done' }, { state: 'current' }, { state: 'next' }] })
    await h.advance(ctx, 3000)
    await show(ctx)
    expect(boardWords(ctx)).toEqual(['CHI', 'DOR__', '___', '______', '_____'])
    expect(flashOf(ctx)).toMatchObject({ count: 3, prize: 1500 })
    await h.advance(ctx, 3000)
    expect(await h.act(ctx, ctx.host, 'flash:show', {})).toMatchObject({ ok: false, code: 'NO_MORE_STEPS' })
    // After the last step the manche stays open at the last prize.
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: true })
    await judge(ctx, 'correct')
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 1500, roundScore: 1500 })
    expect(h.wordsOf(h.boardView(ctx).round?.phrase)).toEqual(PROGRESSIVE_SOLUTION.split(' '))
  })

  it('CORRETTA pays the current step prize; ERRATA locks out until the next step, which resets the lockouts', async () => {
    const ctx = await h.setup({ config: PROGRESSIVE })
    await show(ctx)
    await buzz(ctx, 'Anna')
    await judge(ctx, 'wrong')
    expect(flashOf(ctx).lockedOut).toEqual(['Anna'])
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: false, code: 'LOCKED_OUT' })
    await h.advance(ctx, 3000)
    await show(ctx)
    expect(flashOf(ctx)).toMatchObject({ count: 2, lockedOut: [] })
    await buzz(ctx, 'Anna')
    await judge(ctx, 'correct')
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 3000, roundScore: 3000 })
    expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', winner: 'Anna' })
  })

  it('Before step 1 the current prize is 0 € on Board, Host and Players; buzzing is open; CORRETTA ends the manche crediting 0 €', async () => {
    const ctx = await h.setup({ config: PROGRESSIVE })
    const steps = [
      { tiles: 3, prize: 5000, state: 'next' },
      { tiles: 2, prize: 3000, state: 'next' },
      { tiles: 1, prize: 1500, state: 'next' }
    ]
    for (const view of [h.boardView(ctx), h.hostView(ctx), h.playerView(ctx, 'Anna'), h.playerView(ctx, 'Bruno')]) {
      expect(view.round?.flash).toMatchObject({ phase: 'open', count: 0, prize: 0, steps })
    }
    expect(h.playerView(ctx, 'Anna').me.state).toBe('buzz_open')
    expect(h.playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: true, reason: null })
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(flashOf(ctx)).toMatchObject({ phase: 'awaiting_judgement', answering: 'Anna', prize: 0 })
    expect(await judge(ctx, 'correct')).toMatchObject({ ok: true })
    // Winner recorded, manche ended, normal conclusion (full phrase shown), 0 € credited to nobody.
    expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', winner: 'Anna' })
    expect(h.wordsOf(h.boardView(ctx).round?.phrase)).toEqual(PROGRESSIVE_SOLUTION.split(' '))
    expect(flashOf(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'flash_judgement', verdict: 'correct', prize: 0 } })
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(h.scores(ctx, name)).toEqual({ score: 0, roundScore: 0 })
    expect(h.roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: h.idOf(ctx, 'Anna') })
    expect(h.actions(ctx, 'solution:correct')).toEqual([{ kind: 'flash_judgement', verdict: 'correct', prize: 0 }])
  })

  it('ERRATA before step 1 locks out until step 1; each step pays exactly its own configured prize once activated, never a later one', async () => {
    const steps = [{ tiles: 1, prize: 9000 }, { tiles: 1, prize: 4000 }, { tiles: 1, prize: 0 }]
    const ctx = await h.setup({ config: { ...PROGRESSIVE, flash: { seconds: 2, steps } } })
    expect(flashOf(ctx)).toMatchObject({ count: 0, prize: 0, steps: steps.map((step) => ({ ...step, state: 'next' })) })
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(await judge(ctx, 'wrong')).toMatchObject({ ok: true })
    expect(flashOf(ctx)).toMatchObject({ phase: 'open', count: 0, prize: 0, lockedOut: ['Anna'] })
    expect(h.playerView(ctx, 'Anna').me.state).toBe('locked_out')
    expect(await buzz(ctx, 'Anna')).toMatchObject({ ok: false, code: 'LOCKED_OUT' })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })

    // Step 1 activated: exactly its prize, the lockouts reset, the later steps still not current.
    await show(ctx)
    for (const view of [h.boardView(ctx), h.hostView(ctx), h.playerView(ctx, 'Bruno')]) {
      expect(view.round?.flash).toMatchObject({ count: 1, prize: 9000, lockedOut: [], steps: [{ state: 'current' }, { state: 'next' }, { state: 'next' }] })
    }
    expect(h.playerView(ctx, 'Anna').me.state).toBe('buzz_open')
    await h.advance(ctx, 2000)

    // Step 2: its own prize (4.000 €), not step 1's nor step 3's.
    await show(ctx)
    expect(flashOf(ctx)).toMatchObject({ count: 2, prize: 4000, steps: [{ state: 'done' }, { state: 'current' }, { state: 'next' }] })
    expect(h.hostView(ctx).round?.flash).toMatchObject({ count: 2, prize: 4000 })
    expect(await buzz(ctx, 'Bruno')).toMatchObject({ ok: true })
    await judge(ctx, 'correct')
    expect(h.scores(ctx, 'Bruno')).toEqual({ score: 4000, roundScore: 4000 })
    expect(h.scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
  })

  it('stores custom steps and refuses invalid ones (prizes growing, too many steps, zero tiles)', async () => {
    const ctx = await h.setup({ config: null })
    const base = { ...PROGRESSIVE, flash: { seconds: 2, steps: [{ tiles: 2, prize: 4000 }, { tiles: 2, prize: 4000 }] } }
    for (const steps of [
      [{ tiles: 2, prize: 1000 }, { tiles: 1, prize: 2000 }],
      Array.from({ length: 7 }, () => ({ tiles: 1, prize: 100 })),
      [{ tiles: 0, prize: 100 }],
      []
    ]) {
      expect(await h.act(ctx, ctx.host, 'game:start', { ...PROGRESSIVE, flash: { steps } })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await h.act(ctx, ctx.host, 'game:start', { ...FLASH, flash: { tiles: 21 } })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await h.act(ctx, ctx.host, 'game:start', { ...FLASH, flash: { seconds: 16 } })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await h.act(ctx, ctx.host, 'game:start', base)).toMatchObject({ ok: true })
    // Stored as given; the current prize stays 0 € until step 1.
    expect(flashOf(ctx)).toMatchObject({ seconds: 2, prize: 0, steps: [{ tiles: 2, prize: 4000 }, { tiles: 2, prize: 4000 }] })
    expect(h.roundRow(ctx)).toMatchObject({ flash_steps_json: '[{"tiles":2,"prize":4000},{"tiles":2,"prize":4000}]', flash_prize: null, flash_seconds: 2 })
  })
})

describe('Flash: buzz against server deadlines and short phrases', () => {
  it('a buzz sent before the flash window closed is not refused as stale; one from before the flash started is', async () => {
    const ctx = await h.setup({ config: FLASH })
    await show(ctx)
    const seenDuringFlash = h.dbRevision(ctx)
    await h.advance(ctx, 3000)
    expect(h.dbRevision(ctx)).toBe(seenDuringFlash + 1)
    // The window closed (server deadline) between the tap and its arrival: same flash, so the buzz stands.
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: seenDuringFlash })).toMatchObject({ ok: true })
    await judge(ctx, 'wrong')
    await show(ctx)
    // A tap seen before this new flash is stale.
    expect(await h.act(ctx, h.client(ctx, 'Bruno'), 'solution:attempt', {}, { expectedRevision: seenDuringFlash })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, h.client(ctx, 'Bruno'), 'solution:attempt', {})).toMatchObject({ ok: true })
  })

  it('never flashes the whole phrase, even with more tiles than letters', async () => {
    const ctx = await h.setup({ config: { ...FLASH, flash: { tiles: 20, seconds: 3, prize: 0 } } })
    expect(h.hostView(ctx).round?.flash?.tiles).toHaveLength(6)
    await show(ctx)
    expect(h.boardView(ctx).round?.phrase.revealedCount).toBe(6)
    expect(h.boardView(ctx).round?.phrase.letterCount).toBe(7)
    expectNoSecrets(ctx, FLASH_SOLUTION, [])
  })
})
