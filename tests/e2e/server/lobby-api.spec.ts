import { request as httpRequest } from 'node:http'
import { test, expect } from '@playwright/test'
import { io } from 'socket.io-client'

/** Bootstrap and handshake guards on the production Nitro server. */

test('session cookies are HttpOnly, SameSite=Lax and persistent', async ({ request }) => {
  const response = await request.post('/api/games', { data: {} })
  expect(response.status()).toBe(201)
  const cookie = response.headers()['set-cookie'] ?? ''
  expect(cookie).toMatch(/^sf_host_session=[A-Za-z0-9_-]{43};/)
  expect(cookie).toMatch(/; HttpOnly/i)
  expect(cookie).toMatch(/; SameSite=Lax/i)
  expect(cookie).toMatch(/; Path=\//)
  expect(Number(/Max-Age=(\d+)/i.exec(cookie)?.[1])).toBeGreaterThanOrEqual(7 * 24 * 60 * 60)
  expect(cookie).not.toMatch(/; Secure/i) // plain HTTP on the LAN
  const body = await response.json()
  expect(Object.keys(body).sort()).toEqual(['code', 'gameId'])
  expect(JSON.stringify(body)).not.toContain(/^sf_host_session=([^;]+)/.exec(cookie)?.[1] ?? '__none__')
})

test('state-changing calls refuse foreign origins and non-JSON bodies', async ({ request }) => {
  const foreign = await request.post('/api/games', { data: {}, headers: { origin: 'http://evil.example' } })
  expect(foreign.status()).toBe(403)
  expect(await foreign.json()).toEqual({ error: { code: 'FORBIDDEN_ORIGIN', message: expect.any(String) } })
  expect(foreign.headers()['set-cookie']).toBeUndefined()
  const form = await request.post('/api/lobby/join', { form: { code: 'ABCDEF', username: 'Mario' } })
  expect(form.status()).toBe(400)
  expect((await form.json()).error.code).toBe('INVALID_PAYLOAD')
})

test('the join endpoint refuses large bodies without buffering them', async ({ baseURL }) => {
  // Declares 50 MB but sends only a few bytes: a route that reads before
  // checking would wait for the rest; the capped route answers at once.
  const url = new URL('/api/lobby/join', baseURL)
  const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(
      url,
      { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(50 * 1024 * 1024) } },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      }
    )
    req.on('error', reject)
    req.setTimeout(3000, () => req.destroy(new Error('the server waited for the declared body')))
    req.write('{"code":"ABCDEF"')
  })
  expect(result.status).toBe(400)
  expect(JSON.parse(result.body).error.code).toBe('INVALID_PAYLOAD')
})

for (const transport of ['websocket', 'polling'] as const) {
  test(`the Nitro ${transport} handshake rejects foreign origins`, async ({ baseURL }) => {
    const socket = io(baseURL as string, { transports: [transport], reconnection: false, timeout: 5000, extraHeaders: { origin: 'http://evil.example' } })
    try {
      const code = await new Promise<string>((resolve, reject) => {
        socket.once('connect', () => reject(new Error('foreign origin was accepted')))
        socket.once('connect_error', (error) => resolve((error as Error & { data?: { code?: string } }).data?.code ?? error.message))
      })
      expect(code).toBe('FORBIDDEN_ORIGIN')
    } finally {
      socket.disconnect()
    }
  })
}
