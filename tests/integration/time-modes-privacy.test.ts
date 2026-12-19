import { describe, expect, it } from 'vitest'
import { connectClient } from '../support/lobby-server'
import { useModeHarness, type Ack, type ModeCtx } from '../support/mode-harness'

/**
 * Privacy regressions:
 * - No automatic or temporary reveal (Flash tiles, Flash
 *   Progressive cumulative steps, Timed automatic reveals) ever shows the
 *   whole unsolved phrase; at least one alphabetic tile stays hidden, short
 *   and accented phrases included; the phrase is shown in full only after
 *   CORRETTA.
 * - Before AVVIA TEMPO Board and Player get no
 *   phrase, no masked structure, no category (and no hint); the Host keeps
 *   the solution and the category; everything arrives with the run start,
 *   also across reconnects and restarts.
 * - Snapshots, events, audit rows and error acks never carry an unsolved
 *   phrase.
 */

const h = useModeHarness({
  corto: [{ id: 'it-p-short', text: 'Re', tags: ['corti'] }],
  accento: [{ id: 'it-p-accent', text: 'È', tags: ['accenti'] }],
  medio: [{ id: 'it-p-mid', text: 'Mare blu', tags: ['mare'] }],
  corsa: [
    { id: 'it-p-run-1', text: 'Sole caldo', tags: ['estate'], hints: [{ id: 'h1', text: 'Fa sudare' }] },
    { id: 'it-p-run-2', text: 'Luna nuova', tags: ['estate'] },
    { id: 'it-p-run-3', text: 'Neve fresca', tags: ['estate'] }
  ]
})

const base = { language: 'it', tag: null, allowRepeat: false, plannedRounds: null }
const FLASH = (difficulty: string, flash: Record<string, unknown>) => ({ ...base, mode: 'flash', difficulty, flash })
const PROGRESSIVE = (difficulty: string, flash: Record<string, unknown> = {}) => ({ ...base, mode: 'flash_progressive', difficulty, flash })
const TIMED = (difficulty: string, timed: Record<string, unknown> = {}) => ({
  ...base,
  mode: 'timed',
  difficulty,
  timed: { durationSeconds: 60, phraseLimit: 1, revealSeconds: 2, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipAllowed: true, skipPenaltySeconds: 5, ...timed }
})

const revealed = (ctx: ModeCtx) => h.boardView(ctx).round?.phrase.revealedCount ?? -1
const letters = (ctx: ModeCtx) => h.boardView(ctx).round?.phrase.letterCount ?? -1
const show = async (ctx: ModeCtx) => expect(await h.act(ctx, ctx.host, 'flash:show', {})).toMatchObject({ ok: true })

/** Board and every Player snapshot received so far, as JSON. */
const clientJson = (ctx: ModeCtx): string[] => [ctx.board, ...Object.values(ctx.players)].map((client) => JSON.stringify(client.snapshots))
const auditJson = (ctx: ModeCtx): string =>
  JSON.stringify(ctx.server.runtime.db.prepare('SELECT action_type, payload_json FROM actions WHERE game_id = ?').all(ctx.game.gameId))
const eventJson = (ctx: ModeCtx): string => JSON.stringify(ctx.server.runtime.db.prepare('SELECT last_event_json FROM rounds WHERE game_id = ?').all(ctx.game.gameId))

function expectAbsent(haystacks: string[], secrets: string[]): void {
  for (const haystack of haystacks) for (const secret of secrets) expect(haystack).not.toContain(secret)
}

describe('Flash and Flash Progressive never show the whole unsolved phrase', () => {
  it('Flash on a two-letter phrase flashes one tile at most, however many tiles the Host asked for', async () => {
    const ctx = await h.setup({ config: FLASH('corto', { tiles: 20, seconds: 2, prize: 100 }) })
    expect(h.hostView(ctx).round?.flash?.tiles).toHaveLength(1)
    await show(ctx)
    expect([revealed(ctx), letters(ctx)]).toEqual([1, 2])
    await h.advance(ctx, 2000)
    await show(ctx)
    expect(revealed(ctx)).toBe(1)
    expectAbsent(clientJson(ctx), ['"letter":"R"},{"kind":"letter","letter":"E"'])
  })

  it('a one-letter accented phrase is never flashed at all', async () => {
    const ctx = await h.setup({ config: FLASH('accento', { tiles: 5, seconds: 2, prize: 100 }) })
    expect(h.hostView(ctx).round?.flash?.tiles).toEqual([])
    await show(ctx)
    expect([revealed(ctx), letters(ctx)]).toEqual([0, 1])
    expectAbsent(clientJson(ctx), ['"È"'])
    // The full phrase only through CORRETTA.
    await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {})
    await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' })
    expect([revealed(ctx), letters(ctx)]).toEqual([1, 1])
  })

  it('Flash Progressive: the cumulative last step still hides one tile, long or short phrase', async () => {
    const long = await h.setup({ config: PROGRESSIVE('medio', { seconds: 2, steps: [{ tiles: 5, prize: 300 }, { tiles: 5, prize: 200 }] }) })
    expect(h.hostView(long).round?.flash?.tiles).toHaveLength(6)
    await show(long)
    expect(revealed(long)).toBe(5)
    await h.advance(long, 2000)
    await show(long)
    expect([revealed(long), letters(long)]).toEqual([6, 7])
    expectAbsent(clientJson(long), ['"words":[[{"kind":"letter","letter":"M"},{"kind":"letter","letter":"A"},{"kind":"letter","letter":"R"},{"kind":"letter","letter":"E"}],[{"kind":"letter","letter":"B"},{"kind":"letter","letter":"L"},{"kind":"letter","letter":"U"}]]'])

    const short = await h.setup({ config: PROGRESSIVE('corto') })
    for (let step = 1; step <= 3; step++) {
      await show(short)
      expect([revealed(short), letters(short)]).toEqual([1, 2])
      await h.advance(short, 3000)
    }
    // Only the Host starts a step.
    expect(await h.act(short, h.client(short, 'Anna'), 'flash:show', {})).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('a buzz racing the end of the flash window is decided on the current state', async () => {
    const ctx = await h.setup({ config: PROGRESSIVE('medio', { seconds: 2 }) })
    await show(ctx)
    const seen = h.dbRevision(ctx)
    await h.advance(ctx, 2000)
    const [anna, bruno] = await Promise.all([
      h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: seen }),
      h.act(ctx, h.client(ctx, 'Bruno'), 'solution:attempt', {}, { expectedRevision: seen })
    ])
    // Exactly one answers: the window end alone never refuses a buzz; the other one learns that someone is already answering.
    expect([anna, bruno].filter((ack) => ack.ok)).toHaveLength(1)
    expect([anna, bruno].find((ack) => !ack.ok)).toMatchObject({ code: 'AWAITING_JUDGEMENT' })
    await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' })
    await show(ctx)
    expect(h.boardView(ctx).round?.flash?.lockedOut).toEqual([])
  })
})

describe('Timed before AVVIA TEMPO: nothing about the phrase before AVVIA TEMPO', () => {
  const PRESTART_SECRETS = ['SOLE', 'CALDO', 'Estate', 'it-p-run', 'Fa sudare', 'Sole caldo']

  async function ready(): Promise<ModeCtx> {
    const ctx = await h.setup({ config: TIMED('corsa', { phraseLimit: 2 }) })
    await h.act(ctx, ctx.host, 'hint:toggle', { enabled: true })
    await h.act(ctx, ctx.host, 'hint:select', { hintId: 'h1' })
    return ctx
  }

  function expectConcealed(ctx: ModeCtx): void {
    for (const view of [h.boardView(ctx), h.playerView(ctx, 'Anna'), h.playerView(ctx, 'Bruno')]) {
      expect(view.round).toMatchObject({ mode: 'timed', category: null, phrase: { words: [], letterCount: 0, revealedCount: 0 }, hint: { text: null } })
      expect(view.round?.timed).toMatchObject({ phase: 'ready', started: false })
    }
    expectAbsent(clientJson(ctx), PRESTART_SECRETS)
    // The Host keeps the canonical solution and category.
    expect(h.hostView(ctx).round).toMatchObject({ solution: 'SOLE CALDO', category: 'Estate' })
  }

  it('Board and Players get no phrase, structure, category or hint; the Host keeps them', async () => {
    const ctx = await ready()
    expectConcealed(ctx)
    // A Player cannot learn it through an action either.
    const refused = await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {})
    expect(refused).toMatchObject({ ok: false, code: 'RUN_NOT_STARTED' })
    expectAbsent([JSON.stringify(refused)], PRESTART_SECRETS)
  })

  it('reconnects and a server restart before the start keep the phrase concealed', async () => {
    const ctx = await ready()
    ctx.board.socket.disconnect()
    ctx.board = await connectClient(ctx.server, { auth: { view: 'board', code: ctx.game.code } })
    h.client(ctx, 'Bruno').socket.disconnect()
    ctx.players.Bruno = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.cookies.Bruno ?? '' })
    expectConcealed(ctx)
    await h.restart(ctx, 30_000)
    expect(h.runDue(ctx)).toBe(0)
    expectConcealed(ctx)
  })

  it('AVVIA TEMPO exposes category, masked structure and hint together with the running clock', async () => {
    const ctx = await ready()
    const before = ctx.board.snapshots.length
    expect(await h.act(ctx, ctx.host, 'timed:start', {})).toMatchObject({ ok: true })
    const after = ctx.board.snapshots.slice(before).map((snapshot) => snapshot as typeof snapshot & { round?: { category: string | null; timer: { status: string } | null; phrase: { letterCount: number } } })
    // The first snapshot after the start already carries everything at once (same commit as the clock).
    expect(after[0]?.round).toMatchObject({ category: 'Estate', phrase: { letterCount: 9, revealedCount: 0 }, timer: { status: 'running' } })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'running', started: true })
    expect(h.boardView(ctx).round?.hint.text).toBe('Fa sudare')
    expect(h.wordsOf(h.playerView(ctx, 'Bruno').round?.phrase)).toEqual(['____', '_____'])
  })

  it('a run ended before the start never shows its phrase and records no played phrase', async () => {
    const ctx = await ready()
    expect(await h.act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', category: null, phrase: { letterCount: 0 } })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'round_ended', started: false, endReason: 'host_end', history: [] })
    expectAbsent(clientJson(ctx), PRESTART_SECRETS)
  })
})

describe('Timed automatic reveals and no leak of unsolved phrases', () => {
  it('a two-letter phrase gets one automatic reveal at most', async () => {
    const ctx = await h.setup({ config: TIMED('corto') })
    await h.act(ctx, ctx.host, 'timed:start', {})
    await h.advance(ctx, 2000)
    expect([revealed(ctx), letters(ctx)]).toEqual([1, 2])
    expect(h.boardView(ctx).round?.timed?.nextRevealAt).toBeNull()
    await h.advance(ctx, 20_000)
    expect(revealed(ctx)).toBe(1)
    await h.advance(ctx, 60_000)
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'round_ended', endReason: 'time_up' })
    expect(revealed(ctx)).toBe(1)
  })

  it('skipped, timed-out and terminated phrases never reach snapshots, events, audit rows or error acks', async () => {
    const ctx = await h.setup({ config: TIMED('corsa', { phraseLimit: 3, revealSeconds: 2 }) })
    await h.act(ctx, ctx.host, 'timed:start', {})
    const acks: Ack[] = []
    for (let step = 0; step < 5; step++) await h.advance(ctx, 2000)
    // Phrase 1 skipped by the runner, phrase 2 judged wrong then skipped by the Host, phrase 3 still running when the Host ends the manche.
    acks.push(await h.act(ctx, h.client(ctx, 'Bruno'), 'phrase:skip', {}))
    acks.push(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {}))
    acks.push(await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' }))
    for (let step = 0; step < 5; step++) await h.advance(ctx, 2000)
    acks.push(await h.act(ctx, ctx.host, 'timed:skip', {}))
    acks.push(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: 0 }))
    for (let step = 0; step < 5; step++) await h.advance(ctx, 2000)
    acks.push(await h.act(ctx, ctx.host, 'round:end', {}))
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'round_ended', endReason: 'host_end', skipped: 2, solved: 0 })
    expect(h.hostView(ctx).round?.timed?.hostHistory.map((entry) => entry.text)).toEqual(['SOLE CALDO', 'LUNA NUOVA', 'NEVE FRESCA'])
    const secrets = ['SOLE CALDO', 'LUNA NUOVA', 'NEVE FRESCA', 'CALDO', 'NUOVA', 'FRESCA']
    expectAbsent([...clientJson(ctx), auditJson(ctx), eventJson(ctx), JSON.stringify(acks)], secrets)
    // Every unsolved phrase keeps at least one hidden tile on the last frame the Board saw.
    expect(revealed(ctx)).toBeLessThan(letters(ctx))
  })
})

describe('Only autonomous ticks are tolerated, never another mutation', () => {
  it('Timed: a runner tap seen before a Host ERRATA is stale (no second answer, no double penalty)', async () => {
    const ctx = await h.setup({ config: TIMED('corsa', { phraseLimit: 3 }) })
    await h.act(ctx, ctx.host, 'timed:start', {})
    const seen = h.dbRevision(ctx)
    // A reveal tick in between is fine...
    await h.advance(ctx, 2000)
    // ...but the Host judges ERRATA directly before the tap arrives.
    expect(await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' })).toMatchObject({ ok: true })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {}, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'running', phraseIndex: 1 })
    // Ticks after the judgement are tolerated again from the judgement on.
    const afterJudgement = h.dbRevision(ctx)
    await h.advance(ctx, 2000)
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: afterJudgement })).toMatchObject({ ok: true })
  })

  it('Flash: a buzz seen before another player buzzed and was judged wrong is stale', async () => {
    const ctx = await h.setup({ config: FLASH('medio', { tiles: 3, seconds: 2, prize: 100 }) })
    await show(ctx)
    const seen = h.dbRevision(ctx)
    await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {})
    await h.act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' })
    expect(await h.act(ctx, h.client(ctx, 'Bruno'), 'solution:attempt', {}, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, h.client(ctx, 'Bruno'), 'solution:attempt', {})).toMatchObject({ ok: true })
  })
})

describe('Tick chains and non-autonomous mutations', () => {
  it('several consecutive reveal ticks are tolerated for an answer and for a skip', async () => {
    const ctx = await h.setup({ config: TIMED('corsa', { phraseLimit: 3 }) })
    await h.act(ctx, ctx.host, 'timed:start', {})
    const seen = h.dbRevision(ctx)
    await h.advance(ctx, 2000)
    await h.advance(ctx, 2000)
    await h.advance(ctx, 2000)
    expect(h.dbRevision(ctx)).toBe(seen + 3)
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'phrase:skip', {}, { expectedRevision: seen })).toMatchObject({ ok: true })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phraseIndex: 2, skipped: 1 })
    const onPhrase2 = h.dbRevision(ctx)
    await h.advance(ctx, 2000)
    await h.advance(ctx, 2000)
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: onPhrase2 })).toMatchObject({ ok: true })
  })

  it('a Host setting change between the tap and its arrival keeps it stale; a revision from the future is stale too', async () => {
    const ctx = await h.setup({ config: TIMED('corsa', { phraseLimit: 3 }) })
    await h.act(ctx, ctx.host, 'timed:start', {})
    const seen = h.dbRevision(ctx)
    await h.advance(ctx, 2000)
    expect(await h.act(ctx, ctx.host, 'hint:toggle', { enabled: true })).toMatchObject({ ok: true })
    await h.advance(ctx, 2000)
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: seen })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {}, { expectedRevision: h.dbRevision(ctx) + 5 })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, h.client(ctx, 'Anna'), 'solution:attempt', {})).toMatchObject({ ok: true })
  })
})
