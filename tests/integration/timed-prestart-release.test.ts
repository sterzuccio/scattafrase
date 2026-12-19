import { describe, expect, it } from 'vitest'
import { connectClient, createGame, joinGame, requestId, sendIntent, waitFor } from '../support/lobby-server'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'

/**
 * Early end of a Timed run over the real stack (SQLite
 * file + migrations + Socket.IO, manual clock and scheduler): a Timed run
 * ended before AVVIA TEMPO leaves no phrase/hint anti-repetition footprint.
 * Phrase 1 is still drawn (and counted) at manche start for the Host, but
 * ending the unstarted run gives back, in the same transaction as the end,
 * exactly the usage that run produced: one use of phrase 1 and one use per
 * pre-start hint choice. Usage of other manches, games or runs is never
 * touched, counters never go below zero, retries never release twice, and
 * once AVVIA TEMPO succeeded the usage stays consumed however the run ends.
 *
 * Game randomness is 0: phrases come in file order (lowest usage, first of
 * the ties).
 */

const h = useModeHarness({
  corsa: [
    { id: 'it-u-run-1', text: 'Luna nuova', tags: ['astri'], hints: [{ id: 'h1', text: 'Sottile falce' }, { id: 'h2', text: 'Inizio del ciclo' }] },
    { id: 'it-u-run-2', text: 'Neve fresca', tags: ['astri'] },
    { id: 'it-u-run-3', text: 'Mare calmo', tags: ['astri'] }
  ],
  solo: [{ id: 'it-u-solo', text: 'Sole caldo', tags: ['estate'], hints: [{ id: 'h1', text: 'Fa sudare' }, { id: 'h2', text: 'In spiaggia' }] }]
})

const RULES = { durationSeconds: 60, revealSeconds: 5, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipAllowed: true, skipPenaltySeconds: 5 }
/** `corsa`: a run of three needs all three phrases unused (no repeats); `solo`: one phrase, runs of one. */
const TIMED = (difficulty: 'corsa' | 'solo' = 'corsa', allowRepeat = false) => ({
  mode: 'timed',
  language: 'it',
  difficulty,
  tag: null,
  allowRepeat,
  plannedRounds: null,
  timed: { ...RULES, phraseLimit: difficulty === 'corsa' ? 3 : 1 }
})
const RUN_1_SECRETS = ['LUNA', 'NUOVA', 'Luna nuova', 'it-u-run-1', 'Sottile falce', 'Inizio del ciclo', 'Astri']

const db = (ctx: ModeCtx) => ctx.server.runtime.db
/** `phrase_usage` of a game as { phraseId: count }. */
const phraseUses = (ctx: ModeCtx, gameId = ctx.game.gameId): Record<string, number> =>
  Object.fromEntries(
    (db(ctx).prepare('SELECT phrase_id AS id, use_count AS n FROM phrase_usage WHERE game_id = ? ORDER BY phrase_id').all(gameId) as Array<{ id: string; n: number }>).map(
      (row) => [row.id, row.n]
    )
  )
/** `hint_usage` of a game as { 'phraseId/hintId': count }. */
const hintUses = (ctx: ModeCtx, gameId = ctx.game.gameId): Record<string, number> =>
  Object.fromEntries(
    (
      db(ctx).prepare("SELECT phrase_id || '/' || hint_id AS id, use_count AS n FROM hint_usage WHERE game_id = ? ORDER BY phrase_id, hint_id").all(gameId) as Array<{
        id: string
        n: number
      }>
    ).map((row) => [row.id, row.n])
  )
const playedPhrases = (ctx: ModeCtx): number =>
  (db(ctx).prepare('SELECT COUNT(*) AS n FROM round_phrases WHERE round_id IN (SELECT id FROM rounds WHERE game_id = ?)').get(ctx.game.gameId) as { n: number }).n
const negativeCounters = (ctx: ModeCtx): number =>
  (db(ctx).prepare('SELECT (SELECT COUNT(*) FROM phrase_usage WHERE use_count < 0) + (SELECT COUNT(*) FROM hint_usage WHERE use_count < 0) AS n').get() as { n: number }).n

/** Board and every Player snapshot received so far, as JSON. */
const clientJson = (ctx: ModeCtx): string[] => [ctx.board, ...Object.values(ctx.players)].map((client) => JSON.stringify(client.snapshots))
function expectAbsent(haystacks: string[], secrets: string[]): void {
  for (const haystack of haystacks) for (const secret of secrets) expect(haystack).not.toContain(secret)
}

const ok = async (ctx: ModeCtx, event: string, payload: unknown): Promise<void> => {
  expect(await h.act(ctx, ctx.host, event, payload)).toMatchObject({ ok: true })
}
const chooseHint = (ctx: ModeCtx, hintId: string, confirmReuse?: boolean) =>
  h.act(ctx, ctx.host, 'hint:select', confirmReuse === undefined ? { hintId } : { hintId, confirmReuse })

/** A manche of the default filter, prepared but not started, with hint h1 chosen. */
async function prepared(): Promise<ModeCtx> {
  const ctx = await h.setup({ config: TIMED() })
  await ok(ctx, 'hint:toggle', { enabled: true })
  expect(await chooseHint(ctx, 'h1')).toMatchObject({ ok: true })
  return ctx
}

/** Board and Players: nothing of the phrase before AVVIA TEMPO. */
function expectConcealed(ctx: ModeCtx, status: 'active' | 'ended'): void {
  for (const view of [h.boardView(ctx), h.playerView(ctx, 'Anna'), h.playerView(ctx, 'Bruno')]) {
    expect(view.round).toMatchObject({ status, category: null, phrase: { words: [], letterCount: 0, revealedCount: 0 }, hint: { text: null } })
    expect(view.round?.timed).toMatchObject({ started: false, history: [] })
  }
  expectAbsent(clientJson(ctx), RUN_1_SECRETS)
}

/** A second game on the same server, started on the `solo` phrase with hint h1 chosen (its own usage). */
async function otherGame(ctx: ModeCtx): Promise<string> {
  const game = await createGame(ctx.server)
  const runner = await joinGame(ctx.server, game.code, 'Zeno')
  const host = await connectClient(ctx.server, { auth: { view: 'host' }, cookie: game.hostCookie })
  await connectClient(ctx.server, { auth: { view: 'player' }, cookie: runner.playerCookie })
  for (const [event, payload] of [
    ['game:start', TIMED('solo')],
    ['hint:toggle', { enabled: true }],
    ['hint:select', { hintId: 'h1' }]
  ] as const) {
    const ack = await sendIntent(host, event, payload)
    expect(ack).toMatchObject({ ok: true })
    await waitFor(() => ((host.snapshots.at(-1) as { revision?: number } | undefined)?.revision ?? -1) >= ack.revision)
  }
  return game.gameId
}

describe('A run ended before AVVIA TEMPO gives its phrase and hint usage back', () => {
  it('preparing the run draws phrase 1 for the Host only; Termina manche before the start releases its usage once, with nothing played, scored or shown', async () => {
    const ctx = await prepared()
    // Phrase 1 is drawn and counted at manche start (the Host needs it); the Host's hint choice counts too.
    expect(h.hostView(ctx).round).toMatchObject({ solution: 'LUNA NUOVA', category: 'Astri', timed: { phase: 'ready' } })
    expect(phraseUses(ctx)).toEqual({ 'it-u-run-1': 1 })
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
    expectConcealed(ctx, 'active')

    const revision = h.dbRevision(ctx)
    const id = requestId()
    const ended = await h.act(ctx, ctx.host, 'round:end', {}, { requestId: id, expectedRevision: revision })
    expect(ended).toMatchObject({ ok: true, revision: revision + 1 })
    expect(phraseUses(ctx)).toEqual({})
    expect(hintUses(ctx)).toEqual({})
    expect(playedPhrases(ctx)).toBe(0)
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(h.scores(ctx, name)).toEqual({ score: 0, roundScore: 0 })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'round_ended', endReason: 'host_end', points: 0, solved: 0 })
    expect(h.roundRow(ctx)).toMatchObject({ status: 'ended', timed_started_at_ms: null, timer_ends_at_ms: null })
    expect(ctx.scheduler.pending()).toEqual([])
    expectConcealed(ctx, 'ended')
    expect(h.actions(ctx, 'round:end')).toEqual([{ timed: 'ready', usageReleased: true }])

    // Retries never give the usage back twice: same request → same ack; any other request finds no active run.
    expect(await h.act(ctx, ctx.host, 'round:end', {}, { requestId: id, expectedRevision: revision })).toEqual(ended)
    expect(await h.act(ctx, ctx.host, 'round:end', {}, { expectedRevision: revision })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await h.act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(phraseUses(ctx)).toEqual({})
    expect(hintUses(ctx)).toEqual({})
    expect(h.actions(ctx, 'round:end')).toHaveLength(1)
  })

  it('releases ordered hints on pre-start end', async () => {
    const ctx = await h.setup({ config: TIMED() })
    await ok(ctx, 'hint:toggle', { enabled: true })
    await ok(ctx, 'hint:next', {})
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
    await ok(ctx, 'round:end', {})
    expect(hintUses(ctx)).toEqual({})
  })

  it('every pre-start hint choice counted (random, manual, undone, reused) matches the audit ledger and is given back; hiding the hint counts nothing', async () => {
    const ctx = await h.setup({ config: TIMED() })
    await ok(ctx, 'hint:toggle', { enabled: true })
    // Random choice (game randomness 0: the first unused hint), then a manual one, undone back to the first.
    await ok(ctx, 'hint:random', { allowReuse: false })
    expect(await chooseHint(ctx, 'h2')).toMatchObject({ ok: true })
    await ok(ctx, 'action:undo', {})
    expect(await h.act(ctx, ctx.host, 'hint:random', { allowReuse: false })).toMatchObject({ ok: false, code: 'HINTS_EXHAUSTED' })
    // Reuses: random with reuse allowed, manual with the confirmation; hiding the hint (null) counts nothing.
    await ok(ctx, 'hint:random', { allowReuse: true })
    expect(await chooseHint(ctx, 'h1')).toMatchObject({ ok: false, code: 'HINT_ALREADY_USED' })
    expect(await chooseHint(ctx, 'h1', true)).toMatchObject({ ok: true })
    await ok(ctx, 'hint:select', { hintId: null })
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 2, 'it-u-run-1/h2': 2 })
    // The audit ledger the release reads counts exactly the same uses.
    const ledger: Record<string, number> = {}
    for (const payload of h.actions(ctx, 'hint:select')) {
      const hintId = (payload.after as { hintId: string | null }).hintId
      if (hintId) ledger[`it-u-run-1/${hintId}`] = (ledger[`it-u-run-1/${hintId}`] ?? 0) + 1
    }
    expect(ledger).toEqual(hintUses(ctx))
    await ok(ctx, 'round:end', {})
    expect(hintUses(ctx)).toEqual({})
    expect(phraseUses(ctx)).toEqual({})
    expect(negativeCounters(ctx)).toBe(0)
  })

  it('the released phrase and hint are eligible again without repeats', async () => {
    const ctx = await prepared()
    await ok(ctx, 'round:end', {})
    // A run of three without repeats needs all three phrases unused: possible only because phrase 1 went back to the pool.
    await ok(ctx, 'round:start', TIMED())
    expect(h.hostView(ctx).round).toMatchObject({ solution: 'LUNA NUOVA', timed: { phase: 'ready' } })
    expect(phraseUses(ctx)).toEqual({ 'it-u-run-1': 1 })
    // The hint is unused again: chosen without the reuse confirmation.
    expect(await chooseHint(ctx, 'h1')).toMatchObject({ ok: true })
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
  })

  it('releases only what this unstarted run used: earlier manches and other games keep their usage; counters never go below zero', async () => {
    const ctx = await h.setup({ config: TIMED('solo') })
    await ok(ctx, 'hint:toggle', { enabled: true })
    expect(await chooseHint(ctx, 'h1')).toMatchObject({ ok: true })
    await ok(ctx, 'timed:start', {})
    // Manche 1 is played (phrase limit 1): its phrase and hint stay consumed.
    await ok(ctx, 'solution:judge', { verdict: 'correct' })
    expect(h.boardView(ctx).round?.status).toBe('ended')
    expect(phraseUses(ctx)).toEqual({ 'it-u-solo': 1 })
    expect(hintUses(ctx)).toEqual({ 'it-u-solo/h1': 1 })
    const other = await otherGame(ctx)
    expect(phraseUses(ctx, other)).toEqual({ 'it-u-solo': 1 })
    expect(hintUses(ctx, other)).toEqual({ 'it-u-solo/h1': 1 })

    // Manche 2 repeats the only phrase: its draw and its hint choices count on top of manche 1's.
    expect(await h.act(ctx, ctx.host, 'round:start', TIMED('solo'))).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    await ok(ctx, 'round:start', TIMED('solo', true))
    expect(await chooseHint(ctx, 'h1')).toMatchObject({ ok: false, code: 'HINT_ALREADY_USED' })
    expect(await chooseHint(ctx, 'h1', true)).toMatchObject({ ok: true })
    expect(await chooseHint(ctx, 'h2')).toMatchObject({ ok: true })
    // An undone choice keeps its count (as in every mode): it is this run's usage, so it is given back too.
    await ok(ctx, 'action:undo', {})
    expect(phraseUses(ctx)).toEqual({ 'it-u-solo': 2 })
    expect(hintUses(ctx)).toEqual({ 'it-u-solo/h1': 2, 'it-u-solo/h2': 1 })
    await ok(ctx, 'round:end', {})
    expect(phraseUses(ctx)).toEqual({ 'it-u-solo': 1 })
    expect(hintUses(ctx)).toEqual({ 'it-u-solo/h1': 1 })
    expect(phraseUses(ctx, other)).toEqual({ 'it-u-solo': 1 })
    expect(hintUses(ctx, other)).toEqual({ 'it-u-solo/h1': 1 })

    // Counters already below this run's usage (e.g. corrected by hand) stop at zero, and only this run's rows are touched.
    await ok(ctx, 'round:start', TIMED('solo', true))
    expect(await chooseHint(ctx, 'h2')).toMatchObject({ ok: true })
    db(ctx).prepare('UPDATE phrase_usage SET use_count = 0 WHERE game_id = ?').run(ctx.game.gameId)
    db(ctx).prepare("UPDATE hint_usage SET use_count = 0 WHERE game_id = ? AND hint_id = 'h2'").run(ctx.game.gameId)
    await ok(ctx, 'round:end', {})
    expect(negativeCounters(ctx)).toBe(0)
    expect(phraseUses(ctx)).toEqual({})
    expect(hintUses(ctx)).toEqual({ 'it-u-solo/h1': 1 })
    expect(phraseUses(ctx, other)).toEqual({ 'it-u-solo': 1 })
    expect(hintUses(ctx, other)).toEqual({ 'it-u-solo/h1': 1 })
  })

  it('runner changes, a restart and reconnects before the early end keep the release exact', async () => {
    const ctx = await prepared()
    // Passing or losing the runner before the start neither draws nor releases anything.
    await ok(ctx, 'turn:advance', {})
    await ok(ctx, 'player:disable', { playerId: h.idOf(ctx, 'Bruno') })
    expect(h.boardView(ctx).round?.timed).toMatchObject({ phase: 'ready', runner: 'Carla' })
    expect(phraseUses(ctx)).toEqual({ 'it-u-run-1': 1 })
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
    await h.restart(ctx, 30_000)
    expect(h.runDue(ctx)).toBe(0)
    expectConcealed(ctx, 'active')
    await ok(ctx, 'round:end', {})
    expect(phraseUses(ctx)).toEqual({})
    expect(hintUses(ctx)).toEqual({})
    expect(playedPhrases(ctx)).toBe(0)
    expectConcealed(ctx, 'ended')
  })

  it('the release is atomic with the end of the run: a failure later in the same transaction keeps run and usage as they were', async () => {
    const ctx = await prepared()
    const before = h.dbRevision(ctx)
    // Injected failure on this connection only (TEMP trigger): the round:end audit insert aborts after release and end.
    db(ctx).exec("CREATE TEMP TRIGGER fail_end_audit BEFORE INSERT ON actions WHEN NEW.action_type = 'round:end' BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
    expect(await sendIntent(ctx.host, 'round:end', {})).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' })
    expect(h.dbRevision(ctx)).toBe(before)
    expect(h.roundRow(ctx)).toMatchObject({ status: 'active', timed_phase: 'ready', timed_started_at_ms: null })
    expect(phraseUses(ctx)).toEqual({ 'it-u-run-1': 1 })
    expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
    db(ctx).exec('DROP TRIGGER fail_end_audit')
    await ok(ctx, 'round:end', {})
    expect(phraseUses(ctx)).toEqual({})
    expect(hintUses(ctx)).toEqual({})
  })
})

describe('Once AVVIA TEMPO succeeded the usage stays consumed', () => {
  const endings: Array<{ name: string; end: (ctx: ModeCtx) => Promise<void>; reason: string; phrases: Record<string, number> }> = [
    { name: 'Termina manche', end: (ctx) => ok(ctx, 'round:end', {}), reason: 'host_end', phrases: { 'it-u-run-1': 1 } },
    { name: 'time up', end: async (ctx) => void (await h.advance(ctx, 60_000)), reason: 'time_up', phrases: { 'it-u-run-1': 1 } },
    {
      name: 'PASSA FRASE, then Termina manche',
      end: async (ctx) => {
        await ok(ctx, 'timed:skip', {})
        await ok(ctx, 'round:end', {})
      },
      reason: 'host_end',
      phrases: { 'it-u-run-1': 1, 'it-u-run-2': 1 }
    },
    {
      name: 'the runner disabled during the run',
      end: (ctx) => ok(ctx, 'player:disable', { playerId: h.idOf(ctx, 'Anna') }),
      reason: 'runner_inactive',
      phrases: { 'it-u-run-1': 1 }
    },
    {
      name: 'CORRETTA, then Termina manche',
      end: async (ctx) => {
        await ok(ctx, 'solution:judge', { verdict: 'correct' })
        await ok(ctx, 'round:end', {})
      },
      reason: 'host_end',
      phrases: { 'it-u-run-1': 1, 'it-u-run-2': 1 }
    }
  ]

  for (const ending of endings) {
    it(`${ending.name} after the start does not give the phrase or hint usage back`, async () => {
      const ctx = await prepared()
      await ok(ctx, 'timed:start', {})
      await ending.end(ctx)
      expect(h.boardView(ctx).round).toMatchObject({ status: 'ended', timed: { phase: 'round_ended', started: true, endReason: ending.reason } })
      expect(phraseUses(ctx)).toEqual(ending.phrases)
      expect(hintUses(ctx)).toEqual({ 'it-u-run-1/h1': 1 })
      expect(h.actions(ctx, 'round:end').some((payload) => payload.usageReleased === true)).toBe(false)
      // The next run without repeats still sees phrase 1 as used.
      expect(await h.act(ctx, ctx.host, 'round:start', TIMED())).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    })
  }
})
