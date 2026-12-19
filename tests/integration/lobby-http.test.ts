import { afterEach, describe, expect, it } from 'vitest'
import { useTempDirs } from '../support/temp-dir'
import { cookiePair, createGame, http, joinGame, startLobbyTestServer, type LobbyTestServer } from '../support/lobby-server'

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

describe('HTTP bootstrap: Host', () => {
  it('creates a game explicitly and sets an HttpOnly Host session cookie', async () => {
    const server = await start()
    expect((await http(server, 'GET', '/api/session/host')).body).toEqual({ game: null })
    expect(server.runtime.db.prepare('SELECT COUNT(*) AS n FROM games').get()).toEqual({ n: 0 })

    const created = await http<{ gameId: string; code: string }>(server, 'POST', '/api/games')
    expect(created.status).toBe(201)
    expect(Object.keys(created.body).sort()).toEqual(['code', 'gameId'])
    expect(created.setCookie).toMatch(/^sf_host_session=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax$/)

    const cookie = cookiePair(created.setCookie)
    const token = cookie.split('=')[1] as string
    const session = await http(server, 'GET', '/api/session/host', { cookie })
    expect(session.body).toEqual({ game: { gameId: created.body.gameId, code: created.body.code } })
    expect(JSON.stringify(session.body)).not.toContain(token)

    // Same Host again: same game, no new cookie.
    const again = await http<{ gameId: string }>(server, 'POST', '/api/games', { cookie })
    expect(again.status).toBe(200)
    expect(again.body.gameId).toBe(created.body.gameId)
    expect(again.setCookie).toBeNull()
  })
})

describe('HTTP bootstrap: Player', () => {
  it('looks up codes without revealing more than the code', async () => {
    const server = await start()
    const game = await createGame(server)
    expect(await http(server, 'GET', `/api/lobby/${game.code.toLowerCase()}`)).toMatchObject({ status: 200, body: { code: game.code } })
    expect(await http(server, 'GET', '/api/lobby/ZZZZZZ')).toMatchObject({ status: 404, body: { error: { code: 'GAME_NOT_FOUND' } } })
    expect(await http(server, 'GET', '/api/lobby/AB1')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_CODE' } } })
  })

  it('joins with a Player cookie; refresh and repeated joins reuse the same player', async () => {
    const server = await start()
    const game = await createGame(server)
    const first = await http<{ gameId: string; rejoined: boolean }>(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'Mario' } })
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ gameId: game.gameId, code: game.code, rejoined: false })
    expect(first.setCookie).toMatch(/^sf_player_session=[A-Za-z0-9_-]{43}; .*HttpOnly; SameSite=Lax$/)
    const cookie = cookiePair(first.setCookie)

    expect((await http(server, 'GET', '/api/session/player', { cookie })).body).toEqual({ session: { gameId: game.gameId, code: game.code, status: 'active' } })
    const again = await http(server, 'POST', '/api/lobby/join', { cookie, body: { code: game.code, username: 'Mario' } })
    expect(again).toMatchObject({ status: 200, body: { rejoined: true }, setCookie: null })
    expect(server.runtime.db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 1 })
  })

  it('maps domain errors to stable codes without internals', async () => {
    const server = await start()
    const game = await createGame(server)
    await joinGame(server, game.code, 'Mario')
    const taken = await http(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'MARIO' } })
    expect(taken).toEqual({ status: 409, body: { error: { code: 'USERNAME_TAKEN', message: 'Questo nome è già usato in questa partita.' } }, setCookie: null })
    const invalid = await http(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: '<x>' } })
    expect(invalid).toMatchObject({ status: 400, body: { error: { code: 'USERNAME_INVALID' } } })
    const extra = await http(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'Luigi', playerId: 'forged' } })
    expect(extra).toMatchObject({ status: 400, body: { error: { code: 'INVALID_PAYLOAD' } } })
    expect(JSON.stringify([taken.body, invalid.body, extra.body])).not.toMatch(/stack|sqlite|at \w+ \(/i)
  })

  it('a forged or foreign cookie never selects a player', async () => {
    const server = await start()
    const game = await createGame(server)
    expect((await http(server, 'GET', '/api/session/player', { cookie: 'sf_player_session=forged' })).body).toEqual({ session: null })
    expect((await http(server, 'GET', '/api/session/player', { cookie: game.hostCookie })).body).toEqual({ session: null })
  })
})

describe('HTTP bootstrap: request guards', () => {
  it('rejects cross-origin state changes and non-JSON bodies', async () => {
    const server = await start()
    expect(await http(server, 'POST', '/api/games', { origin: 'http://evil.example' })).toMatchObject({
      status: 403,
      body: { error: { code: 'FORBIDDEN_ORIGIN' } },
      setCookie: null
    })
    expect(await http(server, 'POST', '/api/games', { contentType: 'application/x-www-form-urlencoded' })).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_PAYLOAD' } }
    })
    expect(await http(server, 'POST', '/api/games', { origin: server.url })).toMatchObject({ status: 201 })
    const game = await createGame(server)
    expect(await http(server, 'POST', '/api/lobby/join', { origin: 'http://evil.example', body: { code: game.code, username: 'Mario' } })).toMatchObject({
      status: 403,
      body: { error: { code: 'FORBIDDEN_ORIGIN' } }
    })
    expect(server.runtime.db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 0 })
  })

  it('rate limits join attempts and game creation per IP', async () => {
    const server = await start({
      rateLimits: { 'http:join': { capacity: 2, refillPerSecond: 0.001 }, 'http:create-game': { capacity: 1, refillPerSecond: 0.001 } }
    })
    const game = await createGame(server)
    expect(await http(server, 'POST', '/api/games')).toMatchObject({ status: 429, body: { error: { code: 'RATE_LIMITED' } } })
    await joinGame(server, game.code, 'Mario')
    await joinGame(server, game.code, 'Luigi')
    expect(await http(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'Peach' } })).toMatchObject({
      status: 429,
      body: { error: { code: 'RATE_LIMITED' } }
    })
  })
})
