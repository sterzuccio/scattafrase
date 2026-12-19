import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect } from 'vitest'
import { createManualClock, type Clock, type ManualClock } from '../../shared/clock'
import type { BoardGameSnapshot, HostGameSnapshot, PlayerGameSnapshot } from '../../shared/game/contract'
import type { RandomSource } from '../../shared/random'
import type { Scheduler } from '../../server/lib/lobby/runtime'
import { useTempDirs } from './temp-dir'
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
} from './lobby-server'

/**
 * Integration harness for the time modes (Flash, Flash Progressive,
 * Timed) over the real stack (SQLite file + migrations + Socket.IO), with an
 * injected manual clock, a manual scheduler (server deadlines run only when
 * the test advances time) and test-driven game randomness. Same approach as
 * the Reveal Rounds tests.
 */

export type ControlledRandom = RandomSource & { push(...values: number[]): void; pending(): number }

/** Game randomness driven by the test: queued values first, then 0. */
export function controlledRandom(): ControlledRandom {
  const queue: number[] = []
  return { next: () => queue.shift() ?? 0, push: (...values) => void queue.push(...values), pending: () => queue.length }
}

type Task = { callback: () => void; delayMs: number; dueAt: number; cleared: boolean; fired: boolean }
export type ManualScheduler = Scheduler & { tasks: Task[]; pending(): Task[] }

/** Records every armed deadline; nothing runs until the test advances the clock and runs the due callbacks. */
export function manualScheduler(clock: Clock): ManualScheduler {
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

export type PhraseSpec = { id: string; text: string; tags?: string[]; hints?: Array<{ id: string; text: string }> }
export type Client = { socket: ClientSocket; snapshots: AnySnapshot[] }
export type Ack = { ok: boolean; code?: string; message?: string; revision: number }

export type ModeCtx = {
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
export const T0 = Date.UTC(2026, 9, 10, 12, 0, 0)

/** Must be called at the top level of a test file (registers the cleanup hooks). */
export function useModeHarness(phrases: Record<string, PhraseSpec[]>, includeWheel = false) {
  const temp = useTempDirs()
  const servers: LobbyTestServer[] = []
  afterEach(async () => {
    for (const server of servers.splice(0)) await server.close()
  })

  const contentDir = (): string => {
    const dir = temp.create()
    mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
    for (const [difficulty, list] of Object.entries(phrases)) {
      const [language, level] = difficulty.includes('/') ? difficulty.split('/') : ['it', difficulty]
      mkdirSync(join(dir, 'phrases', language!), { recursive: true })
      writeFileSync(join(dir, 'phrases', language!, `${level}.json`), JSON.stringify(list.map((phrase) => ({ tags: ['test'], hints: [], ...phrase }))))
    }
    if (includeWheel) {
      mkdirSync(join(dir, 'wheels'))
      copyFileSync('examples/wheels/standard.json', join(dir, 'wheels', 'standard.json'))
    }
    return dir
  }

  const boot = async (base: Pick<ModeCtx, 'dataDir' | 'content' | 'random' | 'clock'>): Promise<{ server: LobbyTestServer; scheduler: ManualScheduler }> => {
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

  const connectAll = async (ctx: Pick<ModeCtx, 'server' | 'game' | 'cookies'>): Promise<Pick<ModeCtx, 'host' | 'board' | 'players'>> => {
    const host = await connectClient(ctx.server, { auth: { view: 'host' }, cookie: ctx.game.hostCookie })
    const board = await connectClient(ctx.server, { auth: { view: 'board', code: ctx.game.code } })
    const players: Record<string, Client> = {}
    for (const [name, cookie] of Object.entries(ctx.cookies)) players[name] = await connectClient(ctx.server, { auth: { view: 'player' }, cookie })
    return { host, board, players }
  }

  const harness = {
    async setup(options: { players?: string[]; config?: Record<string, unknown> | null; random?: number[] } = {}): Promise<ModeCtx> {
      const dataDir = temp.create()
      const content = contentDir()
      const random = controlledRandom()
      const clock = createManualClock(T0)
      const { server, scheduler } = await boot({ dataDir, content, random, clock })
      const game = await createGame(server)
      const cookies: Record<string, string> = {}
      for (const name of options.players ?? ['Anna', 'Bruno', 'Carla']) cookies[name] = (await joinGame(server, game.code, name)).playerCookie
      const base = { server, scheduler, clock, game, dataDir, content, random, cookies }
      const ctx: ModeCtx = { ...base, ...(await connectAll(base)) }
      if (options.random) random.push(...options.random)
      if (options.config) expect(await harness.act(ctx, ctx.host, 'game:start', options.config)).toMatchObject({ ok: true })
      return ctx
    },

    /** Stops the server (optionally letting time pass while it is down) and starts a new one on the same data directory, clock and content. */
    async restart(ctx: ModeCtx, downMs = 0): Promise<void> {
      await ctx.server.close()
      servers.splice(servers.indexOf(ctx.server), 1)
      if (downMs > 0) ctx.clock.advance(downMs)
      Object.assign(ctx, await boot(ctx))
      Object.assign(ctx, await connectAll(ctx))
    },

    client(ctx: ModeCtx, name: string): Client {
      const found = ctx.players[name]
      if (!found) throw new Error(`no client ${name}`)
      return found
    },

    async settle(ctx: ModeCtx, revision: number): Promise<void> {
      const clients = [ctx.host, ctx.board, ...Object.values(ctx.players)]
      const revisionOf = (item: Client): number => (item.snapshots[item.snapshots.length - 1] as { revision?: number } | undefined)?.revision ?? -1
      await waitFor(() => clients.every((item) => !item.socket.connected || revisionOf(item) >= revision))
    },

    async act(ctx: ModeCtx, who: Client, event: string, payload: unknown, overrides: Parameters<typeof sendIntent>[3] = {}): Promise<Ack> {
      const ack = await sendIntent(who, event, payload, overrides)
      if (ack.ok) await harness.settle(ctx, ack.revision)
      return ack
    },

    /** Runs the due deadline callbacks (in deadline order) as the real timers would; returns how many ran. */
    runDue(ctx: ModeCtx): number {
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
    },

    /** Moves the server clock forward, fires the due deadlines and waits for the resulting snapshots. */
    async advance(ctx: ModeCtx, ms: number): Promise<number> {
      ctx.clock.advance(ms)
      const ran = harness.runDue(ctx)
      await harness.settle(ctx, harness.dbRevision(ctx))
      return ran
    },

    hostView: (ctx: ModeCtx) => lastSnapshot<HostGameSnapshot>(ctx.host.snapshots),
    boardView: (ctx: ModeCtx) => lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots),
    playerView: (ctx: ModeCtx, name: string) => lastSnapshot<PlayerGameSnapshot>(harness.client(ctx, name).snapshots),

    idOf(ctx: ModeCtx, name: string): string {
      const id = harness.hostView(ctx).players.find((player) => player.username === name)?.id
      if (!id) throw new Error(`no player ${name}`)
      return id
    },

    roundRow: (ctx: ModeCtx) =>
      ctx.server.runtime.db.prepare('SELECT r.* FROM rounds r JOIN games g ON g.current_round_id = r.id WHERE g.id = ?').get(ctx.game.gameId) as Record<string, unknown>,
    dbRevision: (ctx: ModeCtx): number =>
      (ctx.server.runtime.db.prepare('SELECT revision FROM games WHERE id = ?').get(ctx.game.gameId) as { revision: number }).revision,
    scores: (ctx: ModeCtx, name: string) =>
      ctx.server.runtime.db.prepare('SELECT score, round_score AS roundScore FROM players WHERE game_id = ? AND username = ?').get(ctx.game.gameId, name) as {
        score: number
        roundScore: number
      },
    actions: (ctx: ModeCtx, type: string) =>
      (ctx.server.runtime.db.prepare('SELECT payload_json AS payload FROM actions WHERE game_id = ? AND action_type = ? ORDER BY rowid').all(ctx.game.gameId, type) as Array<{ payload: string }>).map(
        (row) => JSON.parse(row.payload) as Record<string, unknown>
      ),
    /** Masked words as strings (`_` = hidden letter). */
    wordsOf: (phrase: { words: Array<Array<{ kind: string; letter?: string | null; char?: string }>> } | undefined): string[] =>
      (phrase?.words ?? []).map((word) => word.map((tile) => (tile.kind === 'letter' ? (tile.letter ?? '_') : (tile.char ?? ''))).join(''))
  }
  return harness
}
