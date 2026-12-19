import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { io as connectSocket } from 'socket.io-client'
import { afterEach, describe, expect, it } from 'vitest'
import type { BoardGameSnapshot, HostGameSnapshot, PlayerGameSnapshot } from '../../shared/game/contract'
import type { RandomSource } from '../../shared/random'
import { REALTIME_PATH } from '../../shared/realtime/contract'
import { pick, writeWheel } from '../support/engine-fixtures'
import { setBonus } from '../support/game-fixtures'
import { useTempDirs } from '../support/temp-dir'
import {
  connectClient,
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
 * Classic engine over the real stack, Host side: judgement of the
 * spoken answer, last tile revealed, Host interventions on
 * pending engine states (Passa turno, disable/eliminate, Termina manche,
 * undo, corrections), role projections (solution and letters) and audit.
 * Player-side persistence, atomicity and security: `classic-engine.test.ts`.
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
  // RE: one consonant and one vowel, to reveal the last tile quickly.
  writeFileSync(join(dir, 'phrases', 'it', 'corta.json'), JSON.stringify([{ id: 'it-short-1', text: 'Re', tags: ['corte'], hints: [] }]))
  writeWheel(dir, ARENA)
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

/** Grants an inventory quantity directly in the database (test setup only) and refreshes the views. */
function grant(ctx: Ctx, name: string, type: 'joker' | 'shield' | 'free_vowel' | 'double', quantity: number): void {
  setBonus(db(ctx), ctx.game.gameId, name, type, quantity)
  ctx.server.realtime.broadcast(ctx.game.gameId)
}


const lettersOf = (phrase: { words: Array<Array<{ kind: string; letter?: string | null; char?: string }>> } | undefined): string[] =>
  (phrase?.words ?? []).map((word) => word.map((tile) => (tile.kind === 'letter' ? (tile.letter ?? '_') : (tile.char ?? ''))).join(''))

/** Board and Player views never carry the solution text while the round is active. */
function expectNoSolution(ctx: Ctx): void {
  for (const snapshots of [ctx.board.snapshots, ...Object.values(ctx.players).map((item) => item.snapshots)]) {
    const json = JSON.stringify(snapshots)
    for (const secret of [SOLUTION, 'RITORNO', 'FUTURO', 'it-easy-1']) expect(json).not.toContain(secret)
  }
}

describe('Host judgement of the spoken answer', () => {
  it('only the Host judges; CORRETTA ends the round with the winner and credits only the solver', async () => {
    const ctx = await setup()
    const [marioId, luigiId] = [idOf(ctx, 'Mario'), idOf(ctx, 'Luigi')]
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: marioId, score: 1000, roundScore: 700 })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: luigiId, score: 2000, roundScore: 900 })).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx).turn_phase).toBe('awaiting_judgement')
    // The judgement survives a restart; the Host keeps the full solution to judge it.
    await restart(ctx)
    expect(hostView(ctx).round).toMatchObject({ solution: SOLUTION, engine: { phase: 'awaiting_judgement' } })
    expect(playerView(ctx, 'Mario').actions.phase).toBe('awaiting_judgement')
    expectNoSolution(ctx)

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
      expect(await sendIntent(client(ctx, 'Mario'), event, payload)).toMatchObject({ ok: false, code: 'AWAITING_JUDGEMENT' })
      expect(await sendIntent(client(ctx, 'Luigi'), event, payload)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    }
    const gameId = ctx.game.gameId
    for (const who of [client(ctx, 'Mario'), client(ctx, 'Luigi'), ctx.board]) {
      expect(await sendIntent(who, 'solution:judge', { verdict: 'correct' }, { gameId, expectedRevision: revision(ctx) })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    const anonymous = connectSocket(ctx.server.url, { path: REALTIME_PATH, transports: ['websocket'], reconnection: false })
    await new Promise<void>((resolve, reject) => {
      anonymous.once('connect', () => resolve())
      anonymous.once('connect_error', reject)
    })
    try {
      const intent = { gameId, requestId: 'anonymous-judge', expectedRevision: revision(ctx), payload: { verdict: 'correct' } }
      expect(await anonymous.timeout(3000).emitWithAck('solution:judge', intent)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    } finally {
      anonymous.disconnect()
    }
    for (const payload of [{ verdict: 'correct', playerId: luigiId }, { verdict: 'maybe' }, {}, { verdict: 'correct', credited: 99_999 }]) {
      expect(await sendIntent(ctx.host, 'solution:judge', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(roundRow(ctx)).toMatchObject({ status: 'active', turn_phase: 'awaiting_judgement', winner_player_id: null })

    expect(await act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', turn_phase: 'round_ended', winner_player_id: marioId })
    expect(scores(ctx, 'Mario')).toEqual({ score: 1700, roundScore: 700 })
    expect(scores(ctx, 'Luigi')).toEqual({ score: 2000, roundScore: 900 })
    for (const round of [boardView(ctx).round, playerView(ctx, 'Mario').round, playerView(ctx, 'Luigi').round]) {
      expect(round).toMatchObject({ status: 'ended', winner: 'Mario', phrase: { letterCount: 15, revealedCount: 15 } })
      expect(lettersOf(round?.phrase)).toEqual(['RITORNO', 'AL', 'FUTURO'])
      expect(round?.engine?.lastEvent?.event).toEqual({ kind: 'judgement', verdict: 'correct', credited: 700 })
    }
    expect(hostView(ctx).round?.winner).toEqual({ playerId: marioId, username: 'Mario' })
    expect(playerView(ctx, 'Mario').me.state).toBe('round_ended')
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(await sendIntent(client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(actionCount(ctx, 'solution:correct')).toBe(1)
  })

  it('ERRATA passes the turn without credit; a judgement needs a pending answer', async () => {
    const ctx = await setup()
    await spinTo(ctx, 'Mario', AT.m500)
    for (const verdict of ['correct', 'wrong']) {
      expect(await sendIntent(ctx.host, 'solution:judge', { verdict })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    }
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_consonant', pending_sector_id: 'm500' })
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ status: 'active', turn_phase: 'awaiting_action', current_player_id: idOf(ctx, 'Luigi'), winner_player_id: null })
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 1000 })
    expect(boardView(ctx).round).toMatchObject({ status: 'active', winner: null, currentTurn: 'Luigi', engine: { lastEvent: { event: { kind: 'judgement', verdict: 'wrong', credited: 0 } } } })
    grant(ctx, 'Luigi', 'joker', 1)
    expect(await act(ctx, client(ctx, 'Luigi'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(roundRow(ctx)).toMatchObject({ status: 'active', turn_phase: 'joker_select_tile' })
    expectNoSolution(ctx)
  })
})

describe('last tile revealed', () => {
  it('keeps the round active without winner or credit; only the solution attempt remains (consonant + vowel, then Jolly)', async () => {
    const ctx = await setup({ config: { ...CONFIG, difficulty: 'corta' } })
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Mario'), score: 100, roundScore: 600 })).toMatchObject({ ok: true })
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'R' })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'vowel:purchase', { letter: 'E', useFreeVowel: false })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({
      status: 'active',
      winner_player_id: null,
      turn_phase: 'awaiting_action',
      revealed_json: '[0,1]',
      current_player_id: idOf(ctx, 'Mario')
    })
    expect(scores(ctx, 'Mario')).toEqual({ score: 100, roundScore: 600 })
    for (const round of [boardView(ctx).round, playerView(ctx, 'Luigi').round]) {
      expect(round).toMatchObject({ status: 'active', winner: null, phrase: { letterCount: 2, revealedCount: 2 } })
    }
    grant(ctx, 'Mario', 'joker', 1)
    grant(ctx, 'Mario', 'double', 1)
    await waitFor(() => playerView(ctx, 'Mario').actions.joker.quantity === 1 && playerView(ctx, 'Mario').actions.double.quantity === 1)
    expect(playerView(ctx, 'Mario').actions).toMatchObject({
      spin: { allowed: false, reason: 'NO_CONSONANTS_LEFT' },
      solve: { allowed: true },
      joker: { activate: { allowed: false, reason: 'NO_HIDDEN_LETTERS' } },
      double: { arm: { allowed: false, reason: 'NO_CONSONANTS_LEFT' } }
    })
    const before = revision(ctx)
    expect(await sendIntent(client(ctx, 'Mario'), 'wheel:spin-request', {})).toMatchObject({ ok: false, code: 'NO_CONSONANTS_LEFT' })
    expect(await sendIntent(client(ctx, 'Mario'), 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toMatchObject({ ok: false, code: 'NO_HIDDEN_LETTERS' })
    expect(await sendIntent(client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: false, code: 'NO_HIDDEN_LETTERS' })
    expect(await sendIntent(client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: false, code: 'NO_CONSONANTS_LEFT' })
    expect(revision(ctx)).toBe(before)
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario')).toEqual({ score: 700, roundScore: 600 })
    expect(boardView(ctx).round).toMatchObject({ status: 'ended', winner: 'Mario' })

    // Round 2 (Luigi opens): the Jolly reveals the last tile; the round still waits for an answer.
    expect(await act(ctx, ctx.host, 'round:start', { ...CONFIG, difficulty: 'corta', allowRepeat: true })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Luigi'), score: 0, roundScore: 500 })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Luigi'), 'vowel:purchase', { letter: 'E', useFreeVowel: false })).toMatchObject({ ok: true })
    grant(ctx, 'Luigi', 'joker', 1)
    expect(await act(ctx, client(ctx, 'Luigi'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Luigi'), 'joker:select', { tile: 1 })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ status: 'active', winner_player_id: null, turn_phase: 'awaiting_action', revealed_json: '[0,1]', current_player_id: idOf(ctx, 'Luigi') })
    expect(bonus(ctx, 'Luigi', 'joker')).toBe(0)
    expect(scores(ctx, 'Luigi')).toEqual({ score: 0, roundScore: 0 })
    expect(playerView(ctx, 'Luigi').actions).toMatchObject({ spin: { allowed: false }, vowel: { allowed: false }, solve: { allowed: true } })
    // Termina manche without a solver credits nobody.
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: null })
    expect(scores(ctx, 'Luigi').score).toBe(0)
    expect(scores(ctx, 'Mario').score).toBe(700)
    expect(boardView(ctx).round?.winner).toBeNull()
  })
})

const lastEventOf = (ctx: Ctx) => hostView(ctx).round?.engine?.lastEvent?.event
const UNDO_REFUSED = ['UNDO_NOT_APPLICABLE', 'NOTHING_TO_UNDO']

describe('Host interventions on pending engine states', () => {
  it('Passa turno discards a pending spin; a committed Double is consumed exactly once, an armed one only disarmed; undo never refunds it', async () => {
    const ctx = await setup()
    grant(ctx, 'Mario', 'double', 2)
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ turn_phase: 'awaiting_action', pending_sector_id: null, pending_double: 0, current_player_id: idOf(ctx, 'Luigi') })
    expect(lastEventOf(ctx)).toEqual({ kind: 'turn_discarded', reason: 'host_pass', discarded: 'awaiting_consonant', doubleConsumed: false })
    expect(scores(ctx, 'Mario').roundScore).toBe(0)
    expect(bonus(ctx, 'Mario', 'double')).toBe(2)
    expect(playerView(ctx, 'Luigi').actions).toMatchObject({ phase: 'awaiting_action', spin: { allowed: true } })

    // Armed only: disarmed without consumption.
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ double_armed: 0, current_player_id: idOf(ctx, 'Luigi') })
    expect(lastEventOf(ctx)).toMatchObject({ kind: 'turn_discarded', discarded: 'awaiting_action', doubleConsumed: false })
    expect(bonus(ctx, 'Mario', 'double')).toBe(2)
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(playerView(ctx, 'Mario').round?.engine?.doubleArmed).toBe(false)

    // Committed to the pending consonant: consumed without gain.
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    await spinTo(ctx, 'Mario', AT.m500)
    expect(roundRow(ctx).pending_double).toBe(1)
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(lastEventOf(ctx)).toEqual({ kind: 'turn_discarded', reason: 'host_pass', discarded: 'awaiting_consonant', doubleConsumed: true })
    expect(bonus(ctx, 'Mario', 'double')).toBe(1)
    expect(scores(ctx, 'Mario').roundScore).toBe(0)
    // Annulla restores the previous player as a new turn (no engine action since the pass): nothing pending, the Double stays consumed.
    expect(hostView(ctx).undo).toEqual({ available: true, label: 'Cambio turno' })
    expect(await act(ctx, ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ current_player_id: idOf(ctx, 'Mario'), turn_phase: 'awaiting_action', pending_sector_id: null, pending_double: 0, double_armed: 0 })
    expect(bonus(ctx, 'Mario', 'double')).toBe(1)
    expect(scores(ctx, 'Mario').roundScore).toBe(0)
  })

  it('does not offer the undo of a turn change once an engine action happened after it', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(hostView(ctx).undo).toEqual({ available: true, label: 'Cambio turno' })
    await spinTo(ctx, 'Luigi', AT.m500)
    expect(hostView(ctx).undo.available).toBe(false)
    expect(UNDO_REFUSED).toContain((await sendIntent(ctx.host, 'action:undo', {})).code)
    expect(roundRow(ctx)).toMatchObject({ current_player_id: idOf(ctx, 'Luigi'), turn_phase: 'awaiting_consonant', pending_sector_id: 'm500' })
    // Back in awaiting_action after the consonant: still not offered.
    expect(await act(ctx, client(ctx, 'Luigi'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(hostView(ctx).undo.available).toBe(false)
    expect(UNDO_REFUSED).toContain((await sendIntent(ctx.host, 'action:undo', {})).code)
    expect(scores(ctx, 'Luigi').roundScore).toBe(1000)
    expect(roundRow(ctx).current_player_id).toBe(idOf(ctx, 'Luigi'))
    // Same after a solution attempt.
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(UNDO_REFUSED).toContain((await sendIntent(ctx.host, 'action:undo', {})).code)
    expect(roundRow(ctx)).toMatchObject({ current_player_id: idOf(ctx, 'Mario'), turn_phase: 'awaiting_judgement' })
  })

  it('disabling or eliminating the current player discards consonant, judgement or Jolly selection; only a committed Double is consumed', async () => {
    const ctx = await setup({ players: ['Mario', 'Luigi', 'Peach'] })
    grant(ctx, 'Mario', 'double', 1)
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    await spinTo(ctx, 'Mario', AT.jp)
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Mario') })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ current_player_id: idOf(ctx, 'Luigi'), turn_phase: 'awaiting_action', pending_sector_id: null, pending_double: 0 })
    expect(lastEventOf(ctx)).toEqual({ kind: 'turn_discarded', reason: 'player_inactive', discarded: 'awaiting_consonant', doubleConsumed: true })
    expect(bonus(ctx, 'Mario', 'double')).toBe(0)
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 0 })

    expect(await act(ctx, client(ctx, 'Luigi'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'player:eliminate', { playerId: idOf(ctx, 'Luigi') })).toMatchObject({ ok: true })
    delete ctx.players.Luigi
    expect(roundRow(ctx)).toMatchObject({ status: 'active', current_player_id: idOf(ctx, 'Peach'), turn_phase: 'awaiting_action', winner_player_id: null })
    expect(lastEventOf(ctx)).toMatchObject({ kind: 'turn_discarded', reason: 'player_inactive', discarded: 'awaiting_judgement', doubleConsumed: false })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })

    expect(await act(ctx, ctx.host, 'player:reactivate', { playerId: idOf(ctx, 'Mario') })).toMatchObject({ ok: true })
    grant(ctx, 'Peach', 'joker', 1)
    expect(await act(ctx, client(ctx, 'Peach'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Peach') })).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ current_player_id: idOf(ctx, 'Mario'), turn_phase: 'awaiting_action', revealed_json: '[]' })
    expect(lastEventOf(ctx)).toMatchObject({ kind: 'turn_discarded', discarded: 'joker_select_tile', doubleConsumed: false })
    expect(bonus(ctx, 'Peach', 'joker')).toBe(1)
    expect(await sendIntent(ctx.host, 'joker:confirm', { tile: 1 })).toMatchObject({ ok: false, code: 'NO_JOKER_SELECTION' })
  })

  it('Termina manche during AWAITING_CONSONANT with a committed Double: no winner, no credit, Double consumed, phrase not revealed', async () => {
    const ctx = await setup()
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    grant(ctx, 'Mario', 'double', 1)
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    await spinTo(ctx, 'Mario', AT.jp)
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: null, turn_phase: 'round_ended', pending_sector_id: null, pending_double: 0 })
    expect(bonus(ctx, 'Mario', 'double')).toBe(0)
    expect(scores(ctx, 'Mario')).toEqual({ score: 0, roundScore: 1000 })
    expect(scores(ctx, 'Luigi')).toEqual({ score: 0, roundScore: 0 })
    const payload = db(ctx).prepare("SELECT payload_json AS json FROM actions WHERE game_id = ? AND action_type = 'round:end'").get(ctx.game.gameId) as { json: string }
    expect(JSON.parse(payload.json)).toEqual({ discarded: 'awaiting_consonant', doubleConsumed: true })
    for (const round of [boardView(ctx).round, playerView(ctx, 'Mario').round]) {
      expect(round).toMatchObject({ status: 'ended', winner: null, phrase: { letterCount: 15, revealedCount: 2 } })
      expect(round?.engine?.lastEvent?.event).toEqual({ kind: 'turn_discarded', reason: 'round_end', discarded: 'awaiting_consonant', doubleConsumed: true })
    }
    expectNoSolution(ctx)
    expect(hostView(ctx).round?.winner).toBeNull()
    expect(await sendIntent(client(ctx, 'Mario'), 'letter:call', { letter: 'R' })).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
  })

  it('score correction and vowel cost changes during AWAITING_CONSONANT leave the turn state untouched', async () => {
    const ctx = await setup()
    await spinTo(ctx, 'Mario', AT.m500)
    const pending = () => {
      const row = roundRow(ctx)
      return [row.turn_phase, row.current_player_id, row.pending_sector_id, row.pending_sector_index, row.pending_value, row.pending_double, row.double_armed]
    }
    const before = pending()
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Mario'), score: 50, roundScore: 300 })).toMatchObject({ ok: true })
    expect(pending()).toEqual(before)
    expect(await act(ctx, ctx.host, 'vowel:set-cost', { cost: 700 })).toMatchObject({ ok: true })
    expect(pending()).toEqual(before)
    expect(await act(ctx, ctx.host, 'action:undo', {})).toMatchObject({ ok: true }) // reverts the cost only
    expect(pending()).toEqual(before)
    expect(hostView(ctx).settings.vowelCost).toBe(500)
    expect(playerView(ctx, 'Mario').actions).toMatchObject({ phase: 'awaiting_consonant', consonant: { allowed: true } })
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'R' })).toMatchObject({ ok: true })
    expect(scores(ctx, 'Mario')).toEqual({ score: 50, roundScore: 1800 })
  })
})

describe('role projections', () => {
  it('the Host always has the solution; Board and Player never get it nor a hidden letter while the round is active', async () => {
    const ctx = await setup()
    const check = (phase: string) => {
      expect(hostView(ctx).round).toMatchObject({ solution: SOLUTION, engine: { phase } })
      for (const round of [boardView(ctx).round, playerView(ctx, 'Mario').round, playerView(ctx, 'Luigi').round]) {
        expect(round?.engine?.phase).toBe(phase)
        const shown = new Set(Array.from(roundRow(ctx).used_letters))
        for (const word of round?.phrase.words ?? []) {
          for (const tile of word) if (tile.kind === 'letter' && tile.letter !== null) expect(shown.has(tile.letter)).toBe(true)
        }
      }
      expectNoSolution(ctx)
    }
    check('awaiting_action')
    await spinTo(ctx, 'Mario', AT.m500)
    check('awaiting_consonant')
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(lettersOf(boardView(ctx).round?.phrase)).toEqual(['__T____', '__', '__T___'])
    check('awaiting_action')
    grant(ctx, 'Mario', 'joker', 1)
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    check('joker_select_tile')
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:cancel', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    check('awaiting_judgement')
    expect(boardView(ctx).round?.winner).toBeNull()
  })

  it('Hidden Used Letters: Board and Player never get the called letter or the used letters; the Host does', async () => {
    const ctx = await setup({ config: { ...CONFIG, mode: 'hidden_used_letters' } })
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'Z' })).toMatchObject({ ok: true }) // miss: nothing on the tiles
    expect(hostView(ctx).round).toMatchObject({ usedLetters: ['Z'], engine: { lastEvent: { event: { kind: 'consonant', letter: 'Z', outcome: 'miss' } } } })
    for (const round of [boardView(ctx).round, playerView(ctx, 'Mario').round, playerView(ctx, 'Luigi').round]) {
      expect(round?.usedLetters).toBeNull()
      expect(round?.engine?.lastEvent?.event).toEqual({ kind: 'consonant', letter: null, count: 0, gain: 0, doubled: false, outcome: 'miss' })
    }
    expect(playerView(ctx, 'Mario').actions.consonant.usedConsonants).toEqual([])

    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Luigi'), score: 0, roundScore: 500 })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Luigi'), 'vowel:purchase', { letter: 'E', useFreeVowel: false })).toMatchObject({ ok: true })
    expect(hostView(ctx).round).toMatchObject({ usedLetters: ['Z', 'E'], engine: { lastEvent: { event: { kind: 'vowel', letter: 'E', outcome: 'miss' } } } })
    for (const round of [boardView(ctx).round, playerView(ctx, 'Mario').round, playerView(ctx, 'Luigi').round]) {
      expect(round?.engine?.lastEvent?.event).toEqual({ kind: 'vowel', letter: null, count: 0, cost: 500, free: false, outcome: 'miss' })
    }
    expect(playerView(ctx, 'Luigi').actions.vowel.usedVowels).toEqual([])
    for (const snapshots of [ctx.board.snapshots, client(ctx, 'Mario').snapshots, client(ctx, 'Luigi').snapshots]) {
      expect(JSON.stringify(snapshots)).not.toMatch(/"(Z|E)"/)
    }
    expectNoSolution(ctx)
  })
})

describe('audit of engine intents', () => {
  it('records every engine intent without the solution phrase or session secrets', async () => {
    const ctx = await setup()
    const marioId = idOf(ctx, 'Mario')
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'T' })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: true })
    grant(ctx, 'Mario', 'double', 1)
    grant(ctx, 'Mario', 'joker', 2)
    expect(await act(ctx, client(ctx, 'Mario'), 'double:arm', {})).toMatchObject({ ok: true })
    await spinTo(ctx, 'Mario', AT.m500)
    expect(await act(ctx, client(ctx, 'Mario'), 'letter:call', { letter: 'N' })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:cancel', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:select', { tile: 1 })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'joker:activate', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'joker:confirm', { tile: 1 })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Mario'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' })).toMatchObject({ ok: true })
    expect(await act(ctx, client(ctx, 'Luigi'), 'solution:attempt', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: true })

    const rows = db(ctx).prepare('SELECT action_type AS type, round_id AS roundId, player_id AS playerId, payload_json AS json FROM actions WHERE game_id = ? ORDER BY rowid').all(ctx.game.gameId) as Array<{
      type: string
      roundId: string | null
      playerId: string | null
      json: string
    }>
    const engineRows = rows.filter((row) => row.type.startsWith('wheel:') || /^(letter|vowel|double|joker|solution):/.test(row.type))
    expect(engineRows.map((row) => row.type)).toEqual([
      'wheel:spin-request',
      'letter:call',
      'vowel:purchase',
      'double:arm',
      'wheel:spin-request',
      'letter:call',
      'joker:activate',
      'joker:cancel',
      'joker:activate',
      'joker:select',
      'joker:activate',
      'joker:confirm',
      'solution:attempt',
      'solution:wrong',
      'solution:attempt',
      'solution:correct'
    ])
    const roundId = roundRow(ctx).id
    expect(engineRows.every((row) => row.roundId === roundId)).toBe(true)
    expect(engineRows.slice(0, 14).every((row) => row.playerId === marioId)).toBe(true)
    expect(engineRows.slice(14).every((row) => row.playerId === idOf(ctx, 'Luigi'))).toBe(true)
    expect(JSON.parse(engineRows[5]?.json ?? '{}')).toMatchObject({ kind: 'consonant', letter: 'N', count: 1, gain: 1000, doubled: true })
    const secrets = [ctx.game.hostCookie, ...Object.values(ctx.cookies)].map((cookie) => cookie.split('=').slice(1).join('='))
    for (const row of rows) {
      for (const secret of [SOLUTION, 'RITORNO', 'FUTURO', ...secrets]) expect(row.json).not.toContain(secret)
      expect(row.json).not.toMatch(/token|cookie|session/i)
    }
    const logs = JSON.stringify(ctx.server.logs)
    for (const secret of secrets) expect(logs).not.toContain(secret)
  })
})
