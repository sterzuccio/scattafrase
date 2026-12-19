import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import {
  HOST_SESSION_COOKIE,
  PLAYER_SESSION_COOKIE,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  readCookie,
  sessionCookieOptions
} from '../../server/lib/lobby/cookies'
import { createOriginPolicy } from '../../server/lib/lobby/origin'
import { createSessionToken, hashSessionToken, isWellFormedSessionToken, newId } from '../../server/lib/lobby/tokens'

describe('session tokens', () => {
  it('are 256-bit base64url values, unique and unpredictable', () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => createSessionToken()))
    expect(tokens.size).toBe(1000)
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    }
  })

  it('are stored as SHA-256 hex digests, never as plaintext', () => {
    const token = createSessionToken()
    const hash = hashSessionToken(token)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain(token)
    expect(hashSessionToken(token)).toBe(hash)
    expect(hashSessionToken(createSessionToken())).not.toBe(hash)
  })

  it('rejects malformed tokens before any lookup', () => {
    expect(isWellFormedSessionToken(createSessionToken())).toBe(true)
    for (const value of ['', 'short', 'x'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}/`, 42, null, undefined]) {
      expect(isWellFormedSessionToken(value)).toBe(false)
    }
  })

  it('row ids are random UUIDs', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newId()).not.toBe(newId())
  })
})

describe('session cookies', () => {
  it('use distinct names for Host and Player', () => {
    expect(HOST_SESSION_COOKIE).not.toBe(PLAYER_SESSION_COOKIE)
  })

  it('are HttpOnly, SameSite=Lax, persistent, Secure only over HTTPS', () => {
    expect(sessionCookieOptions('http')).toEqual({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_COOKIE_MAX_AGE_SECONDS, secure: false })
    expect(sessionCookieOptions('https').secure).toBe(true)
    expect(SESSION_COOKIE_MAX_AGE_SECONDS).toBeGreaterThanOrEqual(7 * 24 * 60 * 60)
  })

  it('are read from a raw Cookie header', () => {
    const header = `theme=dark; ${HOST_SESSION_COOKIE}=abc_DEF-123 ;${PLAYER_SESSION_COOKIE}=xyz`
    expect(readCookie(header, HOST_SESSION_COOKIE)).toBe('abc_DEF-123')
    expect(readCookie(header, PLAYER_SESSION_COOKIE)).toBe('xyz')
    expect(readCookie(header, 'missing')).toBeUndefined()
    expect(readCookie(undefined, HOST_SESSION_COOKIE)).toBeUndefined()
    expect(readCookie(`${HOST_SESSION_COOKIE}=%E0%A4%A`, HOST_SESSION_COOKIE)).toBeUndefined()
    expect(readCookie(`x${HOST_SESSION_COOKIE}=nope`, HOST_SESSION_COOKIE)).toBeUndefined()
  })
})

describe('origin policy', () => {
  const lan = { address: '192.168.1.50', family: 'IPv4', internal: false } as NetworkInterfaceInfo
  const policy = createOriginPolicy({
    publicOrigin: 'https://wheel.party',
    interfaces: () => ({ en0: [lan], lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true } as NetworkInterfaceInfo] }),
    hostname: () => 'Game-PC.local'
  })

  it.each([
    ['http://localhost:3000', 'localhost:3000'],
    ['http://127.0.0.1:3000', '127.0.0.1:3000'],
    ['http://[::1]:3000', '[::1]:3000'],
    ['http://192.168.1.50:3000', '192.168.1.50:3000'],
    ['http://game-pc.local:3000', 'game-pc.local:3000'],
    ['http://game-pc:3000', 'game-pc:3000'],
    ['https://wheel.party', '192.168.1.50:3000'],
    ['https://192.168.1.50', '192.168.1.50:443']
  ])('accepts %s (Host %s)', (origin, host) => {
    expect(policy.isAllowed(origin, host)).toBe(true)
  })

  it.each([
    ['http://evil.example', '192.168.1.50:3000'],
    ['http://192.168.1.50:3001', '192.168.1.50:3000'],
    ['http://localhost:8080', 'localhost:3000'],
    ['http://attacker.test:3000', 'attacker.test:3000'],
    ['http://192.168.1.99:3000', '192.168.1.99:3000'],
    ['null', '192.168.1.50:3000'],
    ['file://', 'localhost'],
    ['chrome-extension://abc', 'localhost'],
    ['http://localhost:3000', undefined],
    ['not a url', 'localhost:3000']
  ])('rejects %s (Host %s)', (origin, host) => {
    expect(policy.isAllowed(origin, host)).toBe(false)
  })

  it('accepts requests without Origin only for a trusted Host (blocks rebinding via same-origin GET)', () => {
    expect(policy.isAllowed(undefined, '192.168.1.50:3000')).toBe(true)
    expect(policy.isAllowed('', 'localhost:3000')).toBe(true)
    expect(policy.isAllowed(undefined, 'game-pc.local:3000')).toBe(true)
    expect(policy.isAllowed(undefined, 'wheel.party')).toBe(true)
    expect(policy.isAllowed(undefined, 'attacker.test:3000')).toBe(false)
    expect(policy.isAllowed(undefined, '192.168.1.99:3000')).toBe(false)
    expect(policy.isAllowed(undefined, undefined)).toBe(false)
    expect(policy.isAllowed(undefined, 'bad host/x')).toBe(false)
  })
})
