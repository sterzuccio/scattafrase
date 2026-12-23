import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import type { RandomSource } from '../../shared/random'
import { loadPhraseCatalog, type CatalogPhrase } from '../../server/lib/content/phrases'
import { connectClient, createGame, joinGame, sendIntent, startLobbyTestServer, waitFor, type AnySnapshot, type ClientSocket, type LobbyTestServer } from '../support/lobby-server'
import { manualScheduler, T0, type ManualScheduler } from '../support/mode-harness'
import { REAL_EXAMPLES_DIR } from '../support/content-import'

/**
 * Junior and Family games with the automatic Host (no presenter) on the
 * shipped catalogs: the real official layer (7.300 solutions) through the real
 * server, Socket.IO and SQLite, in the six modes and on consecutive rounds.
 * Phones type the answer, the server judges. Every drawn solution must belong
 * to the requested audience, band and difficulty of the shipped files; no
 * solution reaches Host, Board or Players before it is solved.
 */

const MODES = ['classic', 'hidden_used_letters', 'reveal_rounds', 'flash', 'flash_progressive', 'timed'] as const
const catalog = loadPhraseCatalog([{ origin: 'examples', dir: REAL_EXAMPLES_DIR }])
const byId = new Map(catalog.phrases.map((phrase) => [phrase.id, phrase]))
const LIMIT = { capacity: 100_000, refillPerSecond: 100_000 }
const LIMITS = { 'http:create-game': LIMIT, 'http:join': LIMIT, 'http:read': LIMIT, 'socket:connect': LIMIT, 'socket:event': LIMIT, 'socket:host-intent': LIMIT, 'socket:player-intent': LIMIT }

function seeded(seed: number): RandomSource {
  let a = seed >>> 0
  return {
    next: () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
}

type Client = { socket: ClientSocket; snapshots: AnySnapshot[] }
type Table = { server: LobbyTestServer; scheduler: ManualScheduler; clock: ReturnType<typeof createManualClock>; host: Client; board: Client; players: Record<string, Client>; gameId: string }
const dirs: string[] = []
const servers: LobbyTestServer[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function openTable(seed: number): Promise<Table> {
  const dataDir = mkdtempSync(join(tmpdir(), 'scattafrase-junior-auto-'))
  dirs.push(dataDir)
  const clock = createManualClock(T0)
  const scheduler = manualScheduler(clock)
  const server = await startLobbyTestServer({ dataDir, contentRoots: [{ origin: 'data', dir: dataDir }, { origin: 'examples', dir: REAL_EXAMPLES_DIR }], random: seeded(seed), clock, scheduler, rateLimits: LIMITS })
  servers.push(server)
  const game = await createGame(server)
  const cookies: Record<string, string> = {}
  for (const name of ['Anna', 'Bruno', 'Carla']) cookies[name] = (await joinGame(server, game.code, name)).playerCookie
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  const players: Record<string, Client> = {}
  for (const [name, cookie] of Object.entries(cookies)) players[name] = await connectClient(server, { auth: { view: 'player' }, cookie })
  return { server, scheduler, clock, host, board, players, gameId: game.gameId }
}

const db = (t: Table) => t.server.runtime.db
const revision = (t: Table) => (db(t).prepare('SELECT revision FROM games WHERE id = ?').get(t.gameId) as { revision: number }).revision
const status = (t: Table) => (db(t).prepare('SELECT status FROM games WHERE id = ?').get(t.gameId) as { status: string }).status
const allClients = (t: Table) => [t.host, t.board, ...Object.values(t.players)]
async function settle(t: Table): Promise<void> {
  const target = revision(t)
  await waitFor(() => allClients(t).every((client) => !client.socket.connected || ((client.snapshots.at(-1) as { revision?: number } | undefined)?.revision ?? -1) >= target), 5000)
}
function runDue(t: Table): void {
  for (;;) {
    const due = t.scheduler.pending().filter((task) => task.dueAt <= t.clock.now()).sort((a, b) => a.dueAt - b.dueAt)[0]
    if (!due) return
    due.fired = true
    due.callback()
  }
}
async function advance(t: Table, ms: number): Promise<void> {
  t.clock.advance(ms)
  runDue(t)
  if (status(t) !== 'finished') await settle(t)
}
const round = (t: Table) => db(t).prepare('SELECT r.* FROM rounds r JOIN games g ON g.current_round_id = r.id WHERE g.id = ?').get(t.gameId) as Record<string, unknown>
const usedIds = (t: Table): string[] => (db(t).prepare('SELECT phrase_id AS id FROM phrase_usage WHERE game_id = ? ORDER BY first_used_at, rowid').all(t.gameId) as Array<{ id: string }>).map((row) => row.id)

/** The phone whose turn it is (or any phone in the flash modes) types the right answer: the server judges it. */
async function solve(t: Table): Promise<{ ok: boolean }> {
  const row = round(t)
  const seat = row.current_player_id ? (db(t).prepare('SELECT username FROM players WHERE id = ?').get(row.current_player_id) as { username: string }).username : 'Anna'
  const ack = await sendIntent(t.players[seat]!, 'solution:attempt', { answer: String(row.phrase_text) })
  if (ack.ok) await settle(t)
  return ack
}

type Config = { audience: 'junior' | 'family'; difficulty: string; ageBand?: '6-8' | '9-11' | '12-14' }
const configOf = (mode: string, rounds: number, c: Config) => ({
  mode,
  language: 'it',
  difficulty: c.difficulty,
  tag: null,
  allowRepeat: false,
  plannedRounds: rounds,
  audience: c.audience,
  ...(c.ageBand ? { ageBand: c.ageBand } : {}),
  ...(mode === 'timed' ? { timed: { phraseLimit: 1 } } : {})
})
const belongs = (phrase: CatalogPhrase, c: Config): boolean =>
  phrase.audience === 'junior' && phrase.language === 'it' && phrase.difficulty === c.difficulty && (c.audience === 'junior' || phrase.familyEligible) && (!c.ageBand || phrase.ageBand === c.ageBand)

const CASES: Config[] = [
  { audience: 'junior', difficulty: 'facile' },
  { audience: 'junior', difficulty: 'media', ageBand: '9-11' },
  { audience: 'junior', difficulty: 'difficile', ageBand: '12-14' },
  { audience: 'family', difficulty: 'facile', ageBand: '6-8' },
  { audience: 'family', difficulty: 'media' }
]

describe('automatic Host on the shipped Junior and Family catalogs, six modes, consecutive rounds', () => {
  for (const c of CASES) {
    for (const mode of MODES) {
      it(`[${c.audience}/${c.difficulty}${c.ageBand ? `/${c.ageBand}` : ''}][${mode}] two consecutive rounds, drawn from the shipped files, solved from the phones`, async () => {
        const t = await openTable(1000 + MODES.indexOf(mode))
        const ack = await sendIntent(t.host, 'game:auto-start', configOf(mode, 2, c))
        expect(ack).toMatchObject({ ok: true })
        await settle(t)
        const seen: string[] = []
        for (let index = 0; index < 2; index++) {
          const secret = String(round(t).phrase_text)
          // Before the answer neither Board, Host nor the phones carry the solution (the automatic Host has no private view).
          await advance(t, 3000)
          expect(JSON.stringify(allClients(t).map((client) => client.snapshots))).not.toContain(secret)
          expect(await solve(t)).toMatchObject({ ok: true })
          seen.push(...usedIds(t).filter((id) => !seen.includes(id)))
          // The next round (or the final standings) follows by itself.
          await advance(t, 6000)
          if (index === 0) {
            expect(status(t)).not.toBe('finished')
            await advance(t, 1000)
          }
        }
        await waitFor(() => status(t) === 'finished', 5000)
        const ids = usedIds(t)
        expect(ids).toHaveLength(2)
        expect(new Set(ids).size).toBe(2)
        for (const id of ids) {
          const phrase = byId.get(id)
          expect(phrase, id).toBeDefined()
          expect(belongs(phrase!, c), `${id} (${phrase?.audience}/${phrase?.difficulty}/${phrase?.ageBand}/family=${phrase?.familyEligible}) does not belong to ${JSON.stringify(c)}`).toBe(true)
        }
        // Distinct texts: the anti-repetition holds across the two rounds.
        expect(new Set(ids.map((id) => byId.get(id)!.textKey)).size).toBe(2)
      }, 60_000)
    }
  }

  it('a sequence of rows Junior then Family then Junior plays each row from its own pool and ends with the final standings', async () => {
    const t = await openTable(77)
    const rows = [configOf('classic', 3, CASES[0]!), configOf('flash', 3, CASES[3]!), configOf('reveal_rounds', 3, CASES[1]!)]
    const wanted = [CASES[0]!, CASES[3]!, CASES[1]!]
    expect(await sendIntent(t.host, 'game:auto-start', { sequence: rows })).toMatchObject({ ok: true })
    await settle(t)
    for (let index = 0; index < rows.length; index++) {
      await advance(t, 3000)
      expect(await solve(t)).toMatchObject({ ok: true })
      await advance(t, 6000)
      if (index < rows.length - 1) await advance(t, 1000)
    }
    await waitFor(() => status(t) === 'finished', 5000)
    const ids = usedIds(t)
    expect(ids).toHaveLength(3)
    ids.forEach((id, index) => expect(belongs(byId.get(id)!, wanted[index]!), `row ${index + 1}: ${id}`).toBe(true))
  }, 60_000)

  it('an automatic game on a selection with no Junior phrase is refused before it starts and never falls back to Classic', async () => {
    const t = await openTable(5)
    expect(await sendIntent(t.host, 'game:auto-start', { ...configOf('classic', 1, CASES[0]!), language: 'en', difficulty: 'easy' })).toMatchObject({ ok: false, code: 'NO_PHRASES' })
    expect(usedIds(t)).toHaveLength(0)
  })
})

describe('automatic Host on the shipped international Classic catalogs (typed answers use the rules of the drawn language)', () => {
  const PAIRS: Array<[string, string]> = [['en', 'easy'], ['es', 'easy'], ['fr', 'medium'], ['de', 'hard']]
  for (const [language, difficulty] of PAIRS) {
    it(`[${language}/${difficulty}] two rounds solved from the phones, drawn only from that Classic catalog`, async () => {
      const t = await openTable(2000 + PAIRS.findIndex(([l]) => l === language))
      expect(await sendIntent(t.host, 'game:auto-start', { mode: 'classic', language, difficulty, tag: null, allowRepeat: false, plannedRounds: 2, audience: 'classic' })).toMatchObject({ ok: true })
      await settle(t)
      for (let index = 0; index < 2; index++) {
        await advance(t, 3000)
        expect(await solve(t)).toMatchObject({ ok: true })
        await advance(t, 6000)
        if (index === 0) await advance(t, 1000)
      }
      await waitFor(() => status(t) === 'finished', 5000)
      const ids = usedIds(t)
      expect(ids).toHaveLength(2)
      for (const id of ids) expect(byId.get(id), id).toMatchObject({ audience: 'classic', language, difficulty })
    }, 60_000)
  }

  it('Italian + English in one automatic game (interface Italian): every round comes from one of the two selected Classic catalogs and is judged in its own language', async () => {
    const t = await openTable(3001)
    const config = { mode: 'classic', language: 'it', difficulty: 'facile', additionalSources: [{ language: 'en', difficulty: 'easy' }], tag: null, allowRepeat: false, plannedRounds: 3, audience: 'classic' }
    expect(await sendIntent(t.host, 'game:auto-start', config)).toMatchObject({ ok: true })
    await settle(t)
    for (let index = 0; index < 3; index++) {
      await advance(t, 3000)
      expect(await solve(t)).toMatchObject({ ok: true })
      await advance(t, 6000)
      if (index < 2) await advance(t, 1000)
    }
    await waitFor(() => status(t) === 'finished', 5000)
    const ids = usedIds(t)
    expect(ids).toHaveLength(3)
    for (const id of ids) {
      const phrase = byId.get(id)!
      expect(phrase.audience).toBe('classic')
      expect([`it/facile`, `en/easy`]).toContain(`${phrase.language}/${phrase.difficulty}`)
    }
  }, 60_000)
})
