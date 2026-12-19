import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { io as connectSocket } from 'socket.io-client'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock, type Clock, type ManualClock } from '../../shared/clock'
import type { BoardGameSnapshot, HostGameSnapshot, PlayerGameSnapshot } from '../../shared/game/contract'
import type { RandomSource } from '../../shared/random'
import { REALTIME_PATH } from '../../shared/realtime/contract'
import type { Scheduler } from '../../server/lib/lobby/runtime'
import { pick } from '../support/engine-fixtures'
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
 * Reveal Rounds ("Scopri e indovina") over the real stack (SQLite
 * file + migrations + Socket.IO), with an injected manual clock and a manual
 * scheduler so the server-side turn deadlines are driven deterministically.
 * Rules: fixed Host prize credited to the solver only; VOGLIO RISPONDERE
 * freezes the timer, which never resumes; ERRATA → next player with a fresh
 * timer; no automatic new cycle).
 *
 * This file: manche start, Host reveals, cycles and server timers, VOGLIO
 * RISPONDERE, restart and reconnect. Host judgement, Host interventions,
 * player deactivation, projections and audit: `reveal-rounds-host.test.ts`
 * (same harness).
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

/** "CITTÀ È BELLA": C0 I1 T2 T3 À4 · È6 · B8 E9 L10 L11 A12 (11 letter tiles; A/À and E/È share a base letter). */
const SOLUTION = 'CITTÀ È BELLA'
const PHRASE_ID = 'it-reveal-1'
const CONFIG = { mode: 'reveal_rounds', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }
const NEXT_CONFIG = { ...CONFIG, difficulty: 'medio' }
const NO_LIMIT = { capacity: 100_000, refillPerSecond: 100_000 }
const LIMITS = {
  'http:create-game': NO_LIMIT,
  'http:join': NO_LIMIT,
  'http:read': NO_LIMIT,
  'socket:connect': NO_LIMIT,
  'socket:event': NO_LIMIT,
  'socket:host-intent': NO_LIMIT,
  'socket:player-intent': NO_LIMIT
}
const T0 = Date.UTC(2026, 9, 8, 12, 0, 0)

type ControlledRandom = RandomSource & { push(...values: number[]): void; pending(): number }

/** Game randomness driven by the test: queued values first, then 0. */
function controlledRandom(): ControlledRandom {
  const queue: number[] = []
  return {
    next: () => queue.shift() ?? 0,
    push: (...values) => void queue.push(...values),
    pending: () => queue.length
  }
}

type Task = { callback: () => void; delayMs: number; dueAt: number; cleared: boolean; fired: boolean }
type ManualScheduler = Scheduler & { tasks: Task[]; pending(): Task[] }

/** Records every armed deadline; nothing runs until the test advances the clock and runs the due callbacks. */
function manualScheduler(clock: Clock): ManualScheduler {
  const tasks: Task[] = []
  return {
    tasks,
    set(callback, delayMs) {
      const task: Task = { callback, delayMs, dueAt: clock.now() + delayMs, cleared: false, fired: false }
      tasks.push(task)
      return task
    },
    clear(handle) {
      ;(handle as Task).cleared = true
    },
    pending: () => tasks.filter((task) => !task.cleared && !task.fired)
  }
}

function contentDir(): string {
  const dir = temp.create()
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dir, 'phrases', 'it', 'facile.json'), JSON.stringify([{ id: PHRASE_ID, text: 'Città è bella', tags: ['luoghi'], hints: [] }]))
  writeFileSync(join(dir, 'phrases', 'it', 'medio.json'), JSON.stringify([{ id: 'it-reveal-2', text: 'Mare blu', tags: ['natura'], hints: [] }]))
  return dir
}

type Client = { socket: ClientSocket; snapshots: AnySnapshot[] }
type Ack = { ok: boolean; code?: string; message?: string; revision: number }

type Ctx = {
  server: LobbyTestServer
  scheduler: ManualScheduler
  clock: ManualClock
  game: { gameId: string; code: string; hostCookie: string }
  dataDir: string
  content: string
  random: ControlledRandom
  cookies: Record<string, string>
  host: Client
  board: Client
  players: Record<string, Client>
}

async function boot(base: Pick<Ctx, 'dataDir' | 'content' | 'random' | 'clock'>): Promise<{ server: LobbyTestServer; scheduler: ManualScheduler }> {
  const scheduler = manualScheduler(base.clock)
  const server = await startLobbyTestServer({
    dataDir: base.dataDir,
    contentRoots: [{ origin: 'data', dir: base.content }],
    random: base.random,
    clock: base.clock,
    scheduler,
    rateLimits: LIMITS
  })
  servers.push(server)
  return { server, scheduler }
}

async function connectAll(ctx: Pick<Ctx, 'server' | 'game' | 'cookies'>): Promise<Pick<Ctx, 'host' | 'board' | 'players'>> {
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
  const clock = createManualClock(T0)
  const { server, scheduler } = await boot({ dataDir, content, random, clock })
  const game = await createGame(server)
  const cookies: Record<string, string> = {}
  for (const name of options.players ?? ['Anna', 'Bruno', 'Carla']) cookies[name] = (await joinGame(server, game.code, name)).playerCookie
  const base = { server, scheduler, clock, game, dataDir, content, random, cookies }
  const ctx: Ctx = { ...base, ...(await connectAll(base)) }
  if (options.config !== null) expect(await act(ctx, ctx.host, 'game:start', options.config ?? CONFIG)).toMatchObject({ ok: true })
  return ctx
}

/** Stops the server (optionally letting time pass while it is down) and starts a new one on the same data directory, clock and content. */
async function restart(ctx: Ctx, downMs = 0): Promise<void> {
  await ctx.server.close()
  servers.splice(servers.indexOf(ctx.server), 1)
  if (downMs > 0) ctx.clock.advance(downMs)
  Object.assign(ctx, await boot(ctx))
}

async function reconnectAll(ctx: Ctx): Promise<void> {
  Object.assign(ctx, await connectAll(ctx))
}

const client = (ctx: Ctx, name: string): Client => {
  const found = ctx.players[name]
  if (!found) throw new Error(`no client ${name}`)
  return found
}

async function reconnect(ctx: Ctx, name: string): Promise<void> {
  client(ctx, name).socket.disconnect()
  ctx.players[name] = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.cookies[name] ?? '' })
}

const revisionOf = (item: Client): number => (item.snapshots[item.snapshots.length - 1] as { revision?: number } | undefined)?.revision ?? -1

/** Waits until every connected client got the snapshot of `revision`. */
async function settle(ctx: Ctx, revision: number): Promise<void> {
  const clients = [ctx.host, ctx.board, ...Object.values(ctx.players)]
  await waitFor(() => clients.every((item) => !item.socket.connected || revisionOf(item) >= revision))
}

async function act(ctx: Ctx, who: Client, event: string, payload: unknown, overrides: Parameters<typeof sendIntent>[3] = {}): Promise<Ack> {
  const ack = await sendIntent(who, event, payload, overrides)
  if (ack.ok) await settle(ctx, ack.revision)
  return ack
}

/** Runs the due deadline callbacks (in deadline order) as the real timers would; returns how many ran. */
function runDue(ctx: Ctx): number {
  let ran = 0
  for (;;) {
    const due = ctx.scheduler
      .pending()
      .filter((task) => task.dueAt <= ctx.clock.now())
      .sort((a, b) => a.dueAt - b.dueAt)[0]
    if (!due) return ran
    due.fired = true
    due.callback()
    ran += 1
  }
}

/** Moves the server clock forward, fires the due deadlines and waits for the resulting snapshots. */
async function advance(ctx: Ctx, ms: number): Promise<number> {
  ctx.clock.advance(ms)
  const ran = runDue(ctx)
  await settle(ctx, dbRevision(ctx))
  return ran
}

const hostView = (ctx: Ctx) => lastSnapshot<HostGameSnapshot>(ctx.host.snapshots)
const boardView = (ctx: Ctx) => lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots)
const playerView = (ctx: Ctx, name: string) => lastSnapshot<PlayerGameSnapshot>(client(ctx, name).snapshots)
const hostReveal = (ctx: Ctx) => {
  const reveal = hostView(ctx).round?.reveal
  if (!reveal) throw new Error('no reveal view')
  return reveal
}
const boardReveal = (ctx: Ctx) => {
  const reveal = boardView(ctx).round?.reveal
  if (!reveal) throw new Error('no reveal view on the Board')
  return reveal
}
const current = (ctx: Ctx): string | null => hostView(ctx).round?.currentTurn?.username ?? null
const queueOf = (ctx: Ctx): string[] => hostReveal(ctx).players.map((player) => player.username)
const statesOf = (ctx: Ctx): string[] => boardReveal(ctx).players.map((player) => `${player.username}:${player.state}`)
const idOf = (ctx: Ctx, name: string): string => {
  const id = hostView(ctx).players.find((player) => player.username === name)?.id
  if (!id) throw new Error(`no player ${name}`)
  return id
}

type RoundDbRow = {
  id: string
  status: string
  current_player_id: string | null
  winner_player_id: string | null
  revealed_json: string
  used_letters: string
  timer_duration_ms: number | null
  timer_ends_at_ms: number | null
  timer_remaining_ms: number | null
  reveal_phase: string | null
  reveal_cycle: number
  reveal_turn_seconds: number | null
  reveal_queue_json: string
  reveal_queue_pos: number
  reveal_prize: number | null
}

const db = (ctx: Ctx) => ctx.server.runtime.db
const roundRow = (ctx: Ctx): RoundDbRow =>
  db(ctx).prepare('SELECT r.* FROM rounds r JOIN games g ON g.current_round_id = r.id WHERE g.id = ?').get(ctx.game.gameId) as RoundDbRow
const dbRevision = (ctx: Ctx): number => (db(ctx).prepare('SELECT revision FROM games WHERE id = ?').get(ctx.game.gameId) as { revision: number }).revision
const scores = (ctx: Ctx, name: string) =>
  db(ctx).prepare('SELECT score, round_score AS roundScore FROM players WHERE game_id = ? AND username = ?').get(ctx.game.gameId, name) as {
    score: number
    roundScore: number
  }
const actionCount = (ctx: Ctx, type: string): number =>
  (db(ctx).prepare('SELECT COUNT(*) AS n FROM actions WHERE game_id = ? AND action_type = ?').get(ctx.game.gameId, type) as { n: number }).n

const wordsOf = (phrase: { words: Array<Array<{ kind: string; letter?: string | null; char?: string }>> } | undefined): string[] =>
  (phrase?.words ?? []).map((word) => word.map((tile) => (tile.kind === 'letter' ? (tile.letter ?? '_') : (tile.char ?? ''))).join(''))

async function startCycle(ctx: Ctx, seconds: number): Promise<void> {
  expect(await act(ctx, ctx.host, 'reveal:cycle-start', { seconds })).toMatchObject({ ok: true })
}

async function attempt(ctx: Ctx, name: string): Promise<Ack> {
  return act(ctx, client(ctx, name), 'solution:attempt', {})
}

async function judge(ctx: Ctx, verdict: 'correct' | 'wrong'): Promise<void> {
  expect(await act(ctx, ctx.host, 'solution:judge', { verdict })).toMatchObject({ ok: true })
}

/** Transport-only connection (no role): every game intent must be FORBIDDEN. */
async function anonymousSocket(ctx: Ctx) {
  const socket = connectSocket(ctx.server.url, { path: REALTIME_PATH, transports: ['websocket'], reconnection: false })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', reject)
  })
  return socket
}

/** Board and Player snapshots never carry the solution, the phrase id, player ids or session tokens. */
function expectNoSecrets(ctx: Ctx): void {
  const ids = hostView(ctx).players.map((player) => player.id)
  const tokens = [ctx.game.hostCookie, ...Object.values(ctx.cookies)].map((cookie) => cookie.split('=').slice(1).join('='))
  for (const snapshots of [ctx.board.snapshots, ...Object.values(ctx.players).map((item) => item.snapshots)]) {
    const json = JSON.stringify(snapshots)
    for (const secret of [SOLUTION, 'CITTÀ', 'BELLA', PHRASE_ID, ...ids, ...tokens]) expect(json).not.toContain(secret)
  }
}

describe('Reveal Rounds: manche start (timer proposal)', () => {
  it('starts between cycles with nobody playing, no timer, the default prize and 20 s proposed', async () => {
    const ctx = await setup()
    const host = hostView(ctx)
    expect(host.round).toMatchObject({ mode: 'reveal_rounds', status: 'active', solution: SOLUTION, currentTurn: null, timer: null, wheel: null, engine: null })
    expect(host.round?.reveal).toEqual({ phase: 'between_cycles', cycle: 0, seconds: null, prize: 1000, players: [], lastEvent: null, proposedSeconds: 20 })
    expect(boardView(ctx).round).toMatchObject({ currentTurn: null, timer: null, wheel: null, engine: null, winner: null })
    expect(boardReveal(ctx)).toEqual({ phase: 'between_cycles', cycle: 0, seconds: null, prize: 1000, players: [], lastEvent: null })
    expect(boardView(ctx).players.every((player) => !player.isCurrentTurn)).toBe(true)
    expect(playerView(ctx, 'Anna').me.state).toBe('waiting')
    expect(playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })
    expect(roundRow(ctx)).toMatchObject({
      reveal_phase: 'between_cycles',
      reveal_cycle: 0,
      reveal_prize: 1000,
      reveal_turn_seconds: null,
      current_player_id: null,
      timer_duration_ms: null,
      timer_ends_at_ms: null,
      timer_remaining_ms: null
    })
    expect(ctx.scheduler.pending()).toEqual([])
  })

  it('stores the Host prize of the manche and validates its bounds', async () => {
    const ctx = await setup({ config: null })
    for (const revealPrize of [-1, 100_001, 250.5, '1000', null]) {
      expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, revealPrize })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await act(ctx, ctx.host, 'game:start', { ...CONFIG, revealPrize: 2500 })).toMatchObject({ ok: true })
    expect(hostReveal(ctx).prize).toBe(2500)
    expect(boardReveal(ctx).prize).toBe(2500)
    expect(playerView(ctx, 'Bruno').round?.reveal?.prize).toBe(2500)
    expect(roundRow(ctx).reveal_prize).toBe(2500)
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'round:start', { ...NEXT_CONFIG, revealPrize: 0 })).toMatchObject({ ok: true })
    expect(hostReveal(ctx).prize).toBe(0)
    expect(roundRow(ctx).reveal_prize).toBe(0)
  })

  it('proposes the last seconds again, also in the next manche', async () => {
    const ctx = await setup()
    expect(hostReveal(ctx).proposedSeconds).toBe(20)
    await startCycle(ctx, 15)
    expect(hostReveal(ctx)).toMatchObject({ seconds: 15, proposedSeconds: 15 })
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    await startCycle(ctx, 12)
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', seconds: 12, proposedSeconds: 12 })
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'round:start', NEXT_CONFIG)).toMatchObject({ ok: true })
    expect(hostView(ctx).round).toMatchObject({ ordinal: 2, status: 'active', solution: 'MARE BLU', currentTurn: null, timer: null })
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 0, seconds: 12, proposedSeconds: 12, prize: 1000, players: [] })
    expect(roundRow(ctx)).toMatchObject({ reveal_turn_seconds: 12, reveal_cycle: 0, current_player_id: null })
    // The first cycle of the second manche is offset by the manche ordinal.
    await startCycle(ctx, 12)
    expect(queueOf(ctx)).toEqual(['Bruno', 'Carla', 'Anna'])
  })
})

describe('Reveal Rounds: Host reveals between cycles', () => {
  it('reveals a letter with its accented variants and records it as used', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: true })
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['____À', '_', '____A'])
    expect(boardView(ctx).round?.phrase.revealedCount).toBe(2)
    expect(boardView(ctx).round?.usedLetters).toEqual(['A'])
    expect(hostView(ctx).round?.usedLetters).toEqual(['A'])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: null, event: { kind: 'reveal_letters', method: 'letter', letter: 'A', count: 2 } })
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'E' })).toMatchObject({ ok: true })
    expect(wordsOf(playerView(ctx, 'Anna').round?.phrase)).toEqual(['____À', 'È', '_E__A'])
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[4,6,9,12]', used_letters: 'AE' })

    const revision = dbRevision(ctx)
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: false, code: 'REVEAL_NOTHING' })
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'letter', letter: 'Z' })).toMatchObject({ ok: false, code: 'REVEAL_NOTHING' })
    expect(dbRevision(ctx)).toBe(revision)
    expect(roundRow(ctx).used_letters).toBe('AE')
  })

  it('reveals a single hidden tile by its number and a random letter drawn by the server', async () => {
    const ctx = await setup()
    // Hidden tiles 1…11: C I T T À È B E L L A; tile 3 is the first T only.
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'tile', tile: 3 })).toMatchObject({ ok: true })
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['__T__', '_', '_____'])
    expect(hostView(ctx).round?.usedLetters).toEqual([])
    expect(boardReveal(ctx).lastEvent?.event).toEqual({ kind: 'reveal_letters', method: 'tile', letter: null, count: 1 })
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'tile', tile: 11 })).toMatchObject({ ok: false, code: 'INVALID_TILE' })
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'tile', tile: 10 })).toMatchObject({ ok: true })
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['__T__', '_', '____A'])

    // Hidden base letters, sorted: A(À) B C E I L T → the drawn value picks L (both tiles).
    ctx.random.push(pick(5, 7))
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'random' })).toMatchObject({ ok: true })
    expect(ctx.random.pending()).toBe(0)
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['__T__', '_', '__LLA'])
    expect(boardReveal(ctx).lastEvent?.event).toEqual({ kind: 'reveal_letters', method: 'random', letter: 'L', count: 2 })
    expect(hostView(ctx).round?.usedLetters).toEqual(['L'])
    // Now A(À) B C E I T: the first value draws A, revealing only the still hidden À.
    ctx.random.push(pick(0, 6))
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'random' })).toMatchObject({ ok: true })
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['__T_À', '_', '__LLA'])
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[2,4,10,11,12]', used_letters: 'LA' })
  })

  it('refuses forged reveal payloads and every non-Host role', async () => {
    const ctx = await setup()
    const revision = dbRevision(ctx)
    const forged = [
      { kind: 'tile', letter: 'A' },
      { kind: 'letter', tile: 1 },
      { kind: 'letter', letter: 'A', extra: true },
      { kind: 'letter', letter: 'a' },
      { kind: 'letter', letter: 'À' },
      { kind: 'letter', letter: 'AB' },
      { kind: 'tile', tile: 0 },
      { kind: 'tile', tile: 501 },
      { kind: 'tile', tile: 1.5 },
      { kind: 'random', letter: 'A' },
      { kind: 'all' },
      {}
    ]
    for (const payload of forged) expect(await sendIntent(ctx.host, 'reveal:letter', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' }, { gameId: 'another-game' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })

    const gameId = ctx.game.gameId
    const anonymous = await anonymousSocket(ctx)
    try {
      for (const [event, payload] of [
        ['reveal:letter', { kind: 'letter', letter: 'A' }],
        ['reveal:cycle-start', { seconds: 10 }],
        ['reveal:cycle-end', {}],
        ['solution:judge', { verdict: 'correct' }],
        ['turn:advance', {}]
      ] as const) {
        expect(await sendIntent(client(ctx, 'Anna'), event, payload)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
        expect(await sendIntent(ctx.board, event, payload, { gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
        const intent = { gameId, requestId: `anonymous-${event.replace(':', '-')}`, expectedRevision: revision, payload }
        expect(await anonymous.timeout(3000).emitWithAck(event, intent)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      }
    } finally {
      anonymous.disconnect()
    }
    expect(dbRevision(ctx)).toBe(revision)
    expect(roundRow(ctx)).toMatchObject({ revealed_json: '[]', used_letters: '', reveal_phase: 'between_cycles', reveal_cycle: 0 })
  })

  it('refuses reveals during a cycle (running turn and pending answer) and after the manche', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    for (const payload of [{ kind: 'letter', letter: 'A' }, { kind: 'tile', tile: 1 }, { kind: 'random' }]) {
      expect(await sendIntent(ctx.host, 'reveal:letter', payload)).toMatchObject({ ok: false, code: 'CYCLE_ACTIVE' })
    }
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: false, code: 'CYCLE_ACTIVE' })
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(roundRow(ctx).revealed_json).toBe('[]')
  })
})

describe('Reveal Rounds: cycles and server turn timers', () => {
  it('starts each cycle with the chosen seconds (presets and custom), rotating the first player; bounds are rejected', async () => {
    const ctx = await setup()
    const revision = dbRevision(ctx)
    for (const seconds of [2, 301, 0, -5, 4.5, '10', null]) {
      expect(await sendIntent(ctx.host, 'reveal:cycle-start', { seconds })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await sendIntent(ctx.host, 'reveal:cycle-start', { seconds: 10, auto: true })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.host, 'reveal:cycle-start', {})).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(dbRevision(ctx)).toBe(revision)

    const firsts: string[] = []
    let cycle = 0
    for (const seconds of [5, 10, 15, 20, 30, 7, 3, 300]) {
      await startCycle(ctx, seconds)
      cycle += 1
      const now = ctx.clock.now()
      firsts.push(current(ctx) ?? '-')
      if (cycle === 1) expect(queueOf(ctx)).toEqual(['Anna', 'Bruno', 'Carla'])
      if (cycle === 2) expect(queueOf(ctx)).toEqual(['Bruno', 'Carla', 'Anna'])
      expect(hostReveal(ctx)).toMatchObject({ phase: 'player_turn', cycle, seconds, proposedSeconds: seconds })
      expect(hostReveal(ctx).lastEvent?.event).toEqual({ kind: 'cycle_start', cycle, seconds })
      expect(hostView(ctx).round?.timer).toEqual({ status: 'running', durationMs: seconds * 1000, remainingMs: seconds * 1000, endsAt: now + seconds * 1000 })
      expect(boardView(ctx).round?.timer).toEqual({ status: 'running', durationMs: seconds * 1000, remainingMs: seconds * 1000, endsAt: now + seconds * 1000 })
      expect(boardView(ctx).round?.currentTurn).toBe(firsts[firsts.length - 1])
      expect(roundRow(ctx)).toMatchObject({ reveal_turn_seconds: seconds, timer_duration_ms: seconds * 1000, timer_ends_at_ms: now + seconds * 1000, timer_remaining_ms: null })
      expect(ctx.scheduler.pending().map((task) => ({ delayMs: task.delayMs, dueAt: task.dueAt }))).toEqual([{ delayMs: seconds * 1000, dueAt: now + seconds * 1000 }])
      expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
      expect(ctx.scheduler.pending()).toEqual([])
    }
    // The first player rotates fairly between cycles.
    expect(firsts).toEqual(['Anna', 'Bruno', 'Carla', 'Anna', 'Bruno', 'Carla', 'Anna', 'Bruno'])
  })

  it('refuses a second start while a cycle runs and a start with nobody active', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    expect(await sendIntent(ctx.host, 'reveal:cycle-start', { seconds: 10 })).toMatchObject({ ok: false, code: 'CYCLE_ACTIVE' })
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'reveal:cycle-start', { seconds: 10 })).toMatchObject({ ok: false, code: 'CYCLE_ACTIVE' })
    expect(roundRow(ctx).reveal_cycle).toBe(1)
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, name) })).toMatchObject({ ok: true })
    const revision = dbRevision(ctx)
    expect(await sendIntent(ctx.host, 'reveal:cycle-start', { seconds: 10 })).toMatchObject({ ok: false, code: 'NO_ACTIVE_PLAYERS' })
    expect(dbRevision(ctx)).toBe(revision)
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'between_cycles', reveal_cycle: 1, current_player_id: null })
    expect(await act(ctx, ctx.host, 'player:reactivate', { playerId: idOf(ctx, 'Carla') })).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    expect(current(ctx)).toBe('Carla')
    expect(queueOf(ctx)).toEqual(['Carla'])
  })

  it('passes the turn at the server deadline and completes the cycle after the last player, never restarting it', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    expect(current(ctx)).toBe('Anna')
    expect(statesOf(ctx)).toEqual(['Anna:current', 'Bruno:waiting', 'Carla:waiting'])
    const started = dbRevision(ctx)

    expect(await advance(ctx, 9_999)).toBe(0)
    expect(current(ctx)).toBe('Anna')
    expect(dbRevision(ctx)).toBe(started)

    expect(await advance(ctx, 1)).toBe(1)
    expect(dbRevision(ctx)).toBe(started + 1)
    expect(current(ctx)).toBe('Bruno')
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:current', 'Carla:waiting'])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'turn_end', reason: 'timeout', cycleComplete: false } })
    // A fresh full timer for the next player, from the expiry.
    expect(boardView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt: T0 + 20_000 })
    expect(playerView(ctx, 'Bruno').me.state).toBe('my_turn')
    expect(playerView(ctx, 'Bruno').actions.solve).toEqual({ allowed: true, reason: null })
    expect(playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'NOT_YOUR_TURN' })

    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBe('Carla')
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(dbRevision(ctx)).toBe(started + 3)
    expect(current(ctx)).toBeNull()
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1, seconds: 10, proposedSeconds: 10 })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:done'])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Carla', event: { kind: 'turn_end', reason: 'timeout', cycleComplete: true } })
    expect(boardView(ctx).round?.timer).toBeNull()
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'between_cycles', current_player_id: null, timer_duration_ms: null, timer_ends_at_ms: null, timer_remaining_ms: null })
    expect(ctx.scheduler.pending()).toEqual([])

    // A new cycle never starts by itself.
    expect(await advance(ctx, 600_000)).toBe(0)
    expect(dbRevision(ctx)).toBe(started + 3)
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'between_cycles', reveal_cycle: 1, current_player_id: null })
    expect(actionCount(ctx, 'reveal:timeout')).toBe(3)
    expectNoSecrets(ctx)
  })

  it('guards the expiry: a stale or repeated deadline callback never passes a turn', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    const [annaTask] = ctx.scheduler.pending()
    if (!annaTask) throw new Error('no deadline armed')
    await advance(ctx, 3_000)
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(current(ctx)).toBe('Bruno')
    expect(annaTask.cleared).toBe(true)
    const afterPass = dbRevision(ctx)

    // Anna's old deadline passes: its (cleared) callback is ignored even when invoked.
    expect(await advance(ctx, 7_000)).toBe(0)
    annaTask.callback()
    expect(dbRevision(ctx)).toBe(afterPass)
    expect(current(ctx)).toBe('Bruno')
    const roundId = roundRow(ctx).id
    expect(ctx.server.runtime.lobby.reveal.expire(ctx.game.gameId, roundId, T0 + 10_000)).toBeNull()

    const [brunoTask] = ctx.scheduler.pending()
    if (!brunoTask) throw new Error('no deadline armed')
    expect(brunoTask.dueAt).toBe(T0 + 13_000)
    expect(await advance(ctx, 3_000)).toBe(1)
    expect(dbRevision(ctx)).toBe(afterPass + 1)
    expect(current(ctx)).toBe('Carla')
    // The same callback once more, and the engine before Carla's own deadline: nothing happens.
    brunoTask.callback()
    expect(ctx.server.runtime.lobby.reveal.expire(ctx.game.gameId, roundId, T0 + 23_000)).toBeNull()
    expect(dbRevision(ctx)).toBe(afterPass + 1)
    expect(current(ctx)).toBe('Carla')
    expect(actionCount(ctx, 'reveal:timeout')).toBe(1)
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([T0 + 23_000])
  })
})

describe('Reveal Rounds: VOGLIO RISPONDERE', () => {
  it('only the current player may ask to answer; the timer freezes and never runs out while answering', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 4_000)
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(await attempt(ctx, 'Carla')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    const others: Array<[string, unknown]> = [
      ['wheel:spin-request', {}],
      ['letter:call', { letter: 'B' }],
      ['vowel:purchase', { letter: 'A', useFreeVowel: false }],
      ['joker:activate', {}],
      ['joker:cancel', {}],
      ['joker:select', { tile: 1 }],
      ['double:arm', {}]
    ]
    for (const [event, payload] of others) {
      expect(await sendIntent(client(ctx, 'Anna'), event, payload)).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    }
    expect(await sendIntent(ctx.host, 'solution:attempt', {})).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await sendIntent(client(ctx, 'Anna'), 'solution:attempt', { playerId: idOf(ctx, 'Anna') })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })

    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({
      reveal_phase: 'awaiting_judgement',
      current_player_id: idOf(ctx, 'Anna'),
      timer_duration_ms: 10_000,
      timer_ends_at_ms: null,
      timer_remaining_ms: 6_000
    })
    expect(hostView(ctx).round?.timer).toEqual({ status: 'paused', durationMs: 10_000, remainingMs: 6_000, endsAt: null })
    expect(boardView(ctx).round?.timer).toEqual({ status: 'paused', durationMs: 10_000, remainingMs: 6_000, endsAt: null })
    expect(boardReveal(ctx).phase).toBe('awaiting_judgement')
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'reveal_attempt' } })
    expect(statesOf(ctx)).toEqual(['Anna:current', 'Bruno:waiting', 'Carla:waiting'])
    expect(playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'AWAITING_JUDGEMENT' })
    expect(ctx.scheduler.pending()).toEqual([])

    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: false, code: 'AWAITING_JUDGEMENT' })
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    const frozen = dbRevision(ctx)
    // Far past the old deadline: no expiry while the player answers.
    expect(await advance(ctx, 60_000)).toBe(0)
    expect(ctx.server.runtime.lobby.reveal.expire(ctx.game.gameId, roundRow(ctx).id, T0 + 10_000)).toBeNull()
    expect(dbRevision(ctx)).toBe(frozen)
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'awaiting_judgement', timer_ends_at_ms: null, timer_remaining_ms: 6_000 })
    expect(current(ctx)).toBe('Anna')
    expect(actionCount(ctx, 'reveal:timeout')).toBe(0)
    expect(actionCount(ctx, 'solution:attempt')).toBe(1)
  })

  it('refuses an attempt between cycles and once the deadline passed (TIME_EXPIRED)', async () => {
    const ctx = await setup()
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    await startCycle(ctx, 5)
    const revision = dbRevision(ctx)
    // The deadline is reached before the server timer fired: the request is late.
    ctx.clock.advance(5_000)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: false, code: 'TIME_EXPIRED' })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'TIME_EXPIRED' })
    expect(dbRevision(ctx)).toBe(revision)
    expect(scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
    expect(runDue(ctx)).toBe(1)
    await settle(ctx, dbRevision(ctx))
    expect(current(ctx)).toBe('Bruno')
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
  })
})

describe('Reveal Rounds: persistence, restart and reconnect', () => {
  it('re-arms a running turn at startup and passes it at the persisted deadline', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 4_000)
    await restart(ctx)
    // syncAll at registration: the persisted deadline is armed again.
    expect(ctx.scheduler.pending().map((task) => ({ delayMs: task.delayMs, dueAt: task.dueAt }))).toEqual([{ delayMs: 6_000, dueAt: T0 + 10_000 }])
    await reconnectAll(ctx)
    expect(current(ctx)).toBe('Anna')
    expect(hostView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 6_000, endsAt: T0 + 10_000 })
    expect(playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: true, reason: null })
    expect(await advance(ctx, 5_999)).toBe(0)
    expect(current(ctx)).toBe('Anna')
    expect(await advance(ctx, 1)).toBe(1)
    expect(current(ctx)).toBe('Bruno')
    expect(hostView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt: T0 + 20_000 })
    expect(actionCount(ctx, 'reveal:timeout')).toBe(1)
  })

  it('passes a turn whose deadline expired while the server was down, at startup, exactly once', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 3_000)
    const before = dbRevision(ctx)
    await restart(ctx, 30_000)
    const restartedAt = ctx.clock.now()
    expect(restartedAt).toBe(T0 + 33_000)
    // Armed with a deadline already in the past: it fires right away.
    expect(ctx.scheduler.pending().map((task) => task.delayMs)).toEqual([T0 + 10_000 - restartedAt])
    expect(runDue(ctx)).toBe(1)
    expect(dbRevision(ctx)).toBe(before + 1)
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'player_turn', reveal_queue_pos: 1, timer_ends_at_ms: restartedAt + 10_000, timer_remaining_ms: null })
    await reconnectAll(ctx)
    expect(current(ctx)).toBe('Bruno')
    expect(boardView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt: restartedAt + 10_000 })
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'turn_end', reason: 'timeout', cycleComplete: false } })
    expect(actionCount(ctx, 'reveal:timeout')).toBe(1)
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([restartedAt + 10_000])
  })

  it('keeps a pending answer frozen across a restart; the Host judges it afterwards', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 4_000)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    const before = dbRevision(ctx)
    await restart(ctx, 120_000)
    expect(ctx.scheduler.pending()).toEqual([])
    expect(runDue(ctx)).toBe(0)
    await reconnectAll(ctx)
    expect(dbRevision(ctx)).toBe(before)
    expect(current(ctx)).toBe('Anna')
    expect(hostReveal(ctx).phase).toBe('awaiting_judgement')
    expect(hostView(ctx).round?.timer).toEqual({ status: 'paused', durationMs: 10_000, remainingMs: 6_000, endsAt: null })
    expect(playerView(ctx, 'Anna').me.state).toBe('my_turn')
    expect(playerView(ctx, 'Anna').actions.solve).toEqual({ allowed: false, reason: 'AWAITING_JUDGEMENT' })
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: false, code: 'AWAITING_JUDGEMENT' })
    await judge(ctx, 'correct')
    expect(scores(ctx, 'Anna')).toEqual({ score: 1000, roundScore: 1000 })
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: idOf(ctx, 'Anna') })
    expect(boardView(ctx).round?.winner).toBe('Anna')
  })

  it('restores the between-cycles state (reveals, seconds, rotation) after a restart', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: true })
    await startCycle(ctx, 15)
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'E' })).toMatchObject({ ok: true })
    await restart(ctx, 60_000)
    expect(ctx.scheduler.pending()).toEqual([])
    await reconnectAll(ctx)
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1, seconds: 15, proposedSeconds: 15, prize: 1000 })
    expect(current(ctx)).toBeNull()
    expect(hostView(ctx).round?.usedLetters).toEqual(['A', 'E'])
    expect(wordsOf(boardView(ctx).round?.phrase)).toEqual(['____À', 'È', '_E__A'])
    await startCycle(ctx, 15)
    expect(queueOf(ctx)).toEqual(['Bruno', 'Carla', 'Anna'])
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([ctx.clock.now() + 15_000])
    expectNoSecrets(ctx)
  })

  it('gives a reconnecting Player the same screen state (turn, frozen or running timer, availability)', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 4_000)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    const anna = playerView(ctx, 'Anna')
    const bruno = playerView(ctx, 'Bruno')
    await reconnect(ctx, 'Anna')
    await reconnect(ctx, 'Bruno')
    expect(playerView(ctx, 'Anna').round).toEqual(anna.round)
    expect(playerView(ctx, 'Anna').actions).toEqual(anna.actions)
    expect(playerView(ctx, 'Anna').me).toEqual(anna.me)
    expect(playerView(ctx, 'Anna').round?.timer).toEqual({ status: 'paused', durationMs: 10_000, remainingMs: 6_000, endsAt: null })
    expect(playerView(ctx, 'Bruno').me.state).toBe('waiting')
    expect(playerView(ctx, 'Bruno').actions).toEqual(bruno.actions)

    await judge(ctx, 'wrong')
    const running = playerView(ctx, 'Bruno')
    const endsAt = ctx.clock.now() + 10_000
    expect(running.round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt })
    await advance(ctx, 2_500)
    await reconnect(ctx, 'Bruno')
    // Same deadline after the reconnect, counted from the server clock.
    expect(playerView(ctx, 'Bruno').round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 7_500, endsAt })
    expect(playerView(ctx, 'Bruno').round?.reveal).toEqual(running.round?.reveal)
    expect(playerView(ctx, 'Bruno').round?.phrase).toEqual(running.round?.phrase)
    expect(playerView(ctx, 'Bruno').actions.solve).toEqual({ allowed: true, reason: null })
    expect(playerView(ctx, 'Bruno').me.state).toBe('my_turn')
  })
})
