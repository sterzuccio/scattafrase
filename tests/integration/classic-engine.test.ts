import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BoardGameSnapshot, HostGameSnapshot, PlayerGameSnapshot } from '../../shared/game/contract'
import type { RandomSource } from '../../shared/random'
import { pick, writeWheel } from '../support/engine-fixtures'
import { setBonus } from '../support/game-fixtures'
import { useTempDirs } from '../support/temp-dir'
import {
  connectClient,
  connectError,
  createGame,
  joinGame,
  lastSnapshot,
  sendIntent,
  startLobbyTestServer,
  waitFor,
  type AnySnapshot,
  type ClientSocket,
  type LobbyTestServer
} from '../support/lobby-server'

/**
 * Classic engine over the real stack (SQLite file + migrations +
 * Socket.IO): server-authoritative spin persisted with its concrete sector,
 * pending states surviving reconnect and restart, atomic vowel/bonus
 * transactions, revision and requestId guards, concurrency, turn ownership,
 * per-round active bonuses and the security negatives of the Player intents.
 * Host judgement, Host interventions, projections and audit:
 * `classic-engine-host.test.ts`.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

type Segment = { id: string; type: string; value?: number }
type WheelJson = { id: string; name: string; segments: Segment[] }

/** Default wheel (first by id): every core sector type and every built-in bonus. */
const ARENA: WheelJson = {
  id: 'arena',
  name: 'Ruota arena',
  segments: [
    { id: 'm500', type: 'money', value: 500 },
    { id: 'jp', type: 'jackpot', value: 5000 },
    { id: 'br', type: 'bankrupt_round' },
    { id: 'bt', type: 'bankrupt_total' },
    { id: 'lt', type: 'lose_turn' },
    { id: 'sh1', type: 'shield' },
    { id: 'sh2', type: 'shield' },
    { id: 'jk', type: 'joker' },
    { id: 'fv', type: 'free_vowel' },
    { id: 'db', type: 'double' }
  ]
}
const AT = { m500: 0, jp: 1, br: 2, bt: 3, lt: 4, sh1: 5, sh2: 6, jk: 7, fv: 8, db: 9 } as const

/** Small wheel for explicit draw values: [money 300, shield, joker]. */
const TRIO: WheelJson = {
  id: 'trio',
  name: 'Ruota trio',
  segments: [
    { id: 'm1', type: 'money', value: 300 },
    { id: 'sh1', type: 'shield' },
    { id: 'jk1', type: 'joker' }
  ]
}

/** RITORNO AL FUTURO: R ×3 (0, 4, 15), T ×2, O ×3 (3, 6, 16), 15 letter tiles. */
const SOLUTION = 'RITORNO AL FUTURO'
const CONFIG = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }
const NO_LIMIT = { capacity: 100_000, refillPerSecond: 100_000 }
const LIMITS = { 'socket:player-intent': NO_LIMIT, 'socket:host-intent': NO_LIMIT, 'socket:event': NO_LIMIT }

type ControlledRandom = RandomSource & { push(...values: number[]): void; pending(): number; clear(): void }

/** Game randomness driven by the test: queued values first, then 0 (phrase pick among one candidate is always 0). */
function controlledRandom(): ControlledRandom {
  const queue: number[] = []
  return {
    next: () => queue.shift() ?? 0,
    push: (...values) => void queue.push(...values),
    pending: () => queue.length,
    clear: () => void queue.splice(0)
  }
}

function contentDir(): string {
  const dir = temp.create()
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dir, 'phrases', 'it', 'facile.json'), JSON.stringify([{ id: 'it-easy-1', text: 'Ritorno al futuro', tags: ['cinema'], hints: [] }]))
  writeWheel(dir, ARENA)
  writeWheel(dir, TRIO)
  return dir
}

type Client = { socket: ClientSocket; snapshots: AnySnapshot[] }

type Ctx = {
  server: LobbyTestServer
  game: { gameId: string; code: string; hostCookie: string }
  dataDir: string
  content: string
  random: ControlledRandom
  cookies: Record<string, string>
  host: Client
  board: Client
  players: Record<string, Client>
}

async function boot(dataDir: string, content: string, random: RandomSource): Promise<LobbyTestServer> {
  const server = await startLobbyTestServer({ dataDir, contentRoots: [{ origin: 'data', dir: content }], random, rateLimits: LIMITS })
  servers.push(server)
  return server
}

async function connectAll(ctx: Omit<Ctx, 'host' | 'board' | 'players'>): Promise<Pick<Ctx, 'host' | 'board' | 'players'>> {
  const host = await connectClient(ctx.server, { auth: { view: 'host' }, cookie: ctx.game.hostCookie })
  const board = await connectClient(ctx.server, { auth: { view: 'board', code: ctx.game.code } })
  const players: Record<string, Client> = {}
  for (const [name, cookie] of Object.entries(ctx.cookies)) players[name] = await connectClient(ctx.server, { auth: { view: 'player' }, cookie })
  return { host, board, players }
}

async function setup(options: { players?: string[]; config?: Record<string, unknown> | null } = {}): Promise<Ctx> {
  const dataDir = temp.create()
  const content = contentDir()
  const random = controlledRandom()
  const server = await boot(dataDir, content, random)
  const game = await createGame(server)
  const cookies: Record<string, string> = {}
  for (const name of options.players ?? ['Mario', 'Luigi']) cookies[name] = (await joinGame(server, game.code, name)).playerCookie
  const base = { server, game, dataDir, content, random, cookies }
  const ctx: Ctx = { ...base, ...(await connectAll(base)) }
  if (options.config !== null) {
    expect(await act(ctx, ctx.host, 'game:start', options.config ?? CONFIG)).toMatchObject({ ok: true })
  }
  return ctx
}

/** Server restart on the same data directory and content; every client reconnects with its cookie. */
async function restart(ctx: Ctx): Promise<void> {
  await ctx.server.close()
  servers.splice(servers.indexOf(ctx.server), 1)
  ctx.server = await boot(ctx.dataDir, ctx.content, ctx.random)
  Object.assign(ctx, await connectAll(ctx))
}

async function reconnect(ctx: Ctx, name: string): Promise<void> {
  client(ctx, name).socket.disconnect()
  ctx.players[name] = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.cookies[name] ?? '' })
}

const client = (ctx: Ctx, name: string): Client => {
  const found = ctx.players[name]
  if (!found) throw new Error(`no client ${name}`)
  return found
}
const revisionOf = (client: Client): number => (client.snapshots[client.snapshots.length - 1] as { revision?: number } | undefined)?.revision ?? -1

/** Waits until every connected client got the snapshot of `revision` (so the next intent carries it). */
async function settle(ctx: Ctx, revision: number): Promise<void> {
  const clients = [ctx.host, ctx.board, ...Object.values(ctx.players)].filter((item) => item.socket.connected)
  await waitFor(() => clients.every((item) => !item.socket.connected || revisionOf(item) >= revision))
}

async function act(ctx: Ctx, who: Client, event: string, payload: unknown, overrides: Parameters<typeof sendIntent>[3] = {}) {
  const ack = await sendIntent(who, event, payload, overrides)
  if (ack.ok) await settle(ctx, ack.revision)
  return ack
}

const hostView = (ctx: Ctx) => lastSnapshot<HostGameSnapshot>(ctx.host.snapshots)
const boardView = (ctx: Ctx) => lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots)
const playerView = (ctx: Ctx, name: string) => lastSnapshot<PlayerGameSnapshot>(client(ctx, name).snapshots)
const idOf = (ctx: Ctx, name: string): string => {
  const id = hostView(ctx).players.find((player) => player.username === name)?.id
  if (!id) throw new Error(`no player ${name}`)
  return id
}

/** Queues the draw value that makes the server pick the concrete sector at `sectorIndex` among the admitted ones. */
function aim(ctx: Ctx, sectorIndex: number): void {
  const eligible = (hostView(ctx).round?.wheel?.sectors ?? []).filter((sector) => sector.state === 'available')
  const position = eligible.findIndex((sector) => sector.index === sectorIndex)
  if (position < 0) throw new Error(`sector ${sectorIndex} cannot be drawn`)
  ctx.random.push(pick(position, eligible.length))
}

async function spinTo(ctx: Ctx, name: string, sectorIndex: number) {
  aim(ctx, sectorIndex)
  const ack = await act(ctx, client(ctx, name), 'wheel:spin-request', {})
  expect(ack).toMatchObject({ ok: true })
  expect(ctx.random.pending()).toBe(0)
  return ack
}

type RoundDbRow = {
  id: string
  status: string
  current_player_id: string | null
  turn_phase: string
  double_armed: number
  pending_sector_id: string | null
  pending_sector_index: number | null
  pending_sector_type: string | null
  pending_value: number | null
  pending_double: number
  winner_player_id: string | null
  revealed_json: string
  used_letters: string
  last_event_json: string | null
}

const db = (ctx: Ctx) => ctx.server.runtime.db
const roundRow = (ctx: Ctx): RoundDbRow =>
  db(ctx).prepare('SELECT r.* FROM rounds r JOIN games g ON g.current_round_id = r.id WHERE g.id = ?').get(ctx.game.gameId) as RoundDbRow
const revision = (ctx: Ctx): number => (db(ctx).prepare('SELECT revision FROM games WHERE id = ?').get(ctx.game.gameId) as { revision: number }).revision
const scores = (ctx: Ctx, name: string) =>
  db(ctx).prepare('SELECT score, round_score AS roundScore FROM players WHERE game_id = ? AND username = ?').get(ctx.game.gameId, name) as { score: number; roundScore: number }
const bonus = (ctx: Ctx, name: string, type: string): number =>
  (
    db(ctx)
      .prepare('SELECT b.quantity FROM player_bonuses b JOIN players p ON p.id = b.player_id WHERE p.game_id = ? AND p.username = ? AND b.bonus_type = ?')
      .get(ctx.game.gameId, name, type) as { quantity: number } | undefined
  )?.quantity ?? 0
const actionCount = (ctx: Ctx, type: string): number =>
  (db(ctx).prepare('SELECT COUNT(*) AS n FROM actions WHERE game_id = ? AND action_type = ?').get(ctx.game.gameId, type) as { n: number }).n
const awards = (ctx: Ctx, roundId = roundRow(ctx).id) =>
  db(ctx).prepare('SELECT sector_id AS sectorId, bonus_type AS type, player_id AS playerId FROM round_bonus_awards WHERE round_id = ? ORDER BY rowid').all(roundId)
const activeBonuses = (ctx: Ctx, roundId = roundRow(ctx).id): string[] =>
  (db(ctx).prepare('SELECT bonus_type AS type FROM round_active_bonuses WHERE round_id = ? ORDER BY bonus_type').all(roundId) as Array<{ type: string }>).map((row) => row.type)

/** Grants an inventory quantity directly in the database (test setup only) and refreshes the views. */
function grant(ctx: Ctx, name: string, type: 'joker' | 'shield' | 'free_vowel' | 'double', quantity: number): void {
  setBonus(db(ctx), ctx.game.gameId, name, type, quantity)
  ctx.server.realtime.broadcast(ctx.game.gameId)
}

describe('authoritative spin and persisted pending states', () => {
  it('persists the concrete sector drawn by the server; every view only animates to it', async () => {
    const ctx = await setup()
    expect(hostView(ctx).round?.wheel?.id).toBe('arena') // catalog default wheel
    await spinTo(ctx, 'Mario', AT.jp)
    expect(roundRow(ctx)).toMatchObject({
      turn_phase: 'awaiting_consonant',
      pending_sector_id: 'jp',
      pending_sector_index: 1,
      pending_sector_type: 'jackpot',
      pending_value: 5000,
      pending_double: 0,
      double_armed: 0
    })
    for (const engine of [hostView(ctx).round?.engine, boardView(ctx).round?.engine, playerView(ctx, 'Mario').round?.engine, playerView(ctx, 'Luigi').round?.engine]) {
      expect(engine).toMatchObject({
        phase: 'awaiting_consonant',
        pendingSpin: { sectorIndex: 1, type: 'jackpot', value: 5000, doubled: false },
        lastEvent: { username: 'Mario', event: { kind: 'spin', sectorIndex: 1, sectorType: 'jackpot', value: 5000, outcome: 'consonant_pending' } }
      })
    }
    // Concrete sector ids stay on the Host; Board and Player get indexes only.
    expect(hostView(ctx).round?.wheel?.sectorIds[1]).toBe('jp')
    for (const snapshot of [boardView(ctx), playerView(ctx, 'Mario')]) {
      expect(snapshot.round?.wheel).not.toHaveProperty('sectorIds')
      expect(JSON.stringify(snapshot)).not.toMatch(/"(jp|m500|sh1)"/)
    }
    expect(playerView(ctx, 'Mario').actions).toMatchObject({ spin: { allowed: false, reason: 'CONSONANT_REQUIRED' }, consonant: { allowed: true } })

    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 10_000 }) // 5000 × 2 T
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', pending_sector_id: null, pending_value: null, current_player_id: idOf(ctx, 'Mario') })
    expect(boardView(ctx).round?.engine?.lastEvent?.event).toEqual({ kind: 'consonant', letter: 'T', count: 2, gain: 10_000, doubled: false, outcome: 'hit' })
  })

  it('keeps AWAITING_CONSONANT across a server restart; the consonant resolves once with the right gain', async () => {
    const ctx = await setup()
    await spinTo(ctx, 'Mario', AT.m500)
    const before = revision(ctx)
    await restart(ctx)
    expect(revision(ctx)).toBe(before)
    expect(playerView(ctx, 'Mario')).toMatchObject({
      me: { username: 'Mario', state: 'my_turn' },
      actions: { phase: 'awaiting_consonant', consonant: { allowed: true }, spin: { reason: 'CONSONANT_REQUIRED' } },
      round: { engine: { phase: 'awaiting_consonant', pendingSpin: { sectorIndex: 0, type: 'money', value: 500, doubled: false } } }
    })
    expect(boardView(ctx).round?.engine?.pendingSpin).toEqual({ sectorIndex: 0, type: 'money', value: 500, doubled: false })

    const ack = await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { requestId: 'call-after-restart' })
    expect(ack).toMatchObject({ ok: true, revision: before + 1 })
    expect(scores(ctx, 'Mario').roundScore).toBe(1500) // 500 × 3 R
    // Replays never award twice: same requestId → same ack; a new request is checked against the new state.
    expect(await sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { requestId: 'call-after-restart', expectedRevision: before })).toEqual(ack)
    expect(await sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { expectedRevision: before })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(await sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'N' })).toMatchObject({ ok: false, code: 'SPIN_REQUIRED' })
    expect(scores(ctx, 'Mario').roundScore).toBe(1500)
    expect(actionCount(ctx, 'letter:call')).toBe(1)
    expect(revision(ctx)).toBe(before + 1)
  })

  it('keeps JOKER_SELECT_TILE across reconnect and restart; cancel consumes nothing, a tile consumes exactly one Jolly', async () => {
    const ctx = await setup()
    grant(ctx, 'Mario', 'joker', 2)
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx).turn_phase).toBe('joker_select_tile')
    await reconnect(ctx, 'Mario')
    expect(playerView(ctx, 'Mario').actions).toMatchObject({
      phase: 'joker_select_tile',
      spin: { reason: 'JOKER_SELECTION_PENDING' },
      joker: { select: { allowed: true }, cancel: { allowed: true }, quantity: 2 }
    })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:cancel', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', revealed_json: '[]', used_letters: '' })
    expect(bonus(ctx, 'Mario', 'joker')).toBe(2)

    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    await restart(ctx)
    expect(playerView(ctx, 'Mario').actions.phase).toBe('joker_select_tile')
    expect(boardView(ctx).round?.engine?.phase).toBe('joker_select_tile')
    const before = revision(ctx)
    expect(await sendIntent(client(ctx, 'Mario'), 'joker:select', { tile: 16 })).toMatchObject({ ok: false, code: 'INVALID_TILE' }) // 15 hidden tiles
    expect(revision(ctx)).toBe(before)
    // Tile 1 is the first R: every R is revealed, no money, same player.
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:select', { tile: 1 })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', revealed_json: '[0,4,15]', used_letters: 'R', current_player_id: idOf(ctx, 'Mario') })
    expect(bonus(ctx, 'Mario', 'joker')).toBe(1)
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 0 })
    expect(boardView(ctx).round?.phrase.revealedCount).toBe(3)
    expect(boardView(ctx).round?.engine?.lastEvent?.event).toEqual({ kind: 'joker_reveal', letter: 'R', count: 3 })

    // The number said aloud, confirmed by the Host: tile 1 is now the I.
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'joker:confirm', { tile: 1 })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', revealed_json: '[0,1,4,15]' })
    expect(bonus(ctx, 'Mario', 'joker')).toBe(0)
    expect(await sendIntent(client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: false, code: 'NO_JOKER' })
    expect(await sendIntent(ctx.host, 'joker:confirm', { tile: 1 })).toMatchObject({ ok: false, code: 'NO_JOKER_SELECTION' })
  })

  it('keeps an armed and a committed Double across restarts; the consonant consumes exactly one', async () => {
    const ctx = await setup()
    grant(ctx, 'Mario', 'double', 2)
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', double_armed: 1, pending_double: 0 })
    expect(bonus(ctx, 'Mario', 'double')).toBe(2) // arming consumes nothing
    expect(playerView(ctx, 'Mario').actions.double).toMatchObject({ armed: true, quantity: 2 })
    for (const [event, payload, code] of [
      ['double:arm', {}, 'DOUBLE_ALREADY_ARMED'],
      ['vowel:purchase', { letter: 'O', useFreeVowel: false }, 'DOUBLE_ARMED'],
      ['solution:attempt', {}, 'DOUBLE_ARMED'],
      ['joker:activate', {}, 'DOUBLE_ARMED']
    ] as Array<[string, unknown, string]>) {
      expect(await sendIntent(client(ctx, 'Mario'), event, payload)).toMatchObject({ ok: false, code })
    }

    await restart(ctx)
    expect(playerView(ctx, 'Mario').round?.engine).toMatchObject({ phase: 'awaiting_action', doubleArmed: true })
    await spinTo(ctx, 'Mario', AT.m500)
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', double_armed: 0, pending_double: 1, pending_value: 500 })
    expect(bonus(ctx, 'Mario', 'double')).toBe(2) // committed, not yet consumed

    await restart(ctx)
    expect(playerView(ctx, 'Mario').round?.engine).toMatchObject({ phase: 'awaiting_consonant', doubleArmed: false, pendingSpin: { value: 500, doubled: true } })
    expect(boardView(ctx).round?.engine?.lastEvent?.event).toMatchObject({ kind: 'spin', doubled: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario').roundScore).toBe(2000) // 2 × 500 × 2 T
    expect(bonus(ctx, 'Mario', 'double')).toBe(1)
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', double_armed: 0, pending_double: 0 })
  })
})

describe('atomic transactions', () => {
  it('debits a vowel together with its reveal, turn transition and revision; a free vowel consumes exactly one', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Mario'), score: 0, roundScore: 1200 })).toMatchObject({ ok: true })
    const before = revision(ctx)
    expect(await act(ctx, client(ctx, 'Mario'), 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: true, revision: before + 1 })
    expect(scores(ctx, 'Mario').roundScore).toBe(700)
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[3,6,16]', used_letters: 'O', turn_phase: 'awaiting_action', current_player_id: idOf(ctx, 'Mario') })
    // A missing vowel is still paid, then the turn passes: one step, one revision.
    expect(await act(ctx, client(ctx, 'Mario'), 'vowel:purchase', { letter: 'E', useFreeVowel: false })).toMatchObject({ ok: true, revision: before + 2 })
    expect(scores(ctx, 'Mario').roundScore).toBe(200)
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[3,6,16]', used_letters: 'OE', current_player_id: idOf(ctx, 'Luigi') })
    expect(actionCount(ctx, 'vowel:purchase')).toBe(2)

    expect(await sendIntent(client(ctx, 'Luigi'), 'vowel:purchase', { letter: 'I', useFreeVowel: false })).toMatchObject({ ok: false, code: 'INSUFFICIENT_CREDIT' })
    expect(revision(ctx)).toBe(before + 2)
    grant(ctx, 'Luigi', 'free_vowel', 2)
    expect(await act(ctx, client(ctx, 'Luigi'), 'vowel:purchase', { letter: 'A', useFreeVowel: true })).toMatchObject({ ok: true })
    expect(bonus(ctx, 'Luigi', 'free_vowel')).toBe(1)
    expect(scores(ctx, 'Luigi').roundScore).toBe(0)
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[3,6,8,16]', current_player_id: idOf(ctx, 'Luigi') })
    expect(boardView(ctx).round?.engine?.lastEvent?.event).toEqual({ kind: 'vowel', letter: 'A', count: 1, cost: 0, free: true, outcome: 'hit' })
    expect(await sendIntent(client(ctx, 'Luigi'), 'vowel:purchase', { letter: 'O', useFreeVowel: true })).toMatchObject({ ok: false, code: 'LETTER_ALREADY_USED' })
    expect(bonus(ctx, 'Luigi', 'free_vowel')).toBe(1)
  })

  it('rolls everything back when a step of the engine transaction fails (no grant without its sector, no debit without its reveal)', async () => {
    const ctx = await setup()
    // Injected failure on this connection only (TEMP trigger): the award insert aborts.
    db(ctx).exec("CREATE TEMP TRIGGER fail_award BEFORE INSERT ON round_bonus_awards BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
    const before = revision(ctx)
    aim(ctx, AT.sh1)
    expect(await sendIntent(client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' })
    expect(revision(ctx)).toBe(before)
    expect(bonus(ctx, 'Mario', 'shield')).toBe(0)
    expect(awards(ctx)).toEqual([])
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', last_event_json: null })
    expect(actionCount(ctx, 'wheel:spin-request')).toBe(0)
    db(ctx).exec('DROP TRIGGER fail_award')
    await spinTo(ctx, 'Mario', AT.sh1)
    expect(bonus(ctx, 'Mario', 'shield')).toBe(1)
    expect(awards(ctx)).toEqual([{ sectorId: 'sh1', type: 'shield', playerId: idOf(ctx, 'Mario') }])

    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Mario'), score: 0, roundScore: 600 })).toMatchObject({ ok: true })
    db(ctx).exec("CREATE TEMP TRIGGER fail_vowel_audit BEFORE INSERT ON actions WHEN NEW.action_type = 'vowel:purchase' BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
    const beforeVowel = revision(ctx)
    expect(await sendIntent(client(ctx, 'Mario'), 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' })
    expect(scores(ctx, 'Mario').roundScore).toBe(600)
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[]', used_letters: '', current_player_id: idOf(ctx, 'Mario') })
    expect(revision(ctx)).toBe(beforeVowel)
    db(ctx).exec('DROP TRIGGER fail_vowel_audit')
    expect(await act(ctx, client(ctx, 'Mario'), 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario').roundScore).toBe(100)
  })
})

describe('bonus sectors and the per-round active set', () => {
  it('grants +1 with exactly one award row; a consumed or inactive sector is never drawn; a new round resets availability, not inventory', async () => {
    const ctx = await setup({ config: { ...CONFIG, wheelId: 'trio', activeBonusTypes: ['shield'] } })
    const round1 = roundRow(ctx).id
    expect(activeBonuses(ctx)).toEqual(['shield'])
    expect(hostView(ctx).round?.engine?.activeBonusTypes).toEqual(['shield'])
    expect(boardView(ctx).round?.wheel?.sectors.map((sector) => sector.state)).toEqual(['available', 'available', 'inactive'])
    // 0.9 would pick the joker (3rd of 3) if it were drawable: among [m1, sh1] it picks the shield.
    ctx.random.push(0.9)
    expect(await act(ctx, client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: true })
    expect(boardView(ctx).round?.engine?.lastEvent?.event).toMatchObject({ kind: 'spin', sectorIndex: 1, sectorType: 'shield', outcome: 'bonus_awarded' })
    expect(awards(ctx)).toEqual([{ sectorId: 'sh1', type: 'shield', playerId: idOf(ctx, 'Mario') }])
    expect([bonus(ctx, 'Mario', 'shield'), bonus(ctx, 'Mario', 'joker')]).toEqual([1, 0])
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', current_player_id: idOf(ctx, 'Mario') })
    expect(boardView(ctx).round?.wheel?.sectors.map((sector) => sector.state)).toEqual(['available', 'consumed', 'inactive'])
    await waitFor(() => playerView(ctx, 'Mario').me.inventory.find((item) => item.type === 'shield')?.quantity === 1)
    // The same value now lands on the only admitted sector.
    ctx.random.push(0.9)
    expect(await act(ctx, client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm1', pending_value: 300 })
    expect(awards(ctx)).toHaveLength(1)
    expect(bonus(ctx, 'Mario', 'shield')).toBe(1)

    // The active set is locked for the round: unchanged when the turn passes, no mid-round restart.
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(activeBonuses(ctx)).toEqual(['shield'])
    expect(hostView(ctx).round?.engine?.activeBonusTypes).toEqual(['shield'])
    expect(await sendIntent(ctx.host, 'round:start', { ...CONFIG, wheelId: 'trio', activeBonusTypes: ['joker'], allowRepeat: true })).toMatchObject({ ok: false, code: 'ROUND_ACTIVE' })
    expect(boardView(ctx).round?.wheel?.sectors.map((sector) => sector.state)).toEqual(['available', 'consumed', 'inactive'])

    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'round:start', { ...CONFIG, wheelId: 'trio', allowRepeat: true })).toMatchObject({ ok: true })
    const round2 = roundRow(ctx).id
    expect(round2).not.toBe(round1)
    // Default active set = the wheel's bonus types; every instance is available again.
    expect(activeBonuses(ctx)).toEqual(['joker', 'shield'])
    expect(hostView(ctx).round?.engine?.activeBonusTypes).toEqual(['shield', 'joker'])
    expect(boardView(ctx).round?.wheel?.sectors.map((sector) => sector.state)).toEqual(['available', 'available', 'available'])
    expect(awards(ctx, round2)).toEqual([])
    expect(awards(ctx, round1)).toHaveLength(1)
    expect(bonus(ctx, 'Mario', 'shield')).toBe(1) // inventory persists across rounds
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true }) // round 2 opens with Luigi
    ctx.random.push(0.5)
    expect(await act(ctx, client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: true })
    expect(bonus(ctx, 'Mario', 'shield')).toBe(2)
    expect(awards(ctx, round2)).toEqual([{ sectorId: 'sh1', type: 'shield', playerId: idOf(ctx, 'Mario') }])
  })

  it('validates the round wheel and active bonus set; an empty set leaves only core sectors and owned bonuses usable', async () => {
    const ctx = await setup({ config: null })
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, wheelId: 'nope' })).toMatchObject({ ok: false, code: 'WHEEL_NOT_FOUND' })
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, wheelId: 'trio', activeBonusTypes: ['double'] })).toMatchObject({ ok: false, code: 'BONUS_NOT_ON_WHEEL' })
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, activeBonusTypes: ['second_chance'] })).toMatchObject({ ok: false, code: 'BONUS_NOT_ON_WHEEL' })
    for (const activeBonusTypes of [['Shield'], ['shield-1'], 'shield', [1]]) {
      expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, activeBonusTypes })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(db(ctx).prepare('SELECT COUNT(*) AS n FROM rounds').get()).toEqual({ n: 0 })

    expect(await act(ctx, ctx.host, 'game:start', { ...CONFIG, wheelId: 'trio', activeBonusTypes: [] })).toMatchObject({ ok: true })
    expect(activeBonuses(ctx)).toEqual([])
    expect(boardView(ctx).round?.wheel?.sectors.map((sector) => sector.state)).toEqual(['available', 'inactive', 'inactive'])
    // An owned Double stays usable even though `double` is not active in the round (item 7).
    grant(ctx, 'Mario', 'double', 1)
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    ctx.random.push(0.99)
    expect(await act(ctx, client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ pending_sector_id: 'm1', pending_double: 1 })
  })
})

describe('revision, requestId and concurrency guards', () => {
  it('refuses a stale revision without drawing; a replayed requestId returns the same ack and applies once', async () => {
    const ctx = await setup()
    const before = revision(ctx)
    aim(ctx, AT.m500)
    expect(await sendIntent(client(ctx, 'Mario'), 'wheel:spin-request', {}, { expectedRevision: before - 1 })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(ctx.random.pending()).toBe(1) // nothing drawn
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', pending_sector_id: null })
    expect(actionCount(ctx, 'wheel:spin-request')).toBe(0)

    const spin = await act(ctx, client(ctx, 'Mario'), 'wheel:spin-request', {}, { requestId: 'spin-once', expectedRevision: before })
    expect(spin).toEqual({ ok: true, revision: before + 1 })
    aim(ctx, AT.jp)
    expect(await sendIntent(client(ctx, 'Mario'), 'wheel:spin-request', {}, { requestId: 'spin-once', expectedRevision: before })).toEqual(spin)
    expect(ctx.random.pending()).toBe(1) // the replay did not draw again
    ctx.random.clear()
    expect(roundRow(ctx)).toMatchObject({ pending_sector_id: 'm500', pending_value: 500 })
    expect(actionCount(ctx, 'wheel:spin-request')).toBe(1)

    const call = await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { requestId: 'call-once' })
    expect(call).toEqual({ ok: true, revision: before + 2 })
    expect(await sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { requestId: 'call-once', expectedRevision: before + 1 })).toEqual(call)
    expect(scores(ctx, 'Mario').roundScore).toBe(1500)
    expect(actionCount(ctx, 'letter:call')).toBe(1)
    expect(revision(ctx)).toBe(before + 2)
  })

  it('applies exactly one of two concurrent requests of the same player (two sockets, same expected revision)', async () => {
    const ctx = await setup()
    const second = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.cookies.Mario ?? '' })
    const before = revision(ctx)
    aim(ctx, AT.m500)
    aim(ctx, AT.jp)
    const spins = await Promise.all([
      sendIntent(client(ctx, 'Mario'), 'wheel:spin-request', {}, { expectedRevision: before }),
      sendIntent(second, 'wheel:spin-request', {}, { expectedRevision: before })
    ])
    expect(spins.filter((ack) => ack.ok)).toHaveLength(1)
    expect(['STALE_REVISION', 'CONSONANT_REQUIRED']).toContain(spins.find((ack) => !ack.ok)?.code)
    expect(ctx.random.pending()).toBe(1)
    ctx.random.clear()
    expect(revision(ctx)).toBe(before + 1)
    expect(actionCount(ctx, 'wheel:spin-request')).toBe(1)
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm500' })

    await settle(ctx, before + 1)
    const calls = await Promise.all([
      sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'R' }, { expectedRevision: before + 1 }),
      sendIntent(second, 'letter:call', { letter: 'R' }, { expectedRevision: before + 1 })
    ])
    expect(calls.filter((ack) => ack.ok)).toHaveLength(1)
    expect(scores(ctx, 'Mario').roundScore).toBe(1500)
    expect(actionCount(ctx, 'letter:call')).toBe(1)
    expect(revision(ctx)).toBe(before + 2)
  })
})

describe('turn ownership', () => {
  it('refuses another player, a disabled player and an eliminated player without mutation', async () => {
    const ctx = await setup({ players: ['Mario', 'Luigi', 'Peach'] })
    const before = revision(ctx)
    for (const [event, payload] of [
      ['wheel:spin-request', {}],
      ['letter:call', { letter: 'R' }],
      ['vowel:purchase', { letter: 'O', useFreeVowel: false }],
      ['solution:attempt', {}],
      ['joker:activate', {}],
      ['joker:cancel', {}],
      ['joker:select', { tile: 1 }],
      ['double:arm', {}]
    ] as Array<[string, unknown]>) {
      expect(await sendIntent(client(ctx, 'Luigi'), event, payload)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    }
    expect(revision(ctx)).toBe(before)

    await spinTo(ctx, 'Mario', AT.m500)
    expect(await sendIntent(client(ctx, 'Luigi'), 'letter:call', { letter: 'R' })).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(scores(ctx, 'Luigi').roundScore).toBe(0)
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm500', current_player_id: idOf(ctx, 'Mario') })

    // Disabling a player who is not on turn leaves the current engine state alone.
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Luigi') })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm500' })
    expect(await sendIntent(client(ctx, 'Luigi'), 'wheel:spin-request', {})).toMatchObject({ ok: false, code: 'PLAYER_DISABLED' })

    const peachId = idOf(ctx, 'Peach')
    const peach = client(ctx, 'Peach')
    expect(await sendIntent(ctx.host, 'player:eliminate', { playerId: peachId })).toMatchObject({ ok: true })
    expect(await sendIntent(peach, 'wheel:spin-request', {}, { gameId: ctx.game.gameId, expectedRevision: revision(ctx) })).toMatchObject({
      ok: false,
      code: 'PLAYER_ELIMINATED'
    })
    await waitFor(() => !peach.socket.connected)
    delete ctx.players.Peach
    expect(await connectError(ctx.server, { auth: { view: 'player' }, cookie: ctx.cookies.Peach ?? '' })).toBe('PLAYER_ELIMINATED')
    await settle(ctx, revision(ctx))
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm500' })
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'R' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario').roundScore).toBe(1500)
  })
})

/** Emits an event the server has no handler for: no acknowledgement ever comes back. */
async function emitUnknown(who: Client, event: string, intent: unknown): Promise<unknown> {
  const untyped = who.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<unknown> } }
  return untyped.timeout(300).emitWithAck(event, intent)
}

describe('security negatives (Player intents)', () => {
  it('never lets the client pick the wheel result, act as someone else, set scores, grant or use bonuses it does not own', async () => {
    const ctx = await setup()
    const luigiId = idOf(ctx, 'Luigi')
    const marioId = idOf(ctx, 'Mario')
    const mario = client(ctx, 'Mario')
    const before = revision(ctx)
    for (const payload of [{ sector: 0 }, { sectorIndex: 1 }, { value: 5000 }, { outcome: 'bonus_awarded' }, { sectorId: 'jp' }, { playerId: luigiId }]) {
      expect(await sendIntent(mario, 'wheel:spin-request', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await sendIntent(client(ctx, 'Luigi'), 'wheel:spin-request', { playerId: marioId })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    // Bonuses not owned.
    expect(await sendIntent(mario, 'double:arm', {})).toMatchObject({ ok: false, code: 'NO_DOUBLE' })
    expect(await sendIntent(mario, 'joker:activate', {})).toMatchObject({ ok: false, code: 'NO_JOKER' })
    expect(await sendIntent(mario, 'vowel:purchase', { letter: 'O', useFreeVowel: true })).toMatchObject({ ok: false, code: 'NO_FREE_VOWEL' })
    expect(await sendIntent(mario, 'joker:select', { tile: 1 })).toMatchObject({ ok: false, code: 'NO_JOKER_SELECTION' })
    // The tile is a number of the 1…N numbering, never a letter.
    for (const payload of [{ letter: 'R' }, { tile: 1, letter: 'R' }, { tile: 0 }, { tile: 1.5 }, { tile: '1' }, { tile: 501 }]) {
      expect(await sendIntent(mario, 'joker:select', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    // Host-only intents from a Player session.
    for (const [event, payload] of [
      ['joker:confirm', { tile: 1 }],
      ['solution:judge', { verdict: 'correct' }],
      ['score:adjust', { playerId: marioId, score: 99_999, roundScore: 99_999 }],
      ['round:end', {}],
      ['round:start', { ...CONFIG, activeBonusTypes: ['shield'] }],
      ['turn:advance', {}],
      ['action:undo', {}]
    ] as Array<[string, unknown]>) {
      expect(await sendIntent(mario, event, payload, { gameId: ctx.game.gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    // No intent exists to set a score, grant a bonus, pick a sector or reset a consumed one.
    for (const event of ['score:set', 'bonus:grant', 'wheel:set-result', 'wheel:reset-sector', 'sector:reset']) {
      const intent = { gameId: ctx.game.gameId, requestId: `forged-${event}`, expectedRevision: before, payload: { sector: 0, type: 'joker', quantity: 5, score: 5000 } }
      await expect(emitUnknown(mario, event, intent)).rejects.toThrow()
    }
    expect(revision(ctx)).toBe(before)
    expect(actionCount(ctx, 'wheel:spin-request')).toBe(0)

    await spinTo(ctx, 'Mario', AT.m500)
    for (const payload of [{ letter: 'R', gain: 5000 }, { letter: 'R', value: 5000 }, { letter: 'r' }, { letter: 'A' }, { letter: 'RR' }, { letter: 'R', playerId: marioId }]) {
      expect(await sendIntent(mario, 'letter:call', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await act(ctx, mario, 'letter:call', { letter: 'R' })).toMatchObject({ ok: true })
    for (const payload of [{ letter: 'O', useFreeVowel: false, cost: 0 }, { letter: 'B', useFreeVowel: false }, { letter: 'O' }]) {
      expect(await sendIntent(mario, 'vowel:purchase', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 1500 })
    expect(db(ctx).prepare('SELECT COUNT(*) AS n FROM player_bonuses WHERE game_id = ?').get(ctx.game.gameId)).toEqual({ n: 0 })
    expect(awards(ctx)).toEqual([])
    expect(revision(ctx)).toBe(before + 2)
  })

  it('E18: an unregistered but well-formed bonus id in the inventory never breaks the snapshots', async () => {
    const ctx = await setup()
    const insert = db(ctx).prepare('INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at) VALUES (?, ?, ?, ?, ?)')
    insert.run(ctx.game.gameId, idOf(ctx, 'Mario'), 'second_chance', 3, new Date().toISOString())
    insert.run(ctx.game.gameId, idOf(ctx, 'Mario'), 'joker', 1, new Date().toISOString())
    const counts = [ctx.host, ctx.board, client(ctx, 'Mario')].map((item) => item.snapshots.length)
    ctx.server.realtime.broadcast(ctx.game.gameId)
    await waitFor(() => [ctx.host, ctx.board, client(ctx, 'Mario')].every((item, index) => item.snapshots.length > (counts[index] ?? 0)))
    const me = playerView(ctx, 'Mario').me
    expect(me.inventory.map((item) => item.type)).toEqual(['joker', 'shield', 'free_vowel', 'double'])
    expect(me.inventory.find((item) => item.type === 'joker')?.quantity).toBe(1)
    for (const snapshot of [hostView(ctx), boardView(ctx), playerView(ctx, 'Mario'), playerView(ctx, 'Luigi')]) {
      expect(snapshot).toMatchObject({ status: 'playing', round: { status: 'active' } })
      expect(JSON.stringify(snapshot)).not.toContain('second_chance')
    }
    // The engine keeps working for that player.
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario').roundScore).toBe(1000)
    expect(JSON.stringify(boardView(ctx))).not.toContain(SOLUTION)
  })
})
