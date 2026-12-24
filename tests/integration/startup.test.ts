import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { readMigrationDirectory } from '../../server/lib/db/migrations'
import { buildHealthReport } from '../../server/lib/health'
import type { LogRecord } from '../../server/lib/logger'
import { StartupError, startServerRuntime, type ServerRuntime, type StartupOptions } from '../../server/lib/startup'
import { useTempDirs } from '../support/temp-dir'

const migrations = readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url)))
const secret = 'test-fixture-not-a-real-secret-Q7w2E9r4T1y6'
const LATEST_VERSION = migrations.length

const temp = useTempDirs()
const runtimes: ServerRuntime[] = []

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close()
})

function start(overrides: Partial<StartupOptions> & { env?: Record<string, string | undefined> } = {}) {
  const logs: LogRecord[] = []
  const options: StartupOptions = {
    env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: join(temp.create(), 'data') },
    mode: 'production',
    cwd: temp.create(),
    migrations,
    logSink: (record) => logs.push(record),
    ...overrides
  }
  const runtime = startServerRuntime(options)
  runtimes.push(runtime)
  return { runtime, logs, options }
}

function startupError(run: () => unknown): StartupError {
  try {
    run()
  } catch (error) {
    if (error instanceof StartupError) return error
    throw error
  }
  throw new Error('expected startup to fail')
}

describe('startServerRuntime', () => {
  it('reaches ready: config, data directory, database and migrations', () => {
    const { runtime, logs } = start()
    expect(runtime.schemaVersion).toBe(LATEST_VERSION)
    expect(runtime.db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(logs.map((record) => record.message)).toEqual([...migrations.map(() => 'migration applied'), 'phrase catalog loaded', 'wheel catalog loaded', 'content editor ready', 'installation recorded', 'server ready'])
    expect(JSON.stringify(logs)).not.toContain(secret)
  })

  it('serves a ready health report from the live runtime and an error once closed', () => {
    const { runtime } = start()
    expect(buildHealthReport({ version: '0.0.0', readiness: { status: 'ready' }, db: runtime.db, schemaVersion: runtime.schemaVersion })).toMatchObject({
      statusCode: 200,
      body: { ok: true, status: 'ready', schemaVersion: LATEST_VERSION }
    })
    runtime.close()
    expect(buildHealthReport({ version: '0.0.0', readiness: { status: 'ready' }, db: runtime.db }).statusCode).toBe(503)
  })

  it('restarts on an existing database without re-applying migrations', () => {
    const env = { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: join(temp.create(), 'data') }
    start({ env }).runtime.close()
    const { runtime, logs } = start({ env })
    expect(runtime.schemaVersion).toBe(LATEST_VERSION)
    expect(logs.map((record) => record.message)).toEqual(['phrase catalog loaded', 'wheel catalog loaded', 'content editor ready', 'server ready'])
  })

  it('fails at the config stage without leaking the secret', () => {
    const error = startupError(() => start({ env: { NUXT_SESSION_SECRET: 'change-me-with-a-long-random-value' } }))
    expect(error.stage).toBe('config')
    expect(error.message).toMatch(/NUXT_SESSION_SECRET: is a placeholder/)
    expect(error.message).not.toContain('change-me-with-a-long-random-value')
  })

  it('fails at the data-dir stage when the data directory is a file', () => {
    const file = join(temp.create(), 'not-a-dir')
    writeFileSync(file, '')
    const error = startupError(() => start({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: file } }))
    expect(error.stage).toBe('data-dir')
  })

  it('fails at the database stage when the database path is unusable', () => {
    const error = startupError(() =>
      start({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: temp.create(), SCATTAFRASE_DB: temp.create() } })
    )
    expect(error.stage).toBe('database')
    expect(error.message).toMatch(/Cannot open SQLite database/)
  })

  it('fails at the migrations stage for invalid migration sets', () => {
    const error = startupError(() => start({ migrations: [{ fileName: '0001_bad.sql', sql: 'PRAGMA foreign_keys = OFF;' }] }))
    expect(error.stage).toBe('migrations')
  })

  it('reports a lobby runtime failure at the migrations stage', () => {
    // Only the baseline migration: the lobby statements cannot be prepared.
    const error = startupError(() => start({ migrations: migrations.filter((migration) => migration.fileName.startsWith('0001_')) }))
    expect(error.stage).toBe('migrations')
    expect(error.message).toMatch(/Inizializzazione della lobby non riuscita/)
  })

  it('development mode starts with a placeholder secret and warns', () => {
    const { runtime, logs } = start({ mode: 'development', env: { NUXT_SESSION_SECRET: 'change-me-with-a-long-random-value', SCATTAFRASE_DB: ':memory:' } })
    expect(runtime.config.sessionSecretSource).toBe('ephemeral-development')
    expect(logs[0]).toMatchObject({ level: 'warn', message: expect.stringMatching(/ephemeral development secret/) })
  })
})

describe('QA rate-limit multiplier (2.1-B: packaged installs keep the ordinary limits)', () => {
  it('a development checkout honours SCATTAFRASE_RATE_LIMIT_SCALE and says so', () => {
    const { logs } = start({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: join(temp.create(), 'data'), SCATTAFRASE_RATE_LIMIT_SCALE: '10' } })
    expect(logs.some((record) => record.message.startsWith('rate limits scaled'))).toBe(true)
  })

  it('a packaged install (RELEASE.json) ignores it and warns', () => {
    const cwd = temp.create()
    writeFileSync(join(cwd, 'RELEASE.json'), JSON.stringify({ name: 'scattafrase', version: 'test' }))
    const dataDir = temp.create()
    writeFileSync(join(dataDir, 'config.env'), `NUXT_SESSION_SECRET=${secret}\n`, { mode: 0o600 })
    const { logs } = start({ cwd, env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: dataDir, SCATTAFRASE_RATE_LIMIT_SCALE: '10' } })
    expect(logs.some((record) => record.message.startsWith('rate limits scaled'))).toBe(false)
    expect(logs.some((record) => record.message.includes('SCATTAFRASE_RATE_LIMIT_SCALE ignored'))).toBe(true)
  })
})
