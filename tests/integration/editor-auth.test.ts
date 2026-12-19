import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { useTempDirs } from '../support/temp-dir'
import { cookiePair, createGame, http, joinGame, startLobbyTestServer, type LobbyTestServer } from '../support/lobby-server'
import { runEditorRoute } from '../../server/lib/editor/http'

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
const PASSWORD = 'contenuti-segreti-2026'
const LAN = { 'x-test-remote-address': '192.168.50.30' }
const SERVER_LAN_IP = { 'x-test-remote-address': '192.168.50.20' }
const examples = fileURLToPath(new URL('../fixtures/legacy', import.meta.url))

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(env: Record<string, string> = {}): Promise<LobbyTestServer> {
  const dataDir = temp.create()
  const server = await startLobbyTestServer({ dataDir, env, contentRoots: [{ origin: 'data', dir: dataDir }, { origin: 'examples', dir: examples }] })
  servers.push(server)
  return server
}

describe('editor access without a password', () => {
  it('serves the server machine and refuses every LAN device, whatever game session it holds', async () => {
    const server = await start()
    expect(await http(server, 'GET', '/api/editor/session')).toMatchObject({ status: 200, body: { access: 'open', passwordConfigured: false } })
    expect((await http(server, 'GET', '/api/editor/content')).status).toBe(200)
    expect((await http(server, 'GET', '/api/editor/content', { headers: SERVER_LAN_IP })).status).toBe(200)

    const game = await createGame(server)
    const player = await joinGame(server, game.code, 'Mario')
    for (const cookie of [undefined, game.hostCookie, player.playerCookie]) {
      const options = { headers: LAN, ...(cookie ? { cookie } : {}) }
      expect(await http(server, 'GET', '/api/editor/session', options)).toMatchObject({ status: 200, body: { access: 'local_only' } })
      expect(await http(server, 'GET', '/api/editor/content', options)).toMatchObject({ status: 403, body: { error: { code: 'EDITOR_LOCAL_ONLY' } } })
      expect(await http(server, 'GET', '/api/editor/export', options)).toMatchObject({ status: 403 })
      expect(await http(server, 'POST', '/api/editor/phrases/delete', { ...options, body: { id: 'it-easy-000001', revision: 'x', confirm: true } })).toMatchObject({ status: 403 })
    }
    // No password configured: there is nothing to log in to.
    expect(await http(server, 'POST', '/api/editor/login', { headers: LAN, body: { password: PASSWORD } })).toMatchObject({ status: 403, body: { error: { code: 'EDITOR_LOCAL_ONLY' } } })
  })

  it('refuses foreign origins and unknown operations', async () => {
    const server = await start()
    expect(await http(server, 'GET', '/api/editor/content', { origin: 'http://evil.example' })).toMatchObject({ status: 403, body: { error: { code: 'FORBIDDEN_ORIGIN' } } })
    expect(await http(server, 'POST', '/api/editor/phrases/create', { origin: 'http://evil.example', body: {} })).toMatchObject({ status: 403 })
    expect(await http(server, 'GET', '/api/editor/nothing')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_PAYLOAD' } } })
    expect(await http(server, 'GET', '/api/editor/phrases/create')).toMatchObject({ status: 400 })
    expect(await http(server, 'POST', '/api/editor/phrases/create', { body: {}, contentType: 'text/plain' })).toMatchObject({ status: 400 })
  })
})

describe('editor access with a password', () => {
  it('needs the dedicated editor session for every request, also from the server machine', async () => {
    const server = await start({ SCATTAFRASE_EDITOR_PASSWORD: PASSWORD })
    const game = await createGame(server)
    expect(await http(server, 'GET', '/api/editor/session')).toMatchObject({ status: 200, body: { access: 'locked', passwordConfigured: true } })
    expect(await http(server, 'GET', '/api/editor/content')).toMatchObject({ status: 401, body: { error: { code: 'EDITOR_LOCKED' } } })
    expect(await http(server, 'GET', '/api/editor/content', { cookie: game.hostCookie, headers: LAN })).toMatchObject({ status: 401 })

    const wrong = await http(server, 'POST', '/api/editor/login', { headers: LAN, body: { password: 'not-the-password' } })
    expect(wrong).toMatchObject({ status: 401, body: { error: { code: 'LOGIN_FAILED' } } })
    expect(wrong.setCookie).toBeNull()

    const login = await http(server, 'POST', '/api/editor/login', { headers: LAN, body: { password: PASSWORD } })
    expect(login).toMatchObject({ status: 200, body: { access: 'unlocked', passwordConfigured: true } })
    expect(login.setCookie).toMatch(/^sf_editor_session=[A-Za-z0-9_-]{43}; Max-Age=43200; Path=\/api\/editor; HttpOnly; SameSite=Strict$/)
    const editorCookie = cookiePair(login.setCookie)
    const token = editorCookie.split('=')[1] as string

    const content = await http(server, 'GET', '/api/editor/content', { cookie: editorCookie, headers: LAN })
    expect(content.status).toBe(200)
    // An editor session is not a game session, and a game session is not an editor session.
    expect((await http(server, 'GET', '/api/session/host', { cookie: editorCookie })).body).toEqual({ game: null })
    for (const body of [login.body, content.body]) {
      expect(JSON.stringify(body)).not.toContain(PASSWORD)
      expect(JSON.stringify(body)).not.toContain(token)
    }

    const logout = await http(server, 'POST', '/api/editor/logout', { cookie: editorCookie, headers: LAN, body: {} })
    expect(logout).toMatchObject({ status: 200, body: { access: 'locked' } })
    expect(logout.setCookie).toMatch(/^sf_editor_session=; Max-Age=0;/)
    expect((await http(server, 'GET', '/api/editor/content', { cookie: editorCookie, headers: LAN })).status).toBe(401)

    const logged = JSON.stringify(server.logs)
    expect(logged).not.toContain(PASSWORD)
    expect(logged).not.toContain(token)
  })

  it('re-checks access after the body is read: a session ended meanwhile never writes', async () => {
    const server = await start({ SCATTAFRASE_EDITOR_PASSWORD: PASSWORD })
    const login = await http(server, 'POST', '/api/editor/login', { body: { password: PASSWORD } })
    const token = cookiePair(login.setCookie).split('=')[1] as string
    const request = { method: 'POST', path: 'phrases/create', ip: '192.168.50.30', host: '127.0.0.1', protocol: 'http' as const, contentType: 'application/json', editorToken: token }
    // The precheck passed with this session; it ends while the body is being read.
    server.runtime.editor.auth.logout(token)
    const response = runEditorRoute(server.runtime.editor, request, { language: 'zz', difficulty: 'x', revision: null, phrase: { text: 'Mai', tags: ['a'], hints: [], enabled: true, notes: null } })
    expect(response).toMatchObject({ status: 401, body: { error: { code: 'EDITOR_LOCKED' } } })
    expect(server.runtime.db.prepare('SELECT COUNT(*) AS n FROM content_changes').get()).toEqual({ n: 0 })
  })

  it('limits password attempts per address', async () => {
    const server = await start({ SCATTAFRASE_EDITOR_PASSWORD: PASSWORD })
    const codes: number[] = []
    for (let attempt = 0; attempt < 7; attempt++) codes.push((await http(server, 'POST', '/api/editor/login', { headers: LAN, body: { password: `guess-${attempt}-xxxxxx` } })).status)
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429])
    // Even the right password waits once the bucket is empty.
    expect((await http(server, 'POST', '/api/editor/login', { headers: LAN, body: { password: PASSWORD } })).status).toBe(429)
    // Another address is not affected.
    expect((await http(server, 'POST', '/api/editor/login', { headers: { 'x-test-remote-address': '192.168.50.31' }, body: { password: PASSWORD } })).status).toBe(200)
  })
})
