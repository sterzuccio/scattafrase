import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'

// Latest schema version = number of versioned migrations (contiguous from 0001).
const LATEST_SCHEMA_VERSION = readdirSync(fileURLToPath(new URL('../../../database/migrations', import.meta.url))).filter((file) =>
  file.endsWith('.sql')
).length

test('GET /api/health reports a ready production server', async ({ request }) => {
  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()['content-type']).toMatch(/application\/json/)
  expect(await response.json()).toEqual({
    ok: true,
    service: 'scattafrase',
    version: expect.stringMatching(/^\d+\.\d+\.\d+/),
    status: 'ready',
    checks: { config: 'ok', database: 'ok', migrations: 'ok' },
    schemaVersion: LATEST_SCHEMA_VERSION
  })
})

test('health payload exposes no secrets, paths or stacks', async ({ request }) => {
  const text = await (await request.get('/api/health')).text()
  expect(text).not.toMatch(/secret|sqlite|\/(tmp|var|private|home|Users|srv|opt)\/|[A-Z]:\\|stack/i)
})

test('unknown API routes return a JSON 404 without stack traces', async ({ request }) => {
  const response = await request.get('/api/does-not-exist', { headers: { accept: 'application/json' } })
  expect(response.status()).toBe(404)
  const body = await response.json()
  expect(body).toMatchObject({ statusCode: 404 })
  expect(JSON.stringify(body)).not.toMatch(/"stack"\s*:\s*"[^"]+|node_modules|\.output\//)
})
