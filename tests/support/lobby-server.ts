import { PAIR_COOKIE } from '../../server/lib/lobby/cookies'
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { io as connect, type Socket } from 'socket.io-client'
import type { GameSnapshot } from '../../shared/game/contract'
import type { LobbyHandshakeAuth, LobbySnapshot } from '../../shared/lobby/contract'
import { REALTIME_PATH, type ClientToServerEvents, type ServerToClientEvents } from '../../shared/realtime/contract'
import { readMigrationDirectory } from '../../server/lib/db/migrations'
import { readCookie, sessionCookieOptions } from '../../server/lib/lobby/cookies'
import { availabilityRoute } from '../../server/lib/game/availability-route'
import { upgradeNoticeRoute } from '../../server/lib/content/upgrade-notice-route'
import {
  createGameRoute,
  historyRoute, plansRoute,
  hostSessionRoute,
  joinRoute,
  transferRoute,
  lobbyLookupRoute,
  playerSessionRoute,
  type BootstrapRequest,
  type BootstrapResponse
} from '../../server/lib/lobby/http'
import type { NetworkInterfaces } from '../../server/lib/lobby/public-url'
import type { RateLimitRule, RateLimitRuleName } from '../../server/lib/lobby/rate-limit'
import { registerLobbyRealtime, type LobbyRealtime } from '../../server/lib/realtime/lobby'
import { createRealtimeTransport, type RealtimeTransport } from '../../server/lib/realtime/transport'
import { HOST_SESSION_COOKIE, PLAYER_SESSION_COOKIE } from '../../server/lib/lobby/cookies'
import { startServerRuntime, type ServerRuntime } from '../../server/lib/startup'
import type { LogRecord } from '../../server/lib/logger'
import type { ContentOrigin } from '../../server/lib/content/phrases'
import type { RandomSource } from '../../shared/random'
import type { Clock } from '../../shared/clock'
import type { Scheduler } from '../../server/lib/lobby/runtime'
import type { EditorTestHooks } from '../../server/lib/content/editor-service'
import { EDITOR_SESSION_COOKIE } from '../../server/lib/editor/auth'
import { editorCookieHeader, handleEditorRequest, type EditorRequest } from '../../server/lib/editor/http'

/**
 * Full lobby/game server stack for integration tests: real runtime (SQLite file,
 * migrations, lobby service), Socket.IO transport with the lobby middlewares
 * and the HTTP bootstrap handlers on a plain Node server. No Nitro involved:
 * the production wiring is covered by the E2E suite.
 */

const migrations = readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url)))
export const TEST_SECRET = 'integration-fixture-not-a-real-secret-K8p3Z1x9V4'
export const FAKE_LAN_IP = '192.168.50.20'
export const FAKE_INTERFACES: NetworkInterfaces = {
  lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '255.0.0.0', mac: '00:00:00:00:00:00', cidr: '127.0.0.1/8' }],
  en0: [{ address: FAKE_LAN_IP, family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: 'aa:bb:cc:dd:ee:ff', cidr: `${FAKE_LAN_IP}/24` }]
}

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>

/** Any role snapshot: `lobby:snapshot` in the lobby, `game:snapshot` once the game is playing. */
export type AnySnapshot = import('../../shared/realtime/contract').AutomaticView | LobbySnapshot | GameSnapshot | import('../../shared/realtime/contract').PauseView

export type LobbyTestServer = {
  url: string
  port: number
  sockets(): number
  runtime: ServerRuntime
  realtime: LobbyRealtime
  logs: LogRecord[]
  close(): Promise<void>
}

export async function startLobbyTestServer(options: {
  dataDir: string
  port?: number
  interfaces?: NetworkInterfaces
  rateLimits?: Partial<Record<RateLimitRuleName, RateLimitRule>>
  env?: Record<string, string>
  /** Phrase content roots (default: the two-phrase fixture). */
  contentRoots?: Array<{ origin: ContentOrigin; dir: string }>
  random?: RandomSource
  /** Server clock and turn-deadline scheduler (Reveal Rounds timers); real ones by default. */
  clock?: Clock
  scheduler?: Scheduler
  /** Content editor failure injection. */
  editorHooks?: EditorTestHooks
}): Promise<LobbyTestServer> {
  const logs: LogRecord[] = []
  const runtime = startServerRuntime({
    env: { NUXT_SESSION_SECRET: TEST_SECRET, SCATTAFRASE_DATA_DIR: options.dataDir, SCATTAFRASE_LOG_LEVEL: 'debug', ...options.env },
    mode: 'production',
    cwd: options.dataDir,
    ...(options.clock ? { clock: options.clock } : {}),
    migrations,
    logSink: (record) => logs.push(record),
    ...(options.editorHooks ? { editorHooks: options.editorHooks } : {}),
    lobby: {
      interfaces: () => options.interfaces ?? FAKE_INTERFACES,
      hostname: () => 'wheel-test-host',
      contentRoots: options.contentRoots ?? [{ origin: 'examples', dir: fileURLToPath(new URL('../fixtures/legacy', import.meta.url)) }],
      ...(options.random ? { random: options.random } : {}),
      ...(options.scheduler ? { scheduler: options.scheduler } : {}),
      ...(options.rateLimits ? { rateLimits: options.rateLimits } : {})
    }
  })
  const transport: RealtimeTransport = createRealtimeTransport({ logger: runtime.logger })
  const realtime = registerLobbyRealtime(transport.io, { lobby: runtime.lobby, logger: runtime.logger })
  runtime.editor.service.onChange(() => realtime.broadcastAll())
  const logger = runtime.logger.child('lobby')

  const httpServer: HttpServer = createServer((req, res) => {
    void handleHttp(req, res)
  })

  async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: unknown
    try {
      body = raw ? JSON.parse(raw) : undefined
    } catch {
      body = undefined
    }
    const request: BootstrapRequest = {
      ip: req.socket.remoteAddress ?? 'unknown',
      host: req.headers.host,
      origin: req.headers.origin,
      contentType: req.headers['content-type'],
      protocol: 'http',
      pairToken: readCookie(req.headers.cookie, PAIR_COOKIE),
      hostToken: readCookie(req.headers.cookie, HOST_SESSION_COOKIE),
      playerToken: readCookie(req.headers.cookie, PLAYER_SESSION_COOKIE)
    }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path.startsWith('/api/editor/')) {
      // Test-only: `x-test-remote-address` simulates a LAN device (every test request really comes from loopback).
      const simulated = req.headers['x-test-remote-address']
      const editorRequest: EditorRequest = {
        method: req.method ?? 'GET',
        path: path.slice('/api/editor/'.length),
        ip: typeof simulated === 'string' ? simulated : (req.socket.remoteAddress ?? 'unknown'),
        host: req.headers.host,
        origin: req.headers.origin,
        contentType: req.headers['content-type'],
        protocol: 'http',
        editorToken: readCookie(req.headers.cookie, EDITOR_SESSION_COOKIE)
      }
      const editorResponse = handleEditorRequest(runtime.editor, editorRequest, raw === '' ? undefined : body)
      const editorHeaders: Record<string, string> = { 'content-type': 'application/json', 'cache-control': 'no-store' }
      if (editorResponse.setCookie) editorHeaders['set-cookie'] = editorCookieHeader(editorResponse.setCookie)
      Object.assign(editorHeaders, editorResponse.headers)
      if (editorResponse.raw) {
        res.writeHead(editorResponse.status, { ...editorHeaders, ...editorResponse.raw.headers }).end(editorResponse.raw.text)
        return
      }
      res.writeHead(editorResponse.status, editorHeaders).end(JSON.stringify(editorResponse.body))
      return
    }
    let response: BootstrapResponse<unknown>
    if (req.method === 'POST' && path === '/api/games') response = createGameRoute(runtime.lobby, logger, request)
    else if (req.method === 'POST' && path === '/api/lobby/join') response = joinRoute(runtime.lobby, logger, request, body)
    else if (req.method === 'POST' && path === '/api/session/transfer') response = transferRoute(runtime.lobby, logger, request, body)
    else if (path === '/api/session/plans' && (req.method === 'GET' || req.method === 'POST')) response = plansRoute(runtime.lobby, logger, request, req.method === 'POST' ? { body } : undefined)
    else if (req.method === 'POST' && path === '/api/session/availability') response = availabilityRoute(runtime.lobby, logger, request, body)
    else if (req.method === 'GET' && path === '/api/session/history') response = historyRoute(runtime.lobby, logger, request)
    else if (path === '/api/session/notice' && (req.method === 'GET' || req.method === 'POST')) response = upgradeNoticeRoute(runtime.lobby, runtime.notices, logger, request, req.method === 'POST' ? { body } : undefined)
    else if (req.method === 'GET' && path === '/api/session/host') response = hostSessionRoute(runtime.lobby, logger, request)
    else if (req.method === 'GET' && path === '/api/session/player') response = playerSessionRoute(runtime.lobby, logger, request)
    else if (req.method === 'GET' && path.startsWith('/api/lobby/')) {
      response = lobbyLookupRoute(runtime.lobby, logger, request, decodeURIComponent(path.slice('/api/lobby/'.length)))
    } else {
      res.writeHead(404).end()
      return
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (response.setCookie) {
      const options = sessionCookieOptions('http')
      headers['set-cookie'] = `${response.setCookie.name}=${response.setCookie.value}; Max-Age=${options.maxAge}; Path=/; HttpOnly; SameSite=Lax`
    }
    if (response.changedGameId) realtime.broadcast(response.changedGameId)
    res.writeHead(response.status, headers).end(JSON.stringify(response.body))
  }

  transport.engine.attach(httpServer, { path: REALTIME_PATH })
  await new Promise<void>((resolve) => httpServer.listen(options.port ?? 0, '127.0.0.1', resolve))
  const port = (httpServer.address() as AddressInfo).port
  const clients = new Set<ClientSocket>()
  activeClients.set(port, clients)

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    sockets: () => transport.io.sockets.sockets.size,
    runtime,
    realtime,
    logs,
    async close() {
      for (const client of clients) client.disconnect()
      realtime.close()
      await transport.close()
      httpServer.closeAllConnections()
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      runtime.close()
    }
  }
}

const activeClients = new Map<number, Set<ClientSocket>>()

export type HttpResult<T = unknown> = { status: number; body: T; setCookie: string | null }

/** Minimal HTTP client; `cookie` is a raw Cookie header value. */
export async function http<T = unknown>(
  server: LobbyTestServer,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; cookie?: string; origin?: string; contentType?: string; headers?: Record<string, string> } = {}
): Promise<HttpResult<T>> {
  const headers: Record<string, string> = { ...options.headers }
  if (options.cookie) headers.cookie = options.cookie
  if (options.origin) headers.origin = options.origin
  if (method === 'POST') headers['content-type'] = options.contentType ?? 'application/json'
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  })
  return { status: response.status, body: (await response.json()) as T, setCookie: response.headers.get('set-cookie') }
}

/** `name=value` from a Set-Cookie header. */
export function cookiePair(setCookie: string | null): string {
  if (!setCookie) throw new Error('expected a Set-Cookie header')
  return setCookie.split(';')[0] as string
}

export async function createGame(server: LobbyTestServer): Promise<{ gameId: string; code: string; hostCookie: string }> {
  const result = await http<{ gameId: string; code: string }>(server, 'POST', '/api/games')
  if (result.status !== 201) throw new Error(`create game failed: ${result.status}`)
  return { ...result.body, hostCookie: cookiePair(result.setCookie) }
}

export async function joinGame(
  server: LobbyTestServer,
  code: string,
  username: string
): Promise<{ gameId: string; playerCookie: string }> {
  const result = await http<{ gameId: string }>(server, 'POST', '/api/lobby/join', { body: { code, username } })
  if (result.status !== 200) throw new Error(`join failed: ${result.status} ${JSON.stringify(result.body)}`)
  return { gameId: result.body.gameId, playerCookie: cookiePair(result.setCookie) }
}

/** Connects a Socket.IO client; resolves with the socket and its first snapshot. */
export async function connectClient(
  server: LobbyTestServer,
  options: {
    auth?: LobbyHandshakeAuth
    cookie?: string
    origin?: string
    transport?: 'websocket' | 'polling'
  } = {}
): Promise<{ socket: ClientSocket; snapshots: AnySnapshot[]; first: AnySnapshot }> {
  const extraHeaders: Record<string, string> = {}
  if (options.cookie) extraHeaders.cookie = options.cookie
  if (options.origin) extraHeaders.origin = options.origin
  const socket: ClientSocket = connect(server.url, {
    path: REALTIME_PATH,
    transports: [options.transport ?? 'websocket'],
    reconnection: false,
    timeout: 3000,
    extraHeaders,
    ...(options.auth ? { auth: options.auth } : {})
  })
  activeClients.get(server.port)?.add(socket)
  const snapshots: AnySnapshot[] = []
  socket.on('lobby:snapshot', (snapshot) => snapshots.push(snapshot))
  socket.on('game:snapshot', (snapshot) => snapshots.push(snapshot))
  socket.on('game:automatic', (snapshot) => snapshots.push(snapshot))
  socket.on('game:paused', (snapshot) => snapshots.push(snapshot))
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', (error) => reject(error))
  })
  await waitFor(() => snapshots.length > 0)
  return { socket, snapshots, first: snapshots[0] as AnySnapshot }
}

/** Connect expected to fail: resolves with the connect_error code. */
export async function connectError(
  server: LobbyTestServer,
  options: { auth?: LobbyHandshakeAuth; cookie?: string; origin?: string; transport?: 'websocket' | 'polling' }
): Promise<string> {
  const extraHeaders: Record<string, string> = {}
  if (options.cookie) extraHeaders.cookie = options.cookie
  if (options.origin) extraHeaders.origin = options.origin
  const socket: ClientSocket = connect(server.url, {
    path: REALTIME_PATH,
    transports: [options.transport ?? 'websocket'],
    reconnection: false,
    timeout: 3000,
    extraHeaders,
    ...(options.auth ? { auth: options.auth } : {})
  })
  activeClients.get(server.port)?.add(socket)
  return new Promise<string>((resolve, reject) => {
    socket.once('connect', () => reject(new Error('expected the connection to be refused')))
    socket.once('connect_error', (error) => resolve((error as Error & { data?: { code?: string } }).data?.code ?? error.message))
  })
}

export async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export function lastSnapshot<T extends AnySnapshot>(snapshots: AnySnapshot[]): T {
  const snapshot = snapshots[snapshots.length - 1]
  if (!snapshot) throw new Error('no snapshot received')
  return snapshot as T
}

let requestCounter = 0
export function requestId(): string {
  requestCounter += 1
  return `req-${Date.now().toString(36)}-${requestCounter}`
}

/** Sends any intent with the strict envelope built on the Host's latest snapshot (overridable). */
export async function sendIntent(
  client: { socket: ClientSocket; snapshots: AnySnapshot[] },
  event: string,
  payload: unknown,
  overrides: { requestId?: string; expectedRevision?: number; gameId?: string } = {}
): Promise<{ ok: boolean; code?: string; message?: string; revision: number }> {
  const snapshot = client.snapshots[client.snapshots.length - 1] as { gameId?: string; revision?: number } | undefined
  const intent = {
    gameId: overrides.gameId ?? snapshot?.gameId ?? 'unknown-game',
    requestId: overrides.requestId ?? requestId(),
    expectedRevision: overrides.expectedRevision ?? snapshot?.revision ?? 0,
    payload
  }
  const untyped = client.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<{ ok: boolean; code?: string; message?: string; revision: number }> } }
  return untyped.timeout(3000).emitWithAck(event, intent)
}
