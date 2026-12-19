import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ConfigError, SESSION_SECRET_MIN_LENGTH, loadServerConfig } from '../../server/lib/config'

const cwd = resolve('/srv/scattafrase')
const strongSecret = 'test-fixture-not-a-real-secret-Q7w2E9r4T1y6'

function exampleEnv(): Record<string, string> {
  const content = readFileSync(fileURLToPath(new URL('../../.env.example', import.meta.url)), 'utf8')
  return Object.fromEntries(
    content
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const index = line.indexOf('=')
        return [line.slice(0, index), line.slice(index + 1)]
      })
  )
}

describe('loadServerConfig — production', () => {
  it('accepts a strong secret and applies defaults', () => {
    const { config, warnings } = loadServerConfig({ NUXT_SESSION_SECRET: strongSecret }, { mode: 'production', cwd })
    expect(warnings).toEqual([])
    expect(config).toMatchObject({
      mode: 'production',
      sessionSecretSource: 'env',
      dataDir: join(cwd, 'data'),
      databasePath: join(cwd, 'data', 'scattafrase.sqlite'),
      logLevel: 'info'
    })
  })

  it.each([
    ['missing', {}],
    ['empty', { NUXT_SESSION_SECRET: '   ' }],
    ['too short', { NUXT_SESSION_SECRET: 'x'.repeat(SESSION_SECRET_MIN_LENGTH - 1) }],
    ['placeholder', { NUXT_SESSION_SECRET: 'please-change-me-before-production-123456' }],
    ['an English template', { NUXT_SESSION_SECRET: 'replace-with-a-long-random-value-here' }],
    ['an Italian template', { NUXT_SESSION_SECRET: 'cambiami-con-un-valore-casuale-lungo' }],
    ['a repeated character', { NUXT_SESSION_SECRET: 'a'.repeat(64) }],
    ['a short repeated pattern', { NUXT_SESSION_SECRET: '1234'.repeat(16) }]
  ])('fails closed when the secret is %s', (_label, env) => {
    expect(() => loadServerConfig(env, { mode: 'production', cwd })).toThrow(ConfigError)
  })

  it('rejects the committed .env.example as a production configuration', () => {
    expect(() => loadServerConfig(exampleEnv(), { mode: 'production', cwd })).toThrow(/NUXT_SESSION_SECRET: is a placeholder/)
  })

  it('never echoes the secret value in errors', () => {
    const secret = 'short-secret-value'
    try {
      loadServerConfig({ NUXT_SESSION_SECRET: secret }, { mode: 'production', cwd })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError)
      expect((error as Error).message).not.toContain(secret)
    }
  })

  it('rejects an in-memory database in production', () => {
    expect(() => loadServerConfig({ NUXT_SESSION_SECRET: strongSecret, SCATTAFRASE_DB: ':memory:' }, { mode: 'production', cwd })).toThrow(
      /in-memory database is not allowed/
    )
  })

  it('rejects an unknown log level with a readable issue', () => {
    expect(() => loadServerConfig({ NUXT_SESSION_SECRET: strongSecret, SCATTAFRASE_LOG_LEVEL: 'verbose' }, { mode: 'production', cwd })).toThrow(
      /SCATTAFRASE_LOG_LEVEL: must be one of: debug, info, warn, error/
    )
  })
})

describe('loadServerConfig — development', () => {
  it('replaces a missing or placeholder secret with an ephemeral one and warns', () => {
    const { config, warnings } = loadServerConfig(exampleEnv(), { mode: 'development', cwd })
    expect(config.sessionSecretSource).toBe('ephemeral-development')
    expect(config.sessionSecret.length).toBeGreaterThanOrEqual(SESSION_SECRET_MIN_LENGTH)
    expect(config.sessionSecret).not.toContain('change-me')
    expect(warnings.join('\n')).toMatch(/ephemeral development secret/)
  })

  it('generates a different ephemeral secret per start', () => {
    const a = loadServerConfig({}, { mode: 'development', cwd }).config.sessionSecret
    const b = loadServerConfig({}, { mode: 'development', cwd }).config.sessionSecret
    expect(a).not.toBe(b)
  })

  it('resolves .env.example paths relative to the working directory', () => {
    const { config } = loadServerConfig(exampleEnv(), { mode: 'development', cwd })
    expect(config.dataDir).toBe(join(cwd, 'data'))
    expect(config.databasePath).toBe(join(cwd, 'data', 'scattafrase.sqlite'))
  })

  it('.env.example does not pin the database outside a custom data directory', () => {
    const { config } = loadServerConfig({ ...exampleEnv(), SCATTAFRASE_DATA_DIR: '/mnt/usb/scattafrase' }, { mode: 'development', cwd })
    expect(config.databasePath).toBe(resolve('/mnt/usb/scattafrase', 'scattafrase.sqlite'))
  })

  it('allows an in-memory database outside production', () => {
    expect(loadServerConfig({ SCATTAFRASE_DB: ':memory:' }, { mode: 'development', cwd }).config.databasePath).toBe(':memory:')
  })

  it('places the default database inside a custom data directory', () => {
    const { config } = loadServerConfig({ SCATTAFRASE_DATA_DIR: 'runtime' }, { mode: 'development', cwd })
    expect(config.databasePath).toBe(join(cwd, 'runtime', 'scattafrase.sqlite'))
  })
})

describe('loadServerConfig — generated secrets', () => {
  it('accepts secrets produced like npm run setup does (base64url) and hex secrets', async () => {
    const { randomBytes } = await import('node:crypto')
    for (let i = 0; i < 200; i++) {
      for (const secret of [randomBytes(32).toString('base64url'), randomBytes(32).toString('hex')]) {
        expect(loadServerConfig({ NUXT_SESSION_SECRET: secret }, { mode: 'production', cwd }).config.sessionSecretSource).toBe('env')
      }
    }
  })
})

describe('loadServerConfig — SCATTAFRASE_PUBLIC_URL', () => {
  it('is optional and defaults to LAN autodetection', () => {
    expect(loadServerConfig({ NUXT_SESSION_SECRET: strongSecret }, { mode: 'production', cwd }).config.publicUrl).toBeNull()
    expect(loadServerConfig({ NUXT_SESSION_SECRET: strongSecret, SCATTAFRASE_PUBLIC_URL: '  ' }, { mode: 'production', cwd }).config.publicUrl).toBeNull()
  })

  it('accepts an http(s) base URL and keeps its origin', () => {
    const { config } = loadServerConfig({ NUXT_SESSION_SECRET: strongSecret, SCATTAFRASE_PUBLIC_URL: 'http://192.168.1.50:3000/' }, { mode: 'production', cwd })
    expect(config.publicUrl).toBe('http://192.168.1.50:3000')
  })

  it('fails closed in production and is ignored with a warning in development', () => {
    const env = { NUXT_SESSION_SECRET: strongSecret, SCATTAFRASE_PUBLIC_URL: 'http://user:pw@host' }
    expect(() => loadServerConfig(env, { mode: 'production', cwd })).toThrow(/SCATTAFRASE_PUBLIC_URL: must not contain credentials/)
    const { config, warnings } = loadServerConfig(env, { mode: 'development', cwd })
    expect(config.publicUrl).toBeNull()
    expect(warnings.join('\n')).toMatch(/SCATTAFRASE_PUBLIC_URL must not contain credentials: ignored/)
    expect(warnings.join('\n')).not.toContain('user:pw')
  })
})

