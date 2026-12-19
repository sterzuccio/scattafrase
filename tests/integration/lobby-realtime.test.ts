import { afterEach, describe, expect, it } from 'vitest'
import type { BoardLobbySnapshot, HostLobbySnapshot, PlayerLobbySnapshot } from '../../shared/lobby/contract'
import type { IntentAck } from '../../shared/realtime/contract'
import { useTempDirs } from '../support/temp-dir'
import {
  FAKE_LAN_IP,
  connectClient,
  connectError,
  createGame,
  joinGame,
  lastSnapshot,
  requestId,
  startLobbyTestServer,
  waitFor,
  type LobbyTestServer
} from '../support/lobby-server'

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(options: Partial<Parameters<typeof startLobbyTestServer>[0]> = {}): Promise<LobbyTestServer> {
  const server = await startLobbyTestServer({ dataDir: temp.create(), ...options })
  servers.push(server)
  return server
}

/** Host + Board + two players, all connected. */
async function lobbyWithTwoPlayers(server: LobbyTestServer) {
  const game = await createGame(server)
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  const p1 = await joinGame(server, game.code, 'Mario')
  const player1 = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
  const p2 = await joinGame(server, game.code, 'Luigi')
  const player2 = await connectClient(server, { auth: { view: 'player' }, cookie: p2.playerCookie })
  await waitFor(() => {
    const snapshot = lastSnapshot<HostLobbySnapshot>(host.snapshots)
    return snapshot.players.length === 2 && snapshot.players.every((player) => player.connected)
  })
  return { game, host, board, player1, player2, p1, p2 }
}

const hostPlayers = (snapshots: Parameters<typeof lastSnapshot>[0]) => lastSnapshot<HostLobbySnapshot>(snapshots).players

async function hostIntent(
  host: Awaited<ReturnType<typeof connectClient>>,
  event: 'player:rename' | 'player:disable' | 'player:reactivate' | 'player:eliminate',
  payload: Record<string, unknown>,
  overrides: { requestId?: string; expectedRevision?: number; gameId?: string } = {}
): Promise<IntentAck> {
  const snapshot = lastSnapshot<HostLobbySnapshot>(host.snapshots)
  const intent = {
    gameId: overrides.gameId ?? snapshot.gameId,
    requestId: overrides.requestId ?? requestId(),
    expectedRevision: overrides.expectedRevision ?? snapshot.revision,
    payload
  }
  const untyped = host.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<IntentAck> } }
  return untyped.timeout(3000).emitWithAck(event, intent)
}

describe('lobby realtime: roles and snapshots', () => {
  it('Host and Board see both players in realtime, with role-filtered snapshots', async () => {
    const server = await start()
    const { game, host, board, player1 } = await lobbyWithTwoPlayers(server)

    const hostSnapshot = lastSnapshot<HostLobbySnapshot>(host.snapshots)
    expect(hostSnapshot).toMatchObject({ view: 'host', code: game.code, status: 'lobby', joinUrlSource: 'lan' })
    expect(hostSnapshot.joinUrl).toBe(`http://${FAKE_LAN_IP}:${server.port}/join?code=${game.code}`)
    expect(hostSnapshot.players.map((player) => [player.username, player.status, player.connected])).toEqual([
      ['Mario', 'active', true],
      ['Luigi', 'active', true]
    ])

    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).players.length === 2)
    const boardSnapshot = lastSnapshot<BoardLobbySnapshot>(board.snapshots)
    expect(Object.keys(boardSnapshot).sort()).toEqual(['code', 'hostConnected', 'joinUrl', 'players', 'revision', 'status', 'view'])
    expect(boardSnapshot.players).toEqual([
      { username: 'Mario', connected: true, disabled: false },
      { username: 'Luigi', connected: true, disabled: false }
    ])
    expect(boardSnapshot.hostConnected).toBe(true)

    const playerSnapshot = lastSnapshot<PlayerLobbySnapshot>(player1.snapshots)
    expect(playerSnapshot.me).toEqual({ username: 'Mario', status: 'active' })
    expect(Object.keys(playerSnapshot).sort()).toEqual(['code', 'gameId', 'me', 'revision', 'roster', 'status', 'view'])
    expect(playerSnapshot.roster.map((entry) => [entry.username, entry.isMe])).toEqual([
      ['Mario', true],
      ['Luigi', false]
    ])

    // No snapshot ever carries ids of other players, tokens or hashes.
    const serialized = JSON.stringify([board.snapshots, player1.snapshots])
    for (const player of hostSnapshot.players) expect(serialized).not.toContain(player.id)
    expect(JSON.stringify([host.snapshots, board.snapshots, player1.snapshots])).not.toMatch(/token|hash|[0-9a-f]{64}/i)
  })

  it('presence follows connect, disconnect and reconnect of the same player', async () => {
    const server = await start()
    const { host, board, player1, p1 } = await lobbyWithTwoPlayers(server)
    const marioId = hostPlayers(host.snapshots).find((player) => player.username === 'Mario')?.id

    player1.socket.disconnect()
    await waitFor(() => hostPlayers(host.snapshots).find((player) => player.id === marioId)?.connected === false)
    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).players[0]?.connected === false)

    const again = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
    expect(lastSnapshot<PlayerLobbySnapshot>(again.snapshots).me.username).toBe('Mario')
    await waitFor(() => hostPlayers(host.snapshots).find((player) => player.id === marioId)?.connected === true)
    expect(hostPlayers(host.snapshots)).toHaveLength(2)
  })

  it('a player stays online while at least one of its sockets is connected', async () => {
    const server = await start()
    const { host, player1, p1 } = await lobbyWithTwoPlayers(server)
    const secondTab = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
    player1.socket.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(hostPlayers(host.snapshots).find((player) => player.username === 'Mario')?.connected).toBe(true)
    secondTab.socket.disconnect()
    await waitFor(() => hostPlayers(host.snapshots).find((player) => player.username === 'Mario')?.connected === false)
  })

  it('Board reports Host presence', async () => {
    const server = await start()
    const game = await createGame(server)
    const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
    expect(lastSnapshot<BoardLobbySnapshot>(board.snapshots).hostConnected).toBe(false)
    const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).hostConnected)
    host.socket.disconnect()
    await waitFor(() => !lastSnapshot<BoardLobbySnapshot>(board.snapshots).hostConnected)
  })
})

describe('lobby realtime: Host intents', () => {
  it('rename, disable, reactivate and eliminate fan out to every role', async () => {
    const server = await start()
    const { host, board, player1, player2 } = await lobbyWithTwoPlayers(server)
    const [mario, luigi] = hostPlayers(host.snapshots)

    await expect(hostIntent(host, 'player:rename', { playerId: mario?.id, username: 'Super Mario' })).resolves.toMatchObject({ ok: true })
    await waitFor(() => lastSnapshot<PlayerLobbySnapshot>(player1.snapshots).me.username === 'Super Mario')
    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).players[0]?.username === 'Super Mario')

    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id })).resolves.toMatchObject({ ok: true })
    await waitFor(() => lastSnapshot<PlayerLobbySnapshot>(player1.snapshots).me.status === 'disabled')
    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).players[0]?.disabled === true)

    await expect(hostIntent(host, 'player:reactivate', { playerId: mario?.id })).resolves.toMatchObject({ ok: true })
    await waitFor(() => lastSnapshot<PlayerLobbySnapshot>(player1.snapshots).me.status === 'active')

    const disconnected = new Promise<string>((resolve) => player2.socket.once('disconnect', resolve))
    await expect(hostIntent(host, 'player:eliminate', { playerId: luigi?.id })).resolves.toMatchObject({ ok: true })
    await waitFor(() => lastSnapshot<PlayerLobbySnapshot>(player2.snapshots).me.status === 'eliminated')
    expect(lastSnapshot<PlayerLobbySnapshot>(player2.snapshots).roster).toEqual([])
    expect(await disconnected).toBe('io server disconnect')
    await waitFor(() => lastSnapshot<BoardLobbySnapshot>(board.snapshots).players.length === 1)
    expect(hostPlayers(host.snapshots).find((player) => player.id === luigi?.id)?.status).toBe('eliminated')
  })

  it('an eliminated player cannot reconnect as an active player', async () => {
    const server = await start()
    const { host, p2 } = await lobbyWithTwoPlayers(server)
    const luigi = hostPlayers(host.snapshots)[1]
    await hostIntent(host, 'player:eliminate', { playerId: luigi?.id })
    await waitFor(() => hostPlayers(host.snapshots)[1]?.status === 'eliminated')
    await expect(connectError(server, { auth: { view: 'player' }, cookie: p2.playerCookie })).resolves.toBe('PLAYER_ELIMINATED')
    // Eliminated actions are rejected too.
    await expect(hostIntent(host, 'player:reactivate', { playerId: luigi?.id })).resolves.toMatchObject({ ok: false, code: 'PLAYER_ELIMINATED' })
  })

  it('stale revision is rejected with the current revision, then succeeds on retry', async () => {
    const server = await start()
    const { host } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    const current = lastSnapshot<HostLobbySnapshot>(host.snapshots).revision
    const stale = await hostIntent(host, 'player:disable', { playerId: mario?.id }, { expectedRevision: current - 1 })
    expect(stale).toEqual({ ok: false, code: 'STALE_REVISION', message: expect.any(String), revision: current })
    const retry = await hostIntent(host, 'player:disable', { playerId: mario?.id }, { expectedRevision: stale.revision })
    expect(retry).toEqual({ ok: true, revision: current + 1 })
  })

  it('a duplicated requestId applies the mutation once and returns the same ack', async () => {
    const server = await start()
    const { host } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    const revision = lastSnapshot<HostLobbySnapshot>(host.snapshots).revision
    const id = requestId()
    const first = await hostIntent(host, 'player:rename', { playerId: mario?.id, username: 'Wario' }, { requestId: id, expectedRevision: revision })
    const duplicate = await hostIntent(host, 'player:rename', { playerId: mario?.id, username: 'Wario' }, { requestId: id, expectedRevision: revision })
    expect(first).toEqual({ ok: true, revision: revision + 1 })
    expect(duplicate).toEqual(first)
    const renames = server.runtime.db.prepare("SELECT COUNT(*) AS n FROM actions WHERE action_type = 'player:rename'").get() as { n: number }
    expect(renames.n).toBe(1)
    expect(server.runtime.lobby.service.loadLobby(lastSnapshot<HostLobbySnapshot>(host.snapshots).gameId).game.revision).toBe(revision + 1)
  })

  it('dedupe is scoped per intent and never replays a failure', async () => {
    const server = await start()
    const { host } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    const revision = lastSnapshot<HostLobbySnapshot>(host.snapshots).revision
    const id = requestId()
    // A failed intent changed nothing: the same requestId is evaluated again.
    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id }, { requestId: id, expectedRevision: revision - 1 })).resolves.toMatchObject({
      ok: false,
      code: 'STALE_REVISION'
    })
    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id }, { requestId: id, expectedRevision: revision })).resolves.toEqual({
      ok: true,
      revision: revision + 1
    })
    // The same requestId on a different intent is a different request.
    await expect(hostIntent(host, 'player:reactivate', { playerId: mario?.id }, { requestId: id, expectedRevision: revision + 1 })).resolves.toEqual({
      ok: true,
      revision: revision + 2
    })
  })

  it('rename enforces the username rules (case-insensitive uniqueness)', async () => {
    const server = await start()
    const { host } = await lobbyWithTwoPlayers(server)
    const luigi = hostPlayers(host.snapshots)[1]
    await expect(hostIntent(host, 'player:rename', { playerId: luigi?.id, username: '  mario ' })).resolves.toMatchObject({ ok: false, code: 'USERNAME_TAKEN' })
    await expect(hostIntent(host, 'player:rename', { playerId: luigi?.id, username: 'x' })).resolves.toMatchObject({ ok: false, code: 'USERNAME_INVALID' })
    await expect(hostIntent(host, 'player:rename', { playerId: luigi?.id, username: 'LUIGI' })).resolves.toMatchObject({ ok: true })
  })

  it('rejects malformed payloads and intents for another game', async () => {
    const server = await start()
    const { host } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id, extra: true })).resolves.toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id }, { gameId: 'another-game' })).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    await expect(hostIntent(host, 'player:disable', { playerId: 'missing-player' })).resolves.toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' })
  })

  it('a Host cannot manage players of another game', async () => {
    const server = await start()
    const first = await lobbyWithTwoPlayers(server)
    const other = await createGame(server)
    const otherHost = await connectClient(server, { auth: { view: 'host' }, cookie: other.hostCookie })
    const mario = hostPlayers(first.host.snapshots)[0]
    await expect(hostIntent(otherHost, 'player:eliminate', { playerId: mario?.id })).resolves.toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' })
    expect(hostPlayers(first.host.snapshots)[0]?.status).toBe('active')
  })
})

describe('lobby realtime: authorization', () => {
  it('a Player cannot run Host intents, nor act on another player', async () => {
    const server = await start()
    const { host, player1 } = await lobbyWithTwoPlayers(server)
    const [, luigi] = hostPlayers(host.snapshots)
    const snapshot = lastSnapshot<PlayerLobbySnapshot>(player1.snapshots)
    const untyped = player1.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<IntentAck> } }
    for (const event of ['player:rename', 'player:disable', 'player:reactivate', 'player:eliminate']) {
      const ack = await untyped.timeout(3000).emitWithAck(event, {
        gameId: snapshot.gameId,
        requestId: requestId(),
        expectedRevision: snapshot.revision,
        payload: { playerId: luigi?.id, username: 'Hacked' }
      })
      expect(ack).toMatchObject({ ok: false, code: 'FORBIDDEN', revision: snapshot.revision })
    }
    expect(hostPlayers(host.snapshots).find((player) => player.id === luigi?.id)).toMatchObject({ username: 'Luigi', status: 'active' })
  })

  it('identity comes from the session cookie only', async () => {
    const server = await start()
    const game = await createGame(server)
    await expect(connectError(server, { auth: { view: 'host' } })).resolves.toBe('UNAUTHORIZED')
    await expect(connectError(server, { auth: { view: 'player' } })).resolves.toBe('UNAUTHORIZED')
    await expect(connectError(server, { auth: { view: 'player' }, cookie: 'sf_player_session=forged-token' })).resolves.toBe('UNAUTHORIZED')
    // A Host cookie does not authenticate a Player and vice versa.
    await expect(connectError(server, { auth: { view: 'player' }, cookie: game.hostCookie.replace('sf_host_session', 'sf_player_session') })).resolves.toBe(
      'UNAUTHORIZED'
    )
    await expect(connectError(server, { auth: { view: 'board', code: 'ABCDE' } })).resolves.toBe('INVALID_CODE')
    await expect(connectError(server, { auth: { view: 'board', code: 'ZZZZZZ' } })).resolves.toBe('GAME_NOT_FOUND')
    await expect(connectError(server, { auth: { view: 'admin' } as never })).resolves.toBe('INVALID_PAYLOAD')
  })

  it('Board connections are read-only', async () => {
    const server = await start()
    const { board, host } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    const untyped = board.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<IntentAck> } }
    const ack = await untyped.timeout(3000).emitWithAck('player:eliminate', {
      gameId: lastSnapshot<HostLobbySnapshot>(host.snapshots).gameId,
      requestId: requestId(),
      expectedRevision: lastSnapshot<HostLobbySnapshot>(host.snapshots).revision,
      payload: { playerId: mario?.id }
    })
    expect(ack).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it.each([['websocket'], ['polling']] as const)('validates the Origin header over %s', async (transport) => {
    const server = await start()
    const game = await createGame(server)
    const auth = { view: 'board' as const, code: game.code }
    await expect(connectError(server, { auth, transport, origin: 'http://evil.example' })).resolves.toBe('FORBIDDEN_ORIGIN')
    // Same port but a rebinding-style hostname is not trusted.
    await expect(connectError(server, { auth, transport, origin: `http://attacker.test:${server.port}` })).resolves.toBe('FORBIDDEN_ORIGIN')
    await expect(connectError(server, { auth, transport, origin: 'null' })).resolves.toBe('FORBIDDEN_ORIGIN')
    // Same-origin loopback (the Host header is 127.0.0.1:<port>) is accepted.
    await expect(connectClient(server, { auth, transport, origin: server.url })).resolves.toMatchObject({ first: { view: 'board' } })
    // Anonymous transport clients are origin-checked too.
    await expect(connectError(server, { transport, origin: 'http://evil.example' })).resolves.toBe('FORBIDDEN_ORIGIN')
  })

  it('accepts the configured public URL origin', async () => {
    const server = await start({ env: { SCATTAFRASE_PUBLIC_URL: 'http://wheel.party:8080' } })
    const game = await createGame(server)
    const board = await connectClient(server, { auth: { view: 'board', code: game.code }, origin: 'http://wheel.party:8080' })
    expect(lastSnapshot<BoardLobbySnapshot>(board.snapshots).joinUrl).toBe(`http://wheel.party:8080/join?code=${game.code}`)
  })

  it('rate limits handshakes and Host intents', async () => {
    const server = await start({
      rateLimits: { 'socket:connect': { capacity: 2, refillPerSecond: 0.001 }, 'socket:host-intent': { capacity: 1, refillPerSecond: 0.001 } }
    })
    const game = await createGame(server)
    const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
    const p1 = await joinGame(server, game.code, 'Mario')
    await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
    await expect(connectError(server, { auth: { view: 'player' }, cookie: p1.playerCookie })).resolves.toBe('RATE_LIMITED')
    await waitFor(() => hostPlayers(host.snapshots).length === 1)
    const mario = hostPlayers(host.snapshots)[0]
    await expect(hostIntent(host, 'player:disable', { playerId: mario?.id })).resolves.toMatchObject({ ok: true })
    await expect(hostIntent(host, 'player:reactivate', { playerId: mario?.id })).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
  })

  it('rate limits event floods per session', async () => {
    const server = await start({ rateLimits: { 'socket:event': { capacity: 3, refillPerSecond: 0.001 } } })
    const game = await createGame(server)
    const p1 = await joinGame(server, game.code, 'Mario')
    const player = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
    const untyped = player.socket as unknown as { timeout(ms: number): { emitWithAck(event: string, ...args: unknown[]): Promise<unknown> } }
    const results = []
    for (let i = 0; i < 5; i++) results.push(await untyped.timeout(3000).emitWithAck('player:disable', {}))
    expect(results.slice(0, 3)).toEqual(Array(3).fill(expect.objectContaining({ code: 'FORBIDDEN' })))
    expect(results.slice(3)).toEqual(Array(2).fill(expect.objectContaining({ code: 'RATE_LIMITED' })))
  })

  it('rate limits event floods of transport-only clients too', async () => {
    const server = await start({ rateLimits: { 'socket:event': { capacity: 2, refillPerSecond: 0.001 } } })
    const socket = (await import('socket.io-client')).io(server.url, { path: '/socket.io/', transports: ['websocket'], reconnection: false })
    try {
      await new Promise((resolve) => socket.once('connect', () => resolve(undefined)))
      const results = []
      for (let i = 0; i < 3; i++) results.push(await socket.timeout(3000).emitWithAck('system:ping'))
      expect(results.slice(0, 2)).toEqual([{ ok: true, protocol: 1 }, { ok: true, protocol: 1 }])
      expect(results[2]).toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    } finally {
      socket.disconnect()
    }
  })

  it('keeps anonymous transport connections without game data', async () => {
    const server = await start()
    const socket = (await import('socket.io-client')).io(server.url, { path: '/socket.io/', transports: ['websocket'], reconnection: false })
    try {
      const hello = await new Promise((resolve) => socket.once('system:hello', resolve))
      expect(hello).toEqual({ protocol: 1 })
      let snapshots = 0
      socket.on('lobby:snapshot', () => snapshots++)
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(snapshots).toBe(0)
    } finally {
      socket.disconnect()
    }
  })
})

describe('lobby realtime: logging', () => {
  it('never writes session tokens or hashes to the logs (debug level)', async () => {
    const server = await start()
    const { host, p1, p2, game } = await lobbyWithTwoPlayers(server)
    const mario = hostPlayers(host.snapshots)[0]
    await hostIntent(host, 'player:eliminate', { playerId: mario?.id })
    await connectError(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
    await connectError(server, { auth: { view: 'host' }, cookie: 'sf_host_session=forged' })
    const tokens = [game.hostCookie, p1.playerCookie, p2.playerCookie].map((cookie) => cookie.split('=')[1] as string)
    const hashes = (server.runtime.db.prepare('SELECT token_hash FROM host_sessions UNION ALL SELECT token_hash FROM player_sessions').all() as Array<{ token_hash: string }>).map(
      (row) => row.token_hash
    )
    expect(server.logs.length).toBeGreaterThan(0)
    const logged = JSON.stringify(server.logs)
    for (const secret of [...tokens, ...hashes]) expect(logged).not.toContain(secret)
  })
})

describe('lobby realtime: restart', () => {
  it('a persisted session reconnects to the same player after a server restart', async () => {
    const dataDir = temp.create()
    const first = await startLobbyTestServer({ dataDir })
    const game = await createGame(first)
    const joined = await joinGame(first, game.code, 'Mario')
    const player = await connectClient(first, { auth: { view: 'player' }, cookie: joined.playerCookie })
    const host = await connectClient(first, { auth: { view: 'host' }, cookie: game.hostCookie })
    const before = hostPlayers(host.snapshots)
    expect(before[0]?.connected).toBe(true)
    expect(player.first.view).toBe('player')
    await first.close()

    const second = await startLobbyTestServer({ dataDir })
    servers.push(second)
    // Presence was reset at startup: nobody is connected until sockets return.
    const restartedState = second.runtime.lobby.service.loadLobby(game.gameId)
    expect(restartedState.players.map((entry) => entry.connected)).toEqual([false])

    const hostAgain = await connectClient(second, { auth: { view: 'host' }, cookie: game.hostCookie })
    const playerAgain = await connectClient(second, { auth: { view: 'player' }, cookie: joined.playerCookie })
    expect(lastSnapshot<PlayerLobbySnapshot>(playerAgain.snapshots).me).toEqual({ username: 'Mario', status: 'active' })
    await waitFor(() => hostPlayers(hostAgain.snapshots)[0]?.connected === true)
    expect(hostPlayers(hostAgain.snapshots).map((entry) => entry.id)).toEqual(before.map((entry) => entry.id))
    const count = second.runtime.db.prepare('SELECT COUNT(*) AS n FROM players').get() as { n: number }
    expect(count.n).toBe(1)
  })
})

describe('live session revocation', () => {
  it('clears every tab before any subsequent private snapshot and refuses queued commands', async () => {
    const server = await start()
    const { host, game, player1, player2 } = await lobbyWithTwoPlayers(server)
    const before = [host.snapshots.length, player1.snapshots.length]
    const tab = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
    // Drain the presence fan-out triggered by opening the second Host tab.
    await waitFor(() => host.snapshots.length > before[0]! && player1.snapshots.length > before[1]!)
    const events: string[] = []
    for (const client of [host, tab, player1]) {
      client.socket.on('session:revoked', () => events.push('revoked'))
      client.socket.on('lobby:snapshot', () => events.push('private'))
    }
    const id = hostPlayers(host.snapshots)[0]!.id
    const db = server.runtime.db
    db.prepare('UPDATE host_sessions SET revoked_at = ? WHERE game_id = ?').run('revoked', game.gameId)
    db.prepare('UPDATE player_sessions SET revoked_at = ? WHERE player_id = ?').run('revoked', id)
    expect(await hostIntent(host, 'player:disable', { playerId: id })).toMatchObject({ code: 'UNAUTHORIZED' })
    server.realtime.broadcast(game.gameId)
    await waitFor(() => [host, tab, player1].every(c => !c.socket.connected))
    expect(events).toEqual(['revoked', 'revoked', 'revoked'])
    expect(player2.socket.connected).toBe(true)
    expect(db.prepare('SELECT active FROM players WHERE id = ?').get(id)).toEqual({ active: 1 })
  })
})
