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
 * This file: Host judgement, Host interventions during a cycle, player
 * deactivation, projections and audit. Manche start, reveals, cycles,
 * timers, VOGLIO RISPONDERE and restart: `reveal-rounds.test.ts` (same
 * harness).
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

const client = (ctx: Ctx, name: string): Client => {
  const found = ctx.players[name]
  if (!found) throw new Error(`no client ${name}`)
  return found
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

describe('Reveal Rounds: Host judgement', () => {
  it('CORRETTA after VOGLIO RISPONDERE credits the fixed prize to the solver only and ends the manche', async () => {
    const ctx = await setup({ config: { ...CONFIG, revealPrize: 2500 } })
    expect(await act(ctx, ctx.host, 'score:adjust', { playerId: idOf(ctx, 'Bruno'), score: 700, roundScore: 300 })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    await advance(ctx, 3_000)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    await judge(ctx, 'correct')

    expect(scores(ctx, 'Anna')).toEqual({ score: 2500, roundScore: 2500 })
    expect(scores(ctx, 'Bruno')).toEqual({ score: 700, roundScore: 300 })
    expect(scores(ctx, 'Carla')).toEqual({ score: 0, roundScore: 0 })
    expect(roundRow(ctx)).toMatchObject({
      status: 'ended',
      winner_player_id: idOf(ctx, 'Anna'),
      reveal_phase: 'round_ended',
      current_player_id: null,
      timer_duration_ms: null,
      timer_ends_at_ms: null,
      timer_remaining_ms: null
    })
    expect(ctx.scheduler.pending()).toEqual([])
    expect(hostView(ctx).round).toMatchObject({ status: 'ended', winner: { username: 'Anna' }, currentTurn: null, timer: null })
    expect(hostReveal(ctx).phase).toBe('round_ended')
    for (const round of [boardView(ctx).round, playerView(ctx, 'Bruno').round]) {
      expect(round).toMatchObject({ status: 'ended', winner: 'Anna', currentTurn: null, timer: null })
      expect(round?.phrase.revealedCount).toBe(round?.phrase.letterCount)
      expect(wordsOf(round?.phrase)).toEqual(['CITTÀ', 'È', 'BELLA'])
      expect(round?.reveal?.lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'reveal_judgement', verdict: 'correct', prize: 2500 } })
    }
    expect(boardView(ctx).players.find((player) => player.username === 'Anna')).toMatchObject({ score: 2500, roundScore: 2500 })
    expect(playerView(ctx, 'Anna').me).toMatchObject({ score: 2500, roundScore: 2500, state: 'round_ended' })

    // No double judgement, no late attempt, nothing re-armed.
    const revision = dbRevision(ctx)
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'wrong' })).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    expect(await advance(ctx, 60_000)).toBe(0)
    expect(dbRevision(ctx)).toBe(revision)
    expect(scores(ctx, 'Anna')).toEqual({ score: 2500, roundScore: 2500 })
    expect(actionCount(ctx, 'solution:correct')).toBe(1)
  })

  it('CORRETTA given directly during the running turn has the same effects for the current player', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 10_000)
    expect(current(ctx)).toBe('Bruno')
    await advance(ctx, 2_000)
    await judge(ctx, 'correct')
    expect(scores(ctx, 'Bruno')).toEqual({ score: 1000, roundScore: 1000 })
    expect(scores(ctx, 'Anna')).toEqual({ score: 0, roundScore: 0 })
    expect(scores(ctx, 'Carla')).toEqual({ score: 0, roundScore: 0 })
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: idOf(ctx, 'Bruno'), reveal_phase: 'round_ended', timer_ends_at_ms: null })
    expect(boardView(ctx).round).toMatchObject({ status: 'ended', winner: 'Bruno' })
    expect(boardView(ctx).round?.phrase.revealedCount).toBe(11)
    expect(ctx.scheduler.pending()).toEqual([])
    expect(actionCount(ctx, 'solution:attempt')).toBe(0)
    expect(actionCount(ctx, 'solution:correct')).toBe(1)
  })

  it('ERRATA passes to the next player with a fresh full timer and no prize; after the last player the cycle is complete', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    await advance(ctx, 4_000)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    await advance(ctx, 2_000)
    await judge(ctx, 'wrong')
    expect(current(ctx)).toBe('Bruno')
    // Never the remainder of the previous player (6 s): a fresh 10 s timer from the judgement.
    expect(hostView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt: T0 + 16_000 })
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'player_turn', timer_ends_at_ms: T0 + 16_000, timer_remaining_ms: null })
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([T0 + 16_000])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'turn_end', reason: 'wrong', cycleComplete: false } })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:current', 'Carla:waiting'])

    // Directly during the running turn: same effect.
    await judge(ctx, 'wrong')
    expect(current(ctx)).toBe('Carla')
    expect(hostView(ctx).round?.timer).toMatchObject({ status: 'running', remainingMs: 10_000, endsAt: T0 + 16_000 })
    expect(await attempt(ctx, 'Carla')).toMatchObject({ ok: true })
    await judge(ctx, 'wrong')
    expect(current(ctx)).toBeNull()
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1 })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:done'])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Carla', event: { kind: 'turn_end', reason: 'wrong', cycleComplete: true } })
    expect(roundRow(ctx)).toMatchObject({ status: 'active', winner_player_id: null, current_player_id: null, timer_ends_at_ms: null, timer_remaining_ms: null })
    expect(ctx.scheduler.pending()).toEqual([])
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(scores(ctx, name)).toEqual({ score: 0, roundScore: 0 })
    const revision = dbRevision(ctx)
    expect(await advance(ctx, 600_000)).toBe(0)
    expect(dbRevision(ctx)).toBe(revision)
    expect(roundRow(ctx).reveal_phase).toBe('between_cycles')
    expect(actionCount(ctx, 'solution:wrong')).toBe(3)
    const wrong = db(ctx).prepare("SELECT payload_json AS json FROM actions WHERE game_id = ? AND action_type = 'solution:wrong' ORDER BY rowid").all(ctx.game.gameId) as Array<{ json: string }>
    expect(wrong.map((row) => JSON.parse(row.json))).toEqual([
      { kind: 'reveal_judgement', verdict: 'wrong', prize: 0, cycleComplete: false },
      { kind: 'reveal_judgement', verdict: 'wrong', prize: 0, cycleComplete: false },
      { kind: 'reveal_judgement', verdict: 'wrong', prize: 0, cycleComplete: true }
    ])
  })

  it('refuses a judgement without a turn, from other roles, with forged payloads or a stale revision, and applies a duplicate request once', async () => {
    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'wrong' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    await startCycle(ctx, 10)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    const revision = dbRevision(ctx)
    const gameId = ctx.game.gameId
    expect(await sendIntent(client(ctx, 'Anna'), 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await sendIntent(client(ctx, 'Bruno'), 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await sendIntent(ctx.board, 'solution:judge', { verdict: 'correct' }, { gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    const anonymous = await anonymousSocket(ctx)
    try {
      const intent = { gameId, requestId: 'anonymous-judge', expectedRevision: revision, payload: { verdict: 'correct' } }
      expect(await anonymous.timeout(3000).emitWithAck('solution:judge', intent)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    } finally {
      anonymous.disconnect()
    }
    for (const payload of [{ verdict: 'maybe' }, { verdict: 'correct', playerId: idOf(ctx, 'Bruno') }, { verdict: 'correct', prize: 99_999 }, {}]) {
      expect(await sendIntent(ctx.host, 'solution:judge', payload)).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' }, { expectedRevision: revision - 1 })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(dbRevision(ctx)).toBe(revision)
    expect(roundRow(ctx)).toMatchObject({ status: 'active', reveal_phase: 'awaiting_judgement', current_player_id: idOf(ctx, 'Anna') })
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(scores(ctx, name)).toEqual({ score: 0, roundScore: 0 })

    const first = await act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' }, { requestId: 'judge-duplicate-1', expectedRevision: revision })
    expect(first).toMatchObject({ ok: true, revision: revision + 1 })
    const replay = await act(ctx, ctx.host, 'solution:judge', { verdict: 'wrong' }, { requestId: 'judge-duplicate-1', expectedRevision: revision })
    expect(replay).toEqual(first)
    expect(dbRevision(ctx)).toBe(revision + 1)
    expect(current(ctx)).toBe('Bruno')
    expect(actionCount(ctx, 'solution:wrong')).toBe(1)
    // A replay of the old revision with a new request id is stale.
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'wrong' }, { expectedRevision: revision })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(current(ctx)).toBe('Bruno')
  })
})

describe('Reveal Rounds: Host interventions during a cycle', () => {
  it('PASSA AL PROSSIMO ends the attempt (a pending answer without prize) and completes the cycle after the last player', async () => {
    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'turn:advance', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_CYCLE' })
    await startCycle(ctx, 10)
    await advance(ctx, 1_000)
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(current(ctx)).toBe('Bruno')
    expect(hostView(ctx).round?.timer).toEqual({ status: 'running', durationMs: 10_000, remainingMs: 10_000, endsAt: T0 + 11_000 })
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'turn_end', reason: 'host_pass', cycleComplete: false } })

    await advance(ctx, 500)
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(current(ctx)).toBe('Carla')
    expect(hostReveal(ctx).phase).toBe('player_turn')
    expect(roundRow(ctx)).toMatchObject({ timer_ends_at_ms: T0 + 11_500, timer_remaining_ms: null })
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([T0 + 11_500])
    expect(scores(ctx, 'Bruno')).toEqual({ score: 0, roundScore: 0 })

    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    expect(current(ctx)).toBeNull()
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1 })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:done'])
    expect(ctx.scheduler.pending()).toEqual([])
    expect(await sendIntent(ctx.host, 'turn:advance', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_CYCLE' })

    const rows = db(ctx).prepare("SELECT player_id AS playerId, reversible, payload_json AS json FROM actions WHERE game_id = ? AND action_type = 'turn:advance' ORDER BY rowid").all(ctx.game.gameId) as Array<{
      playerId: string | null
      reversible: number
      json: string
    }>
    const [anna, bruno, carla] = [idOf(ctx, 'Anna'), idOf(ctx, 'Bruno'), idOf(ctx, 'Carla')]
    expect(rows.map((row) => ({ playerId: row.playerId, reversible: row.reversible, payload: JSON.parse(row.json) as unknown }))).toEqual([
      { playerId: anna, reversible: 0, payload: { reveal: true, from: anna, to: bruno, cycleComplete: false } },
      { playerId: bruno, reversible: 0, payload: { reveal: true, from: bruno, to: carla, cycleComplete: false } },
      { playerId: carla, reversible: 0, payload: { reveal: true, from: carla, to: null, cycleComplete: true } }
    ])
    // Not undoable in Reveal Rounds.
    expect(hostView(ctx).undo.available).toBe(false)
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
  })

  it('TERMINA GIRO stops the cycle from a running turn and from a pending answer, without prize or restart', async () => {
    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_CYCLE' })
    expect(await sendIntent(ctx.host, 'reveal:cycle-end', { early: true })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    await startCycle(ctx, 10)
    await advance(ctx, 3_000)
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    expect(current(ctx)).toBeNull()
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1, seconds: 10, proposedSeconds: 10 })
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'cycle_end', cycle: 1, early: true } })
    // Whoever did not play in the cycle is not shown as "tentativo terminato".
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:out', 'Carla:out'])
    expect(boardView(ctx).round?.timer).toBeNull()
    expect(ctx.scheduler.pending()).toEqual([])
    const ended = dbRevision(ctx)
    expect(await advance(ctx, 600_000)).toBe(0)
    expect(dbRevision(ctx)).toBe(ended)

    await startCycle(ctx, 10)
    expect(current(ctx)).toBe('Bruno')
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'between_cycles', reveal_cycle: 2, current_player_id: null, timer_duration_ms: null, timer_remaining_ms: null })
    expect(scores(ctx, 'Bruno')).toEqual({ score: 0, roundScore: 0 })
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    expect(await sendIntent(ctx.host, 'solution:judge', { verdict: 'correct' })).toMatchObject({ ok: false, code: 'NO_PENDING_SOLUTION' })
    expect(actionCount(ctx, 'reveal:cycle-end')).toBe(2)
    await startCycle(ctx, 10)
    expect(current(ctx)).toBe('Carla')
  })

  it('Termina manche during a cycle ends the round without winner, prize or timer', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    expect(await attempt(ctx, 'Anna')).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(roundRow(ctx)).toMatchObject({
      status: 'ended',
      winner_player_id: null,
      reveal_phase: 'round_ended',
      current_player_id: null,
      timer_duration_ms: null,
      timer_ends_at_ms: null,
      timer_remaining_ms: null
    })
    expect(ctx.scheduler.pending()).toEqual([])
    expect(boardView(ctx).round).toMatchObject({ status: 'ended', winner: null, currentTurn: null, timer: null })
    expect(boardView(ctx).round?.phrase.revealedCount).toBe(0)
    for (const name of ['Anna', 'Bruno', 'Carla']) expect(scores(ctx, name)).toEqual({ score: 0, roundScore: 0 })
    const ended = dbRevision(ctx)
    expect(await advance(ctx, 600_000)).toBe(0)
    expect(dbRevision(ctx)).toBe(ended)
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    for (const [event, payload] of [
      ['reveal:cycle-start', { seconds: 10 }],
      ['reveal:cycle-end', {}],
      ['turn:advance', {}],
      ['solution:judge', { verdict: 'correct' }]
    ] as const) {
      expect(await sendIntent(ctx.host, event, payload)).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    }

    // During a running turn too.
    expect(await act(ctx, ctx.host, 'round:start', NEXT_CONFIG)).toMatchObject({ ok: true })
    await startCycle(ctx, 5)
    expect(ctx.scheduler.pending()).toHaveLength(1)
    expect(await act(ctx, ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(ctx.scheduler.pending()).toEqual([])
    expect(roundRow(ctx)).toMatchObject({ status: 'ended', winner_player_id: null, timer_ends_at_ms: null })
    expect(await advance(ctx, 10_000)).toBe(0)
    expect(actionCount(ctx, 'reveal:timeout')).toBe(0)
  })
})

describe('Reveal Rounds: player deactivation during a cycle', () => {
  it('disabling the current player mid-turn and eliminating one mid-answer passes to the next player of the cycle', async () => {
    const ctx = await setup({ players: ['Anna', 'Bruno', 'Carla', 'Dario'] })
    await startCycle(ctx, 10)
    await advance(ctx, 2_000)
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Anna') })).toMatchObject({ ok: true })
    expect(current(ctx)).toBe('Bruno')
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'player_turn', reveal_queue_pos: 1, timer_ends_at_ms: T0 + 12_000 })
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([T0 + 12_000])
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Anna', event: { kind: 'turn_end', reason: 'player_inactive', cycleComplete: false } })

    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
    await advance(ctx, 1_000)
    const brunoId = idOf(ctx, 'Bruno')
    expect(await act(ctx, ctx.host, 'player:eliminate', { playerId: brunoId })).toMatchObject({ ok: true })
    expect(current(ctx)).toBe('Carla')
    expect(roundRow(ctx)).toMatchObject({ reveal_phase: 'player_turn', reveal_queue_pos: 2, timer_ends_at_ms: T0 + 13_000, timer_remaining_ms: null })
    expect(scores(ctx, 'Bruno')).toEqual({ score: 0, roundScore: 0 })
    expect(boardView(ctx).players.map((player) => player.username)).toEqual(['Anna', 'Carla', 'Dario'])
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Carla:current', 'Dario:waiting'])

    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBe('Dario')
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBeNull()
    expect(hostReveal(ctx)).toMatchObject({ phase: 'between_cycles', cycle: 1 })
    // The next cycle only has the active players, and still skips the disabled and the eliminated one.
    await startCycle(ctx, 10)
    expect(JSON.parse(roundRow(ctx).reveal_queue_json)).toEqual([idOf(ctx, 'Carla'), idOf(ctx, 'Dario')])
    expect(current(ctx)).toBe('Carla')
  })

  it('skips a player disabled before their turn; a reactivated player still in the cycle order plays', async () => {
    const ctx = await setup()
    await startCycle(ctx, 10)
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Carla') })).toMatchObject({ ok: true })
    // The current turn is untouched.
    expect(current(ctx)).toBe('Anna')
    expect(roundRow(ctx).timer_ends_at_ms).toBe(T0 + 10_000)
    expect(ctx.scheduler.pending().map((task) => task.dueAt)).toEqual([T0 + 10_000])
    expect(statesOf(ctx)).toEqual(['Anna:current', 'Bruno:waiting', 'Carla:out'])
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBe('Bruno')
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBeNull()
    expect(boardReveal(ctx).lastEvent).toMatchObject({ username: 'Bruno', event: { kind: 'turn_end', reason: 'timeout', cycleComplete: true } })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:out'])
    expect(actionCount(ctx, 'reveal:timeout')).toBe(2)

    await startCycle(ctx, 10)
    expect(queueOf(ctx)).toEqual(['Bruno', 'Anna'])
    expect(await act(ctx, ctx.host, 'player:reactivate', { playerId: idOf(ctx, 'Carla') })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    expect(queueOf(ctx)).toEqual(['Carla', 'Anna', 'Bruno'])

    // Disabled during the cycle and reactivated before their turn: still plays.
    expect(await act(ctx, ctx.host, 'player:disable', { playerId: idOf(ctx, 'Bruno') })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'player:reactivate', { playerId: idOf(ctx, 'Bruno') })).toMatchObject({ ok: true })
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBe('Anna')
    expect(await advance(ctx, 10_000)).toBe(1)
    expect(current(ctx)).toBe('Bruno')
  })
})

describe('Reveal Rounds: projections and audit', () => {
  it('Board and Player never receive the solution or player ids; the Host does get the solution and the proposed seconds', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    expect(statesOf(ctx)).toEqual(['Anna:current', 'Bruno:waiting', 'Carla:waiting'])
    expect(boardView(ctx).round?.currentTurn).toBe('Anna')
    expect(boardView(ctx).players.map((player) => player.isCurrentTurn)).toEqual([true, false, false])
    expect(playerView(ctx, 'Carla').roster.map((player) => player.isCurrentTurn)).toEqual([true, false, false])
    await advance(ctx, 10_000)
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:current', 'Carla:waiting'])
    expect(playerView(ctx, 'Anna').round?.reveal?.phase).toBe('awaiting_judgement')
    await judge(ctx, 'wrong')
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:current'])
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    expect(statesOf(ctx)).toEqual(['Anna:done', 'Bruno:done', 'Carla:done'])

    const host = hostView(ctx)
    expect(host.round?.solution).toBe(SOLUTION)
    expect(host.round?.phraseId).toBe(PHRASE_ID)
    expect(host.round?.reveal).toMatchObject({ proposedSeconds: 10, seconds: 10, prize: 1000 })
    expect(host.players.every((player) => typeof player.id === 'string' && player.id.length > 0)).toBe(true)
    expect(boardView(ctx).round?.reveal).not.toHaveProperty('proposedSeconds')
    expect(boardView(ctx).round?.reveal?.players.every((player) => Object.keys(player).sort().join() === 'state,username')).toBe(true)
    expect(boardView(ctx).round).not.toHaveProperty('solution')
    expect(playerView(ctx, 'Anna').round).not.toHaveProperty('solution')
    expectNoSecrets(ctx)
  })

  it('audits every reveal action without the solution text or session tokens', async () => {
    const ctx = await setup()
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'letter', letter: 'A' })).toMatchObject({ ok: true })
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'tile', tile: 1 })).toMatchObject({ ok: true })
    // Hidden base letters after A and the C tile: B E I L T → E.
    ctx.random.push(pick(1, 5))
    expect(await act(ctx, ctx.host, 'reveal:letter', { kind: 'random' })).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    await advance(ctx, 10_000)
    expect(await attempt(ctx, 'Bruno')).toMatchObject({ ok: true })
    await judge(ctx, 'wrong')
    expect(await act(ctx, ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    expect(await act(ctx, ctx.host, 'reveal:cycle-end', {})).toMatchObject({ ok: true })
    await startCycle(ctx, 10)
    expect(current(ctx)).toBe('Carla')
    await judge(ctx, 'correct')

    const [anna, bruno, carla] = [idOf(ctx, 'Anna'), idOf(ctx, 'Bruno'), idOf(ctx, 'Carla')]
    const roundId = roundRow(ctx).id
    const rows = db(ctx).prepare('SELECT action_type AS type, round_id AS roundId, player_id AS playerId, payload_json AS json FROM actions WHERE game_id = ? ORDER BY rowid').all(ctx.game.gameId) as Array<{
      type: string
      roundId: string | null
      playerId: string | null
      json: string
    }>
    const reveal = rows.filter((row) => /^(reveal|solution|turn):/.test(row.type))
    expect(reveal.map((row) => [row.type, row.playerId, JSON.parse(row.json) as unknown])).toEqual([
      ['reveal:letter', null, { kind: 'reveal_letters', method: 'letter', letter: 'A', count: 2 }],
      ['reveal:letter', null, { kind: 'reveal_letters', method: 'tile', letter: null, count: 1 }],
      ['reveal:letter', null, { kind: 'reveal_letters', method: 'random', letter: 'E', count: 2 }],
      ['reveal:cycle-start', anna, { kind: 'cycle_start', cycle: 1, seconds: 10 }],
      ['reveal:timeout', anna, { kind: 'turn_end', reason: 'timeout', cycleComplete: false }],
      ['solution:attempt', bruno, { kind: 'reveal_attempt' }],
      ['solution:wrong', bruno, { kind: 'reveal_judgement', verdict: 'wrong', prize: 0, cycleComplete: false }],
      ['turn:advance', carla, { reveal: true, from: carla, to: null, cycleComplete: true }],
      ['reveal:cycle-start', bruno, { kind: 'cycle_start', cycle: 2, seconds: 10 }],
      ['reveal:cycle-end', bruno, { kind: 'cycle_end', cycle: 2, early: true }],
      ['reveal:cycle-start', carla, { kind: 'cycle_start', cycle: 3, seconds: 10 }],
      ['solution:correct', carla, { kind: 'reveal_judgement', verdict: 'correct', prize: 1000 }]
    ])
    expect(reveal.every((row) => row.roundId === roundId)).toBe(true)
    const start = rows.find((row) => row.type === 'game:start')
    expect(JSON.parse(start?.json ?? '{}')).toMatchObject({ mode: 'reveal_rounds', revealPrize: 1000 })

    const tokens = [ctx.game.hostCookie, ...Object.values(ctx.cookies)].map((cookie) => cookie.split('=').slice(1).join('='))
    for (const row of rows) {
      for (const secret of [SOLUTION, 'CITTÀ', 'BELLA', ...tokens]) expect(row.json).not.toContain(secret)
      expect(row.json).not.toMatch(/token|cookie|session/i)
    }
    const logs = JSON.stringify(ctx.server.logs)
    for (const secret of [SOLUTION, ...tokens]) expect(logs).not.toContain(secret)
    expectNoSecrets(ctx)
  })
})
