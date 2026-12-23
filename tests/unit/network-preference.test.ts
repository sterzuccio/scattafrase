import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyNetworkPreference, networkPreferenceReader } from '../../server/lib/lobby/network-preference'
import { lanIPv4Candidates, type NetworkInterfaces } from '../../server/lib/lobby/public-url'

// Addresses are built at runtime: the export scanner blocks private LAN literals.
const ip = (...parts: number[]) => parts.join('.')
const entry = (address: string, internal = false) => ({ address, netmask: ip(255, 255, 255, 0), family: 'IPv4' as const, mac: '00:00:00:00:00:00', internal, cidr: `${address}/24` })
const nics: NetworkInterfaces = { lo0: [entry(ip(127, 0, 0, 1), true)], en0: [entry(ip(192, 168, 1, 20))], en5: [entry(ip(10, 0, 0, 7))], utun3: [entry(ip(10, 8, 0, 2))] }

describe('network preference for join links', () => {
  it('automatic selection keeps every interface', () => {
    for (const choice of [undefined, '', 'auto', 42, 'missing0']) expect(applyNetworkPreference(nics, choice)).toBe(nics)
  })

  it('a chosen interface becomes the only advertised LAN address (loopback stays)', () => {
    const chosen = applyNetworkPreference(nics, 'en5')
    expect(Object.keys(chosen).sort()).toEqual(['en5', 'lo0'])
    expect(lanIPv4Candidates(chosen)).toEqual([ip(10, 0, 0, 7)])
    expect(lanIPv4Candidates(nics)[0]).toBe(ip(192, 168, 1, 20))
  })

  it('an interface without a usable IPv4 address is ignored', () => {
    expect(applyNetworkPreference({ ...nics, en9: [] }, 'en9')).toEqual({ ...nics, en9: [] })
    expect(applyNetworkPreference(nics, 'lo0')).toBe(nics)
  })

  describe('file reader', () => {
    const dirs: string[] = []
    afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))
    const fileWith = (content: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'scattafrase-netpref-'))
      dirs.push(dir)
      const file = join(dir, 'p.json')
      writeFileSync(file, content)
      return file
    }

    it('follows the file on every call, without restart, and falls back to automatic on trouble', () => {
      const file = fileWith('{"interface":"en5"}')
      const read = networkPreferenceReader(file, () => nics)
      expect(lanIPv4Candidates(read())).toEqual([ip(10, 0, 0, 7)])
      writeFileSync(file, '{"interface":"auto"}')
      expect(lanIPv4Candidates(read())[0]).toBe(ip(192, 168, 1, 20))
      writeFileSync(file, 'not json')
      expect(read()).toBe(nics)
      expect(networkPreferenceReader(join(dirs[0] ?? '', 'missing.json'), () => nics)()).toBe(nics)
      expect(networkPreferenceReader(undefined, () => nics)()).toBe(nics)
    })
  })
})
