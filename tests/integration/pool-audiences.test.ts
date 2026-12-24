import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { textKey, type PlayAudience, type PoolAvailability } from '../../shared/content/catalog'
import type { AvailabilityRequestInput } from '../../shared/game/availability'
import { canonicalAnswer } from '../../shared/game/phrase'
import { http, waitFor } from '../support/lobby-server'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'

/**
 * Six modes x audiences over the real stack (SQLite file + migrations +
 * Socket.IO + the availability route): the same admitted pool is used by the
 * start, the next round, the restart, the automatic Host and the Timed runs;
 * Junior never draws Classic, Family never draws unclassified content, Custom
 * is personal only. The catalog is synthetic; each record's classification is
 * set after the load (`classify`) so the test does not depend on the loader.
 *
 * Set POOL_MATRIX_OUT=<file.csv> to write the observed audience x filter matrix.
 */

const T = (id: string, text: string, tags: string[] = ['t']) => ({ id, text, tags })
const h = useModeHarness(
  {
    facile: [
      T('c1', 'Sole', ['cielo']), T('c2', 'Luna piena', ['cielo']), T('c3', 'Cielo blu', ['cielo']), T('c4', 'Vento forte', ['cielo']),
      T('c5', 'Mare mosso', ['mare']), T('c6', 'Pane e vino', ['cibo']), T('c-dup', 'Il sole brilla', ['dup']),
      T('jr1', 'Il gatto dorme', ['animali']), T('jr2', 'Il cane corre', ['animali']), T('jr3', 'La mela rossa', ['natura']),
      T('jr4', 'Il sole brilla!', ['natura', 'dup']), T('jr5', 'La pioggia cade', ['natura']), T('jr6', 'Il mare blu', ['natura']),
      T('my1', 'Casa mia', ['famiglia']), T('my2', 'Zio Pino', ['famiglia']), T('my-sole', 'sole', ['dup2']), T('pjr1', 'Il mio orsetto', ['mio'])
    ],
    media: [T('cm1', 'Tra il dire e il fare'), T('cm2', 'Chi va piano va sano'), T('cm3', 'Meglio tardi che mai')],
    'en/easy': [T('e1', 'After the rain'), T('e2', 'Piece of cake'), T('e3', 'Break a leg')],
    'es/facil': [T('s1', 'Buenos días'), T('s2', 'El año nuevo')],
    'fr/facile': [T('f1', "L'œuf ou la poule")],
    'de/leicht': [T('d1', 'Die Straße'), T('d2', 'Über den Wolken')]
  },
  true
)

const BANDS: Record<string, '6-8' | '9-11' | '12-14'> = { jr1: '6-8', jr2: '6-8', jr3: '9-11', jr4: '9-11', jr5: '12-14', jr6: '12-14', pjr1: '6-8' }
const FAMILY = new Set(['jr1', 'jr3', 'jr5'])

/** Sets the classification of each loaded record (what the 2.1 loader derives from the catalogs). */
function classify(ctx: ModeCtx): void {
  for (const phrase of ctx.server.runtime.lobby.catalog.phrases) {
    if (phrase.id.startsWith('jr')) Object.assign(phrase, { audience: 'junior', ageBand: BANDS[phrase.id], familyEligible: FAMILY.has(phrase.id), catalog: 'junior-it', origin: 'official' })
    else if (phrase.id === 'pjr1') Object.assign(phrase, { audience: 'junior', ageBand: '6-8', familyEligible: false, catalog: 'personal', origin: 'personal' })
    else if (phrase.id.startsWith('my')) Object.assign(phrase, { audience: 'classic', catalog: 'personal', origin: 'personal' })
    else Object.assign(phrase, { audience: 'classic', ageBand: null, familyEligible: false, catalog: `classic-${phrase.language}`, origin: 'official' })
    phrase.textKey = textKey(phrase.language, canonicalAnswer(phrase.text, phrase.language))
  }
}
async function ready(options: Parameters<typeof h.setup>[0] = {}): Promise<ModeCtx> {
  const ctx = await h.setup(options)
  classify(ctx)
  return ctx
}

const IT = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c-dup', 'my1', 'my2', 'my-sole']
const POOLS: Record<PlayAudience, string[]> = {
  classic: IT,
  junior: ['jr1', 'jr2', 'jr3', 'jr4', 'jr5', 'jr6', 'pjr1'],
  family: ['jr1', 'jr3', 'jr5'],
  custom: ['my1', 'my2', 'my-sole', 'pjr1']
}
const EXPECTED_ROUND_CONFIG = (audience: PlayAudience) => ({ language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null, audience })

const availability = (ctx: ModeCtx, body: unknown, cookie = ctx.game.hostCookie) =>
  http<PoolAvailability & { error?: { code: string } }>(ctx.server, 'POST', '/api/session/availability', { body, cookie })

/** The player whose turn it is gives the right answer (automatic Host judges it). */
async function solveNow(c: ModeCtx) {
  const row = h.roundRow(c)
  const who = (c.server.runtime.db.prepare('SELECT username FROM players WHERE id = ?').get(row.current_player_id) as { username: string }).username
  return await h.act(c, h.client(c, who), 'solution:attempt', { answer: String(row.phrase_text) })
}

const roundPhraseIds = (ctx: ModeCtx): string[] =>
  (ctx.server.runtime.db.prepare('SELECT phrase_id AS id FROM phrase_usage WHERE game_id = ? ORDER BY first_used_at, rowid').all(ctx.game.gameId) as Array<{ id: string }>).map((row) => row.id)

describe('availability endpoint (Host only, counts only)', () => {
  it('refuses callers without a Host session and unknown or identity fields', async () => {
    const c = await ready()
    const body = { audience: 'classic', sources: [{ language: 'it', difficulty: 'facile' }] }
    expect((await http(c.server, 'POST', '/api/session/availability', { body })).status).toBe(401)
    expect((await availability(c, body, c.cookies.Anna)).status).toBe(401)
    for (const extra of [{ gameId: c.game.gameId }, { role: 'host' }, { playerId: 'x' }, { token: 'x' }]) expect((await availability(c, { ...body, ...extra })).status).toBe(400)
    expect((await availability(c, { ...body, audience: 'adult' })).status).toBe(400)
    expect((await availability(c, 'nope')).status).toBe(400)
    expect((await http(c.server, 'POST', '/api/session/availability', { body, cookie: c.game.hostCookie, contentType: 'text/plain' })).status).toBe(400)
    expect((await http(c.server, 'POST', '/api/session/availability', { body, cookie: c.game.hostCookie, origin: 'http://evil.example' })).status).toBe(403)
    expect((await availability(c, body)).status).toBe(200)
  })

  it('never returns solutions, hints or ids, whatever the selection', async () => {
    const c = await ready()
    const texts = c.server.runtime.lobby.catalog.phrases.flatMap((p) => [p.text, p.id])
    for (const audience of ['classic', 'junior', 'family', 'custom'] as const) {
      const answer = await availability(c, { audience, sources: [{ language: 'it', difficulty: 'facile' }, { language: 'en', difficulty: 'easy' }] })
      const json = JSON.stringify(answer.body)
      for (const secret of texts) expect(json).not.toContain(secret)
      expect(Object.keys(answer.body).sort()).toEqual(['bySource', 'byTag', 'eligible', 'timed', 'unusedInGame'])
    }
    // The Host snapshot summary carries counts only, and Board/Players never get the catalog.
    expect(JSON.stringify(h.hostView(c).catalog.audiences)).not.toMatch(/Casa mia|Il gatto|Sole/)
    expect(JSON.stringify([c.board.snapshots, ...Object.values(c.players).map((p) => p.snapshots)])).not.toMatch(/audiences|unusedInGame/)
  })

  it('sees the game of the Host session only (usage of another game never leaks in)', async () => {
    const a = await ready()
    expect((await availability(a, { sources: [{ language: 'it', difficulty: 'media' }] })).body).toMatchObject({ eligible: 3, unusedInGame: 3 })
    expect(await h.act(a, a.host, 'game:start', { mode: 'classic', language: 'it', difficulty: 'media', tag: null, allowRepeat: false, plannedRounds: null })).toMatchObject({ ok: true })
    expect((await availability(a, { sources: [{ language: 'it', difficulty: 'media' }] })).body).toMatchObject({ eligible: 3, unusedInGame: 2 })
  })
})

type Row = { audience: PlayAudience; filter: string; request: AvailabilityRequestInput; expected: string[] }
const it1 = { language: 'it', difficulty: 'facile' }
const byIds = (ids: string[], where: (id: string) => boolean) => ids.filter(where)
const MATRIX: Row[] = [
  { audience: 'classic', filter: 'it/facile', request: { audience: 'classic', sources: [it1] }, expected: IT },
  { audience: 'classic', filter: 'it/facile tag=cielo', request: { audience: 'classic', sources: [it1], tags: ['cielo'] }, expected: ['c1', 'c2', 'c3', 'c4'] },
  { audience: 'classic', filter: 'it/facile tags=cielo+mare', request: { audience: 'classic', sources: [it1], tags: ['cielo', 'mare'] }, expected: ['c1', 'c2', 'c3', 'c4', 'c5'] },
  { audience: 'classic', filter: 'it/facile+it/media', request: { audience: 'classic', sources: [it1, { language: 'it', difficulty: 'media' }] }, expected: [...IT, 'cm1', 'cm2', 'cm3'] },
  { audience: 'classic', filter: 'IT+EN', request: { audience: 'classic', sources: [it1, { language: 'en', difficulty: 'easy' }] }, expected: [...IT, 'e1', 'e2', 'e3'] },
  { audience: 'classic', filter: 'five languages', request: { audience: 'classic', sources: [it1, { language: 'en', difficulty: 'easy' }, { language: 'es', difficulty: 'facil' }, { language: 'fr', difficulty: 'facile' }, { language: 'de', difficulty: 'leicht' }] }, expected: [...IT, 'e1', 'e2', 'e3', 's1', 's2', 'f1', 'd1', 'd2'] },
  { audience: 'classic', filter: 'ageBand ignored', request: { audience: 'classic', sources: [it1], tags: ['cielo'], ageBand: '6-8' }, expected: ['c1', 'c2', 'c3', 'c4'] },
  { audience: 'junior', filter: 'it/facile', request: { audience: 'junior', sources: [it1] }, expected: POOLS.junior },
  { audience: 'junior', filter: 'ageBand 6-8', request: { audience: 'junior', sources: [it1], ageBand: '6-8' }, expected: ['jr1', 'jr2', 'pjr1'] },
  { audience: 'junior', filter: 'ageBand 9-11', request: { audience: 'junior', sources: [it1], ageBand: '9-11' }, expected: ['jr3', 'jr4'] },
  { audience: 'junior', filter: 'ageBand 12-14', request: { audience: 'junior', sources: [it1], ageBand: '12-14' }, expected: ['jr5', 'jr6'] },
  { audience: 'junior', filter: 'tag=animali', request: { audience: 'junior', sources: [it1], tags: ['animali'] }, expected: ['jr1', 'jr2'] },
  { audience: 'junior', filter: 'en/easy (no fallback to Classic)', request: { audience: 'junior', sources: [{ language: 'en', difficulty: 'easy' }] }, expected: [] },
  { audience: 'junior', filter: 'it/media (no fallback to Classic)', request: { audience: 'junior', sources: [{ language: 'it', difficulty: 'media' }] }, expected: [] },
  { audience: 'junior', filter: 'classic tag=cielo (no fallback)', request: { audience: 'junior', sources: [it1], tags: ['cielo'] }, expected: [] },
  { audience: 'family', filter: 'it/facile', request: { audience: 'family', sources: [it1] }, expected: POOLS.family },
  { audience: 'family', filter: 'ageBand 6-8', request: { audience: 'family', sources: [it1], ageBand: '6-8' }, expected: ['jr1'] },
  { audience: 'family', filter: 'ageBand 9-11', request: { audience: 'family', sources: [it1], ageBand: '9-11' }, expected: ['jr3'] },
  { audience: 'family', filter: 'ageBand 12-14', request: { audience: 'family', sources: [it1], ageBand: '12-14' }, expected: ['jr5'] },
  { audience: 'family', filter: 'tag=animali (only jr1 is family)', request: { audience: 'family', sources: [it1], tags: ['animali'] }, expected: ['jr1'] },
  { audience: 'family', filter: 'unclassified personal (pjr1/my*) never admitted', request: { audience: 'family', sources: [it1], tags: ['mio', 'famiglia'] }, expected: [] },
  { audience: 'family', filter: 'it/media (no fallback)', request: { audience: 'family', sources: [{ language: 'it', difficulty: 'media' }] }, expected: [] },
  { audience: 'custom', filter: 'it/facile', request: { audience: 'custom', sources: [it1] }, expected: POOLS.custom },
  { audience: 'custom', filter: 'it/media (official only: empty)', request: { audience: 'custom', sources: [{ language: 'it', difficulty: 'media' }] }, expected: [] },
  { audience: 'custom', filter: 'tag=famiglia', request: { audience: 'custom', sources: [it1], tags: ['famiglia'] }, expected: ['my1', 'my2'] },
  { audience: 'custom', filter: 'five languages (no official)', request: { audience: 'custom', sources: [{ language: 'en', difficulty: 'easy' }, { language: 'de', difficulty: 'leicht' }] }, expected: [] }
]

describe('audience x filter matrix (isolation checked against the fixture)', () => {
  it('admits exactly the expected pool for every audience and filter', async () => {
    const c = await ready()
    const lines = ['audience,filter,expected_pool,observed_eligible,observed_unused,status']
    for (const row of MATRIX) {
      const answer = await availability(c, row.request)
      expect(answer.status, row.filter).toBe(200)
      const status = answer.body.eligible === row.expected.length && answer.body.unusedInGame === new Set(row.expected.map((id) => c.server.runtime.lobby.catalog.byId(id)!.textKey)).size ? 'PASS' : 'FAIL'
      lines.push(`${row.audience},"${row.filter}",${row.expected.length},${answer.body.eligible},${answer.body.unusedInGame},${status}`)
      expect(answer.body.eligible, `${row.audience} ${row.filter}`).toBe(row.expected.length)
      expect(answer.body.unusedInGame, `${row.audience} ${row.filter}`).toBe(new Set(row.expected.map((id) => c.server.runtime.lobby.catalog.byId(id)!.textKey)).size)
    }
    if (process.env.POOL_MATRIX_OUT) writeFileSync(process.env.POOL_MATRIX_OUT, lines.join('\n') + '\n')
  })

  it('isolation: every drawn phrase of every audience stays in its own pool until exhausted', async () => {
    for (const audience of ['classic', 'junior', 'family', 'custom'] as const) {
      const c = await ready()
      const config = { ...EXPECTED_ROUND_CONFIG(audience), mode: 'classic' }
      expect(await h.act(c, c.host, 'game:start', config), audience).toMatchObject({ ok: true })
      const distinct = new Set(POOLS[audience].map((id) => c.server.runtime.lobby.catalog.byId(id)!.textKey)).size
      // Equal texts count once in a game: the pool can be played exactly `distinct` times.
      for (let i = 1; i < distinct; i++) {
        expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
        expect(await h.act(c, c.host, 'round:start', config), `${audience} round ${i + 1}`).toMatchObject({ ok: true })
      }
      expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
      expect(await h.act(c, c.host, 'round:start', config)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
      const drawn = roundPhraseIds(c)
      expect(drawn.length, audience).toBe(distinct)
      for (const id of drawn) expect(POOLS[audience], `${audience} drew ${id}`).toContain(id)
      expect(new Set(drawn.map((id) => c.server.runtime.lobby.catalog.byId(id)!.textKey)).size).toBe(distinct)
      // Explicit repeat stays inside the audience.
      expect(await h.act(c, c.host, 'round:start', { ...config, allowRepeat: true })).toMatchObject({ ok: true })
      expect(POOLS[audience]).toContain(roundPhraseIds(c).at(-1))
    }
  })

  it('a family or junior selection with nothing available is NO_PHRASES, never Classic', async () => {
    for (const audience of ['junior', 'family', 'custom'] as const) {
      const c = await ready()
      const config = { mode: 'classic', language: 'en', difficulty: 'easy', tag: null, allowRepeat: true, plannedRounds: null, audience }
      expect(await h.act(c, c.host, 'game:start', config)).toMatchObject({ ok: false, code: 'NO_PHRASES' })
      expect(await h.act(c, c.host, 'game:auto-start', config)).toMatchObject({ ok: false, code: 'NO_PHRASES' })
      expect(await h.act(c, c.host, 'game:auto-start', { sequence: [{ ...config, language: 'it', difficulty: 'facile', audience: 'classic' }, config] })).toMatchObject({ ok: false, code: 'NO_PHRASES' })
    }
    // Mixed pools: a source that admits nothing is refused instead of silently dropped.
    const c = await ready()
    const mixed = { mode: 'classic', language: 'it', difficulty: 'facile', additionalSources: [{ language: 'en', difficulty: 'easy' }], tag: null, allowRepeat: true, plannedRounds: null, audience: 'junior' }
    expect(await h.act(c, c.host, 'game:start', mixed)).toMatchObject({ ok: false, code: 'NO_PHRASES' })
  })
})

const MODES = ['classic', 'hidden_used_letters', 'reveal_rounds', 'flash', 'flash_progressive', 'timed'] as const
const AUDIENCES = ['classic', 'junior', 'family', 'custom'] as const

describe.each(MODES)('mode %s uses the audience pool', (mode) => {
  it.each(AUDIENCES)('start, next round and restart stay in the %s pool', async (audience) => {
    const c = await ready()
    const timed = mode === 'timed' ? { timed: { phraseLimit: 3, durationSeconds: 120 } } : {}
    const config = { ...EXPECTED_ROUND_CONFIG(audience), mode, ...timed }
    expect(await h.act(c, c.host, 'game:start', config)).toMatchObject({ ok: true })
    const inPool = (ids: string[]) => ids.forEach((id) => expect(POOLS[audience]).toContain(id))
    inPool(roundPhraseIds(c))
    if (mode === 'timed') {
      expect((c.server.runtime.db.prepare('SELECT timed_config_json AS json FROM rounds WHERE game_id = ?').get(c.game.gameId) as { json: string }).json).toContain(`"audience":"${audience}"`)
      expect(await h.act(c, c.host, 'timed:start', {})).toMatchObject({ ok: true })
      // Reconnection: the run keeps drawing from the stored pool after a server restart.
      await h.restart(c, 0)
      classify(c)
      for (let i = 0; i < 2; i++) expect(await h.act(c, c.host, 'timed:skip', {})).toMatchObject({ ok: true })
      const ids = roundPhraseIds(c)
      expect(ids).toHaveLength(3)
      inPool(ids)
      expect(new Set(ids.map((id) => c.server.runtime.lobby.catalog.byId(id)!.textKey)).size).toBe(3)
    } else {
      await h.restart(c, 0)
      classify(c)
      // Turn passing never draws.
      await h.act(c, c.host, 'turn:advance', {})
      expect(roundPhraseIds(c)).toHaveLength(1)
      expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
      expect(await h.act(c, c.host, 'round:start', config)).toMatchObject({ ok: true })
      inPool(roundPhraseIds(c))
      expect(roundPhraseIds(c)).toHaveLength(2)
    }
    expect(new Set(roundPhraseIds(c)).size).toBe(roundPhraseIds(c).length)
  })
})

describe('Timed availability and starts (5/10/15/20 and edge cases)', () => {
  it('rejects a run longer than the unused pool for every audience and accepts an exact one', async () => {
    const c = await ready()
    const run = (audience: PlayAudience, phraseLimit: number, extra: object = {}) => ({ ...EXPECTED_ROUND_CONFIG(audience), mode: 'timed', timed: { phraseLimit }, ...extra })
    // Family has 3 solutions: 4 is one too many, 3 is exactly enough.
    expect(await h.act(c, c.host, 'game:start', run('family', 4))).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'game:auto-start', run('family', 4))).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'game:auto-start', { sequence: [run('classic', 1), run('family', 4)] })).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'game:start', run('family', 3))).toMatchObject({ ok: true })
    // The run plays the three solutions (a run ended before AVVIA TEMPO gives its phrases back, by design).
    expect(await h.act(c, c.host, 'timed:start', {})).toMatchObject({ ok: true })
    for (let i = 0; i < 3; i++) expect(await h.act(c, c.host, 'timed:skip', {})).toMatchObject({ ok: true })
    expect(h.roundRow(c).status).toBe('ended')
    expect((await availability(c, { audience: 'family', sources: [it1] })).body).toMatchObject({ eligible: 3, unusedInGame: 0, timed: { 5: false } })
    // Allowing repeats is the Host's explicit choice.
    expect(await h.act(c, c.host, 'round:start', run('family', 3))).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'round:start', run('family', 3, { allowRepeat: true }))).toMatchObject({ ok: true })
  })

  it('counts equal solutions once: 5 records, 4 distinct solutions, 5 phrases refused', async () => {
    const c = await ready()
    const pool = { audience: 'classic', sources: [it1], tags: ['cielo', 'dup2'] }
    // c1..c4 plus my-sole ("sole" = c1 "Sole").
    expect((await availability(c, pool)).body).toMatchObject({ eligible: 5, unusedInGame: 4, timed: { 5: false, 10: false } })
    const timed = (limit: number) => ({ ...EXPECTED_ROUND_CONFIG('classic'), mode: 'timed', tags: ['cielo', 'dup2'], timed: { phraseLimit: limit } })
    expect(await h.act(c, c.host, 'game:start', timed(5))).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'game:start', timed(4))).toMatchObject({ ok: true })
  })

  it('the Junior/Classic coincidence counts as played in the same game, not in another', async () => {
    const c = await ready()
    const junior = { ...EXPECTED_ROUND_CONFIG('junior'), mode: 'classic', tags: ['dup'] }
    const classic = { ...EXPECTED_ROUND_CONFIG('classic'), mode: 'classic', tags: ['dup'] }
    expect((await availability(c, { audience: 'classic', sources: [it1], tags: ['dup'] })).body).toMatchObject({ eligible: 1, unusedInGame: 1 })
    expect(await h.act(c, c.host, 'game:start', junior)).toMatchObject({ ok: true })
    expect(roundPhraseIds(c)).toEqual(['jr4'])
    expect((await availability(c, { audience: 'classic', sources: [it1], tags: ['dup'] })).body).toMatchObject({ eligible: 1, unusedInGame: 0, timed: { 5: false } })
    expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
    expect(await h.act(c, c.host, 'round:start', classic)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await h.act(c, c.host, 'round:start', { ...classic, allowRepeat: true })).toMatchObject({ ok: true })
    // A new game on the same server starts with a clean in-game history (global history is per id).
    const second = await ready()
    expect((await availability(second, { audience: 'classic', sources: [it1], tags: ['dup'] })).body).toMatchObject({ unusedInGame: 1 })
  })

  it('a solution disabled mid-game leaves the pool, and a played one keeps counting', async () => {
    const c = await ready()
    const config = { ...EXPECTED_ROUND_CONFIG('classic'), mode: 'classic', tags: ['cielo'] }
    expect((await availability(c, { sources: [it1], tags: ['cielo'] })).body).toMatchObject({ eligible: 4, unusedInGame: 4 })
    expect(await h.act(c, c.host, 'game:start', config)).toMatchObject({ ok: true })
    const played = roundPhraseIds(c)[0]!
    const catalog = c.server.runtime.lobby.catalog.phrases
    const other = catalog.findIndex((p) => p.id !== played && p.tags.includes('cielo'))
    catalog.splice(other, 1)
    expect((await availability(c, { sources: [it1], tags: ['cielo'] })).body).toMatchObject({ eligible: 3, unusedInGame: 2 })
    // Three more rounds are playable (3 distinct left minus the played one = 2): the fourth is refused.
    for (let i = 0; i < 2; i++) {
      expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
      expect(await h.act(c, c.host, 'round:start', config)).toMatchObject({ ok: true })
    }
    expect((await h.act(c, c.host, 'round:end', {})).ok).toBe(true)
    expect(await h.act(c, c.host, 'round:start', config)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
  })

  it('a saved configuration that no longer matches the catalog is NO_PHRASES, never fixed silently', async () => {
    const c = await ready()
    const auto = { sequence: [{ ...EXPECTED_ROUND_CONFIG('junior'), mode: 'classic', plannedRounds: 2 }, { ...EXPECTED_ROUND_CONFIG('junior'), mode: 'classic', plannedRounds: 2 }] }
    expect(await h.act(c, c.host, 'game:auto-start', auto)).toMatchObject({ ok: true })
    // The Junior catalog is disabled while the game is running (every Junior record leaves the catalog).
    const catalog = c.server.runtime.lobby.catalog.phrases
    for (let i = catalog.length - 1; i >= 0; i--) if (catalog[i]!.audience === 'junior') catalog.splice(i, 1)
    expect(await solveNow(c)).toMatchObject({ ok: true })
    c.clock.advance(6000)
    h.runDue(c)
    // The game ends instead of falling back to Classic content.
    await waitFor(() => (c.server.runtime.db.prepare('SELECT status FROM games WHERE id = ?').get(c.game.gameId) as { status: string }).status === 'finished')
    const game = c.server.runtime.db.prepare('SELECT status FROM games WHERE id = ?').get(c.game.gameId) as { status: string }
    expect(game.status).toBe('finished')
    for (const id of roundPhraseIds(c)) expect(POOLS.junior).toContain(id)
    expect(roundPhraseIds(c)).toHaveLength(1)
  })
})

describe('automatic Host and plans use the same pool', () => {
  it('a sequence mixing audiences draws each row from its own pool, across a restart', async () => {
    const c = await ready()
    const rows = (['classic', 'junior', 'family', 'custom'] as const).map((audience) => ({ ...EXPECTED_ROUND_CONFIG(audience), mode: 'classic', plannedRounds: 4 }))
    expect(await h.act(c, c.host, 'game:auto-start', { sequence: rows })).toMatchObject({ ok: true })
    for (let i = 0; i < rows.length; i++) {
      if (i === 2) {
        await h.restart(c, 0)
        classify(c)
      }
      const row = h.roundRow(c)
      expect(POOLS[rows[i]!.audience], `row ${i + 1}`).toContain(roundPhraseIds(c)[i])
      expect(await solveNow(c), `row ${i + 1}`).toMatchObject({ ok: true })
      c.clock.advance(6000)
      h.runDue(c)
      // After the last row the game ends (final standings, no further snapshot to wait for).
      if (i < rows.length - 1) await h.settle(c, h.dbRevision(c))
    }
    await waitFor(() => (c.server.runtime.db.prepare('SELECT status FROM games WHERE id = ?').get(c.game.gameId) as { status: string }).status === 'finished')
    expect(roundPhraseIds(c)).toHaveLength(4)
  })

  it('a legacy automatic configuration (no new fields) behaves as Classic', async () => {
    const c = await ready()
    const legacy = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: 2 }
    expect(await h.act(c, c.host, 'game:auto-start', legacy)).toMatchObject({ ok: true })
    expect(IT).toContain(roundPhraseIds(c)[0])
    const stored = c.server.runtime.db.prepare('SELECT config_json AS json FROM automatic_games WHERE game_id = ?').get(c.game.gameId) as { json: string }
    expect(stored.json).not.toMatch(/audience|ageBand|tags/)
  })

  it('persists the audience of an automatic configuration', async () => {
    const c = await ready()
    expect(await h.act(c, c.host, 'game:auto-start', { ...EXPECTED_ROUND_CONFIG('family'), mode: 'classic', plannedRounds: 2, ageBand: '9-11', tags: ['natura'] })).toMatchObject({ ok: true })
    const stored = JSON.parse((c.server.runtime.db.prepare('SELECT config_json AS json FROM automatic_games WHERE game_id = ?').get(c.game.gameId) as { json: string }).json)
    expect(stored).toMatchObject({ audience: 'family', ageBand: '9-11', tags: ['natura'] })
    expect(roundPhraseIds(c)).toEqual(['jr3'])
  })

  it('stores a plan row with audience fields and returns it unchanged; old plans stay valid', async () => {
    const c = await ready()
    const timeModes = { flashTiles: '', flashSeconds: '', flashPrize: '', flashSteps: [], timedDuration: '', timedPhraseLimit: '', timedRevealSeconds: '', timedPoints: '', timedBonus: '', timedWrongPenalty: '', timedSkipAllowed: true, timedSkipPenalty: '' }
    const row = { mode: 'classic', sourceKey: 'it/facile', additionalSources: [{ language: 'it', difficulty: 'media' }], tag: '', planned: '1', wheelId: '', activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '', timeModes }
    const save = (plan: object) => http(c.server, 'POST', '/api/session/plans', { body: { action: 'save', revision: 0, plan }, cookie: c.game.hostCookie })
    expect((await save({ name: 'Famiglia', rows: [{ ...row, audience: 'family', ageBand: '6-8', tags: ['animali'] }] })).status).toBe(200)
    const library = (await http<{ plans: Array<{ rows: Array<Record<string, unknown>> }> }>(c.server, 'GET', '/api/session/plans', { cookie: c.game.hostCookie })).body
    expect(library.plans[0]!.rows[0]).toMatchObject({ audience: 'family', ageBand: '6-8', tags: ['animali'] })
    expect((await http(c.server, 'POST', '/api/session/plans', { body: { action: 'save', revision: 1, plan: { name: 'Vecchia', rows: [row] } }, cookie: c.game.hostCookie })).status).toBe(200)
    expect((await http(c.server, 'POST', '/api/session/plans', { body: { action: 'save', revision: 2, plan: { name: 'Doppia', rows: [{ ...row, additionalSources: [{ language: 'it', difficulty: 'facile' }] }] } }, cookie: c.game.hostCookie })).status).toBe(400)
  })
})

describe('privacy: no early solutions on Board and Players, per audience', () => {
  it.each(AUDIENCES)('%s: masked phrase only before the solution, QR/join untouched', async (audience) => {
    const c = await ready()
    expect(await h.act(c, c.host, 'game:start', { ...EXPECTED_ROUND_CONFIG(audience), mode: 'classic' })).toMatchObject({ ok: true })
    const text = String(h.roundRow(c).phrase_text)
    const json = JSON.stringify([c.board.snapshots, ...Object.values(c.players).map((p) => p.snapshots)])
    expect(json).not.toContain(text)
    expect(json).not.toMatch(/"audience"|"ageBand"|"familyEligible"|"textKey"/)
    const round = h.hostView(c).round!
    expect(round.solution).toBe(text)
  })
})

// Edge sizes around the Timed options: 19 (one short of 20), exactly 20, a single solution and an empty group.
const letters = 'abcdefghijklmnopqrstuvwxyz'
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => T(`${prefix}${i}`, `Frase ${letters[i % 26]}${letters[Math.floor(i / 26)]} del test`))
const edge = useModeHarness({ 'en/easy': many('en', 19), 'es/facil': many('es', 20), 'fr/facile': [T('fr0', 'Une seule phrase')], 'de/leicht': many('de', 5) }, true)

describe('Timed 5/10/15/20 around the pool size', () => {
  const body = (language: string, difficulty: string) => ({ audience: 'classic', sources: [{ language, difficulty }] })
  const startTimed = (c: ModeCtx, language: string, difficulty: string, phraseLimit: number) =>
    edge.act(c, c.host, 'game:start', { mode: 'timed', language, difficulty, tag: null, allowRepeat: false, plannedRounds: null, timed: { phraseLimit } })

  it('19 available: 15 yes, 20 no (the server refuses it as well)', async () => {
    const c = await edge.setup()
    expect((await availability(c, body('en', 'easy'))).body).toMatchObject({ eligible: 19, unusedInGame: 19, timed: { 5: true, 10: true, 15: true, 20: false } })
    expect(await startTimed(c, 'en', 'easy', 20)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect(await startTimed(c, 'en', 'easy', 15)).toMatchObject({ ok: true })
  })

  it('exactly 20 available: all four options are on, and 20 starts', async () => {
    const c = await edge.setup()
    expect((await availability(c, body('es', 'facil'))).body.timed).toEqual({ 5: true, 10: true, 15: true, 20: true })
    expect(await startTimed(c, 'es', 'facil', 20)).toMatchObject({ ok: true })
  })

  it('one solution, an empty group and a pool already played in full', async () => {
    const c = await edge.setup()
    expect((await availability(c, body('fr', 'facile'))).body).toMatchObject({ eligible: 1, unusedInGame: 1, timed: { 5: false } })
    expect(await startTimed(c, 'fr', 'facile', 5)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    expect((await availability(c, body('it', 'facile'))).body).toMatchObject({ eligible: 0, unusedInGame: 0, timed: { 5: false, 10: false, 15: false, 20: false } })
    expect(await startTimed(c, 'it', 'facile', 1)).toMatchObject({ ok: false, code: 'NO_PHRASES' })
    // Five solutions: play them all, then nothing is left for a new round without allowing repeats.
    expect(await startTimed(c, 'de', 'leicht', 5)).toMatchObject({ ok: true })
    expect(await edge.act(c, c.host, 'timed:start', {})).toMatchObject({ ok: true })
    for (let i = 0; i < 5; i++) expect(await edge.act(c, c.host, 'timed:skip', {})).toMatchObject({ ok: true })
    expect((await availability(c, body('de', 'leicht'))).body).toMatchObject({ eligible: 5, unusedInGame: 0, timed: { 5: false } })
    expect(await edge.act(c, c.host, 'round:start', { mode: 'classic', language: 'de', difficulty: 'leicht', tag: null, allowRepeat: false, plannedRounds: null })).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
  })
})
