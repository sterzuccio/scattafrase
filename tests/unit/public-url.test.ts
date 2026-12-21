import { readInterfaces } from '../../server/lib/lobby/public-url'
import { fileURLToPath } from 'node:url'
import { createManualClock } from '../../shared/clock'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createLobbyRuntime } from '../../server/lib/lobby/runtime'
import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import {
  PublicUrlError,
  boardUrl,
  isLoopbackHostname,
  joinUrl,
  lanIPv4Candidates,
  parseHostHeader,
  parsePublicBaseUrl,
  resolvePublicBaseUrl,
  type NetworkInterfaces
} from '../../server/lib/lobby/public-url'

const iface = (address: string, family: 'IPv4' | 'IPv6' = 'IPv4', internal = false): NetworkInterfaceInfo =>
  ({ address, family, internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` }) as NetworkInterfaceInfo

const LAN: NetworkInterfaces = {
  lo0: [iface('127.0.0.1', 'IPv4', true), iface('::1', 'IPv6', true)],
  utun0: [iface('fe80::1', 'IPv6')],
  bridge: [iface('172.20.0.1')],
  en0: [iface('192.168.1.50'), iface('fe80::abcd', 'IPv6')],
  en1: [iface('10.0.0.7')],
  awdl: [iface('169.254.10.2')]
}

describe('parsePublicBaseUrl (SCATTAFRASE_PUBLIC_URL)', () => {
  it.each([
    ['http://192.168.1.50:3000', 'http://192.168.1.50:3000'],
    ['https://wheel.party/', 'https://wheel.party'],
    ['HTTP://Game.Local:8080', 'http://game.local:8080']
  ])('accepts %j', (raw, origin) => {
    expect(parsePublicBaseUrl(raw)).toBe(origin)
  })

  it.each([
    ['not a url', /absolute/],
    ['ftp://host', /http/],
    ['javascript:alert(1)', /http/],
    ['http://user:pass@host', /credentials/],
    ['http://host/game', /base URL/],
    ['http://host/?code=ABCDEF', /base URL/],
    ['http://host/#x', /base URL/]
  ])('rejects %j', (raw, message) => {
    expect(() => parsePublicBaseUrl(raw)).toThrow(PublicUrlError)
    expect(() => parsePublicBaseUrl(raw)).toThrow(message)
  })
})

describe('LAN discovery', () => {
  it('lists non-internal IPv4 addresses deterministically (192.168, 10, 172.16-31, others)', () => {
    expect(lanIPv4Candidates(LAN)).toEqual(['192.168.1.50', '10.0.0.7', '172.20.0.1'])
    // Input order does not matter.
    const reversed = Object.fromEntries(Object.entries(LAN).reverse())
    expect(lanIPv4Candidates(reversed)).toEqual(['192.168.1.50', '10.0.0.7', '172.20.0.1'])
  })

  it('orders addresses of the same group numerically', () => {
    expect(lanIPv4Candidates({ a: [iface('192.168.1.100')], b: [iface('192.168.1.9')], c: [iface('192.168.10.1')] })).toEqual([
      '192.168.1.9',
      '192.168.1.100',
      '192.168.10.1'
    ])
  })

  it('never offers loopback or link-local addresses', () => {
    expect(lanIPv4Candidates({ lo: [iface('127.0.0.1', 'IPv4', true)], ll: [iface('169.254.1.1')] })).toEqual([])
  })

  it.each([['localhost'], ['LOCALHOST'], ['app.localhost'], ['127.0.0.1'], ['127.8.9.10'], ['::1'], ['[::1]']])('%j is loopback', (host) => {
    expect(isLoopbackHostname(host)).toBe(true)
  })

  it.each([['192.168.1.50'], ['wheel.local'], ['10.0.0.1'], ['127.0.0.1.evil.com']])('%j is not loopback', (host) => {
    expect(isLoopbackHostname(host)).toBe(false)
  })
})

describe('resolvePublicBaseUrl (priority)', () => {
  it('1. uses the configured public URL first', () => {
    expect(resolvePublicBaseUrl({ configured: 'https://wheel.party', requestHost: '192.168.1.50:3000', protocol: 'http', interfaces: LAN })).toEqual({
      baseUrl: 'https://wheel.party',
      source: 'configured'
    })
  })

  it('2. prefers a non-loopback request host', () => {
    expect(resolvePublicBaseUrl({ requestHost: '10.0.0.7:3000', protocol: 'http', interfaces: LAN })).toEqual({
      baseUrl: 'http://10.0.0.7:3000',
      source: 'request'
    })
  })

  it('3. falls back to the preferred LAN IPv4 with the request port', () => {
    expect(resolvePublicBaseUrl({ requestHost: 'localhost:3000', protocol: 'http', interfaces: LAN })).toEqual({
      baseUrl: 'http://192.168.1.50:3000',
      source: 'lan'
    })
    expect(resolvePublicBaseUrl({ requestHost: '127.0.0.1', protocol: 'http', interfaces: LAN })).toEqual({
      baseUrl: 'http://192.168.1.50',
      source: 'lan'
    })
  })

  it('4. reports loopback when no LAN address exists', () => {
    expect(resolvePublicBaseUrl({ requestHost: 'localhost:3000', protocol: 'http', interfaces: {} })).toEqual({
      baseUrl: 'http://localhost:3000',
      source: 'loopback'
    })
  })

  it('ignores malformed Host headers', () => {
    for (const host of ['evil.com/path', 'a b', 'user@host', '', undefined]) {
      expect(resolvePublicBaseUrl({ requestHost: host, protocol: 'http', interfaces: LAN }).source).toBe('lan')
    }
    expect(parseHostHeader('x'.repeat(300), 'http')).toBeNull()
  })

  it('builds join and board URLs with only the public code', () => {
    expect(joinUrl('http://192.168.1.50:3000', 'ABCDEF')).toBe('http://192.168.1.50:3000/join?code=ABCDEF')
    expect(boardUrl('http://192.168.1.50:3000', 'ABCDEF')).toBe('http://192.168.1.50:3000/board?code=ABCDEF')
  })
})

describe('restricted network adapter discovery', () => {
  it('treats a libuv enumeration failure as no known local addresses', () => {
    const blocked = Object.assign(new Error('restricted'), { syscall: 'uv_interface_addresses' })
    expect(readInterfaces(() => { throw blocked })).toEqual({})
    expect(() => readInterfaces(() => { throw new Error('unexpected') })).toThrow('unexpected')
  })
})

describe('loopback bind (D-03)', () => {
  const lanInterfaces = () => ({ en0: [{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.1.50/24' }] }) as NetworkInterfaces
  const build = (bindHost: string | undefined) => {
    const db = openDatabase(':memory:')
    applyMigrations(db, parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url)))))
    const runtime = createLobbyRuntime({ db, clock: createManualClock(0), publicUrl: null, contentRoots: [], interfaces: lanInterfaces, bindHost })
    return { runtime, close: () => closeDatabase(db) }
  }

  it.each(['127.0.0.1', '127.0.1.1', '::1', 'localhost'])('advertises no LAN address when bound to %s', (host) => {
    const { runtime, close } = build(host)
    expect(runtime.resolveBaseUrl('127.0.0.1:3000', 'http')).toEqual({ baseUrl: 'http://127.0.0.1:3000', source: 'loopback' })
    expect(runtime.resolveBaseUrl('localhost:3000', 'http')).toEqual({ baseUrl: 'http://localhost:3000', source: 'loopback' })
    expect(runtime.lanAddresses()).toEqual([])
    close()
  })

  it.each([undefined, '0.0.0.0', '::', '192.168.1.50'])('keeps the LAN behaviour for bind %s', (host) => {
    const { runtime, close } = build(host)
    expect(runtime.resolveBaseUrl('localhost:3000', 'http')).toEqual({ baseUrl: 'http://192.168.1.50:3000', source: 'lan' })
    expect(runtime.lanAddresses()).toEqual(['192.168.1.50'])
    close()
  })
})
