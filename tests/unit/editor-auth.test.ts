import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { EDITOR_SESSION_IDLE_MS, EDITOR_SESSION_MAX_MS, MAX_EDITOR_SESSIONS, createEditorAuth, isServerMachineAddress } from '../../server/lib/editor/auth'
import { ConfigError, loadServerConfig } from '../../server/lib/config'
import type { NetworkInterfaces } from '../../server/lib/lobby/public-url'

const PASSWORD = 'apri-i-contenuti-42'
const digest = createHash('sha256').update(PASSWORD).digest('hex')
const interfaces: NetworkInterfaces = {
  lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '255.0.0.0', mac: '00:00:00:00:00:00', cidr: '127.0.0.1/8' }],
  en0: [{ address: '192.168.50.20', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: 'aa:bb:cc:dd:ee:ff', cidr: '192.168.50.20/24' }]
}

function clock(start = 1_000_000) {
  let now = start
  return { now: () => now, advance: (ms: number) => (now += ms) }
}

describe('server machine detection', () => {
  it('accepts loopback and the machine own addresses only', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '192.168.50.20', '::ffff:192.168.50.20']) expect(isServerMachineAddress(ip, interfaces)).toBe(true)
    for (const ip of ['192.168.50.30', '10.0.0.1', '', 'unknown', '::ffff:192.168.50.31']) expect(isServerMachineAddress(ip, interfaces)).toBe(false)
  })
})

describe('editor access without a password', () => {
  it('opens only for the server machine and has no login', () => {
    const auth = createEditorAuth({ passwordDigest: null, clock: clock(), interfaces: () => interfaces })
    expect(auth.passwordConfigured).toBe(false)
    expect(auth.access('127.0.0.1', undefined)).toBe('open')
    expect(auth.access('192.168.50.30', undefined)).toBe('local_only')
    expect(auth.login(PASSWORD)).toBeNull()
  })

  it('fails closed when the interfaces cannot be read', () => {
    const auth = createEditorAuth({
      passwordDigest: null,
      clock: clock(),
      interfaces: () => {
        throw new Error('no interfaces')
      }
    })
    expect(auth.access('192.168.50.20', undefined)).toBe('local_only')
  })
})

describe('editor access with a password', () => {
  it('needs a dedicated session for every request, local ones included', () => {
    const auth = createEditorAuth({ passwordDigest: digest, clock: clock(), interfaces: () => interfaces })
    expect(auth.access('127.0.0.1', undefined)).toBe('locked')
    expect(auth.access('192.168.50.30', undefined)).toBe('locked')
    expect(auth.login('wrong-password')).toBeNull()
    expect(auth.login(`${PASSWORD} `)).toBeNull()
    const token = auth.login(PASSWORD)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(auth.access('192.168.50.30', token ?? undefined)).toBe('unlocked')
    expect(auth.access('192.168.50.30', 'x'.repeat(43))).toBe('locked')
    auth.logout(token ?? undefined)
    expect(auth.access('192.168.50.30', token ?? undefined)).toBe('locked')
  })

  it('expires sessions after 2 hours idle or 12 hours in all, and bounds their number', () => {
    const time = clock()
    const auth = createEditorAuth({ passwordDigest: digest, clock: time, interfaces: () => interfaces })
    const idle = auth.login(PASSWORD) ?? undefined
    time.advance(EDITOR_SESSION_IDLE_MS + 1)
    expect(auth.access('127.0.0.1', idle)).toBe('locked')

    const busy = auth.login(PASSWORD) ?? undefined
    for (let elapsed = 0; elapsed < EDITOR_SESSION_MAX_MS; elapsed += EDITOR_SESSION_IDLE_MS / 2) {
      expect(auth.access('127.0.0.1', busy)).toBe('unlocked')
      time.advance(EDITOR_SESSION_IDLE_MS / 2)
    }
    time.advance(1)
    expect(auth.access('127.0.0.1', busy)).toBe('locked')

    const tokens = Array.from({ length: MAX_EDITOR_SESSIONS + 5 }, () => auth.login(PASSWORD))
    expect(auth.sessionCount()).toBe(MAX_EDITOR_SESSIONS)
    expect(auth.access('127.0.0.1', tokens.at(-1) ?? undefined)).toBe('unlocked')
  })
})

describe('editor password configuration', () => {
  const secret = 'test-fixture-not-a-real-secret-Q7w2E9r4T1y6'
  it('keeps only a digest and never echoes the value', () => {
    const { config } = loadServerConfig({ NUXT_SESSION_SECRET: secret, SCATTAFRASE_EDITOR_PASSWORD: PASSWORD }, { mode: 'production', cwd: '/srv' })
    expect(config.editorPasswordDigest).toBe(digest)
    expect(JSON.stringify(config)).not.toContain(PASSWORD)
    expect(loadServerConfig({ NUXT_SESSION_SECRET: secret }, { mode: 'production', cwd: '/srv' }).config.editorPasswordDigest).toBeNull()
    expect(loadServerConfig({ NUXT_SESSION_SECRET: secret, SCATTAFRASE_EDITOR_PASSWORD: '' }, { mode: 'production', cwd: '/srv' }).config.editorPasswordDigest).toBeNull()
  })

  it('refuses a weak password in production and ignores it in development', () => {
    for (const weak of ['k9x', 'change-me-please', ' padded-password-x ']) {
      let error: unknown
      try {
        loadServerConfig({ NUXT_SESSION_SECRET: secret, SCATTAFRASE_EDITOR_PASSWORD: weak }, { mode: 'production', cwd: '/srv' })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(ConfigError)
      expect((error as Error).message).toContain('SCATTAFRASE_EDITOR_PASSWORD')
      expect((error as Error).message).not.toContain(weak.trim())
      const dev = loadServerConfig({ NUXT_SESSION_SECRET: secret, SCATTAFRASE_EDITOR_PASSWORD: weak }, { mode: 'development', cwd: '/srv' })
      expect(dev.config.editorPasswordDigest).toBeNull()
      expect(dev.warnings.join(' ')).not.toContain(weak.trim())
    }
  })
})
