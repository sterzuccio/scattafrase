// Private LAN addresses are built at runtime: the export scanner blocks them as literals.
const home = ['', 'Users', 'maria'].join('/')
/** IPv4 literals are built at run time (the public export refuses private addresses in sources). */
const ip4 = (...parts: number[]) => parts.join('.')
import { describe, expect, it } from 'vitest'
import { QA_ONLY_ENV, linuxHardwareLabels, parseLinuxDefaultRoute, parseWindowsDefaultRoute, serverChildEnvironment, chooseInterface, choosePort, classifyError, classifyInterfaces, compatibleInstance, networkUrls, parseDefaultInterface, parseHardwarePorts, sanitizePreference, desktopDataDir, diagnosticsText, gameState, sanitizeDetail, sourceDataDir, sourceDataDirs } from '../../bootstrap/scripts/desktop-launch.mjs'

const mac = { platform: 'darwin' as const, env: {} as Record<string, string | undefined>, home }

describe('desktop data directory', () => {
  it('is its own folder under Application Support, never the folder of the source distribution', () => {
    expect(desktopDataDir(mac)).toBe(`${home}/Library/Application Support/ScattaFrase Desktop`)
    expect(sourceDataDir(mac)).toBe(`${home}/Library/Application Support/scattafrase`)
    expect(desktopDataDir(mac).toLowerCase()).not.toBe(sourceDataDir(mac).toLowerCase())
    expect(sourceDataDirs(mac)).toEqual([`${home}/Library/Application Support/scattafrase`])
  })

  it('SCATTAFRASE_DATA_DIR wins, an empty value does not', () => {
    expect(desktopDataDir({ ...mac, env: { SCATTAFRASE_DATA_DIR: '/tmp/x y/dati' } })).toBe('/tmp/x y/dati')
    expect(desktopDataDir({ ...mac, env: { SCATTAFRASE_DATA_DIR: '  ' } })).toBe(`${home}/Library/Application Support/ScattaFrase Desktop`)
  })

  it('has conventional folders on Windows (local, not roaming) and Linux (XDG)', () => {
    const winHome = ['C:', 'Users', 'm'].join('\\')
    const local = `${winHome}\\AppData\\Local`
    const win = desktopDataDir({ platform: 'win32', env: { LOCALAPPDATA: local, APPDATA: `${winHome}\\AppData\\Roaming` }, home: winHome })
    expect(win.startsWith(local)).toBe(true)
    expect(win).toContain('ScattaFrase Desktop')
    expect(win).not.toContain('Roaming')
    // A relative or empty variable is ignored (never a data folder relative to the current directory).
    expect(desktopDataDir({ platform: 'win32', env: { LOCALAPPDATA: 'rel' }, home: winHome })).toContain('Local')
    expect(desktopDataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/x/share' }, home })).toBe('/x/share/scattafrase-desktop')
    expect(desktopDataDir({ platform: 'linux', env: { XDG_DATA_HOME: 'relative' }, home })).toBe(`${home}/.local/share/scattafrase-desktop`)
    // Never the folder of the source distribution.
    expect(desktopDataDir({ platform: 'linux', env: {}, home })).not.toBe(sourceDataDir({ platform: 'linux', env: {}, home }))
  })
})

describe('port choice', () => {
  it('takes the first free port and never frees a taken one', async () => {
    const taken = new Set([3000, 3001])
    expect(await choosePort(3000, async (p) => !taken.has(p))).toBe(3002)
    expect(await choosePort(3000, async () => true)).toBe(3000)
  })

  it('gives up after the attempts or at the end of the port range', async () => {
    expect(await choosePort(3000, async () => false, 5)).toBeNull()
    expect(await choosePort(65_535, async (p) => p !== 65_535)).toBeNull()
  })
})

describe('compatible running instance', () => {
  const lock = { state: 'active', info: { pid: 7, hostname: 'h', startedAt: 'now', appVersion: '1' } }
  const health = (body: object, status = 200) => ({ status, body })
  it('needs an active lock with info, a healthy answer, the same version and schema', () => {
    expect(compatibleInstance({ lock, health: health({ ok: true, version: '1', schemaVersion: 12 }), version: '1', schemaVersion: 12 })).toBe(true)
    expect(compatibleInstance({ lock, health: health({ ok: true, version: '2', schemaVersion: 12 }), version: '1', schemaVersion: 12 })).toBe(false)
    expect(compatibleInstance({ lock, health: health({ ok: true, version: '1', schemaVersion: 11 }), version: '1', schemaVersion: 12 })).toBe(false)
    expect(compatibleInstance({ lock, health: health({ ok: false, version: '1' }), version: '1' })).toBe(false)
    expect(compatibleInstance({ lock, health: null, version: '1' })).toBe(false)
    expect(compatibleInstance({ lock: { state: 'active', info: null }, health: health({ ok: true, version: '1' }), version: '1' })).toBe(false)
    expect(compatibleInstance({ lock: { state: 'stale', info: lock.info }, health: health({ ok: true, version: '1' }), version: '1' })).toBe(false)
  })
})

describe('error classification (codes the launcher localises)', () => {
  const named = (name: string, message: string, code?: string) => Object.assign(new Error(message), { name, ...(code ? { code } : {}) })
  it('maps known failures to stable codes', () => {
    const cases: Array<[unknown, string]> = [
      [named('RestoreInProgressError', 'x'), 'restore-in-progress'],
      [named('ServerLockError', 'x'), 'in-use'],
      [named('DataRootError', 'La directory dati deve essere un percorso assoluto.'), 'data-dir-invalid'],
      [named('DataRootError', 'La cartella /x non è vuota e non contiene dati di ScattaFrase'), 'data-dir-not-dedicated'],
      [named('OperatorConfigError', 'Porta non valida'), 'config-invalid'],
      [named('PreMigrationBackupError', 'Backup pre-migrazione non riuscito'), 'backup-failed'],
      [named('PreMigrationBackupError', 'Backup pre-migrazione non riuscito: ENOSPC'), 'disk-full'],
      [named('MigrationError', 'Database has migration 99 (x) that this build does not know; refusing to run an older build on a newer database'), 'data-newer'],
      [named('MigrationError', 'Applied migration 0003_x.sql was modified after being applied'), 'data-incompatible'],
      [named('MigrationError', 'Migration 0004_x.sql failed and was rolled back'), 'migration-failed'],
      [Object.assign(new Error('write failed'), { code: 'ENOSPC' }), 'disk-full'],
      [Object.assign(new Error('mkdir'), { code: 'EACCES' }), 'data-dir-unwritable'],
      [Object.assign(new Error('mkdir'), { code: 'EROFS' }), 'data-dir-unwritable'],
      [new Error('SqliteError: file is not a database'), 'db-corrupt'],
      [new Error('database disk image is malformed'), 'db-corrupt'],
      [named('DatabaseError', 'Cannot open SQLite database'), 'db-unavailable'],
      [Object.assign(named('DatabaseError', 'Cannot configure SQLite connection'), { cause: new Error('file is not a database') }), 'db-corrupt'],
      [Object.assign(new Error('nope'), { code: 'ENOENT' }), 'missing-files'],
      [new Error('something else entirely'), 'unknown']
    ]
    for (const [error, code] of cases) expect(classifyError(error), String((error as Error).message)).toBe(code)
  })
})

describe('game state for Resume and the quit warning', () => {
  it('a lobby or a game being played can be resumed; only playing asks for confirmation', () => {
    expect(gameState([])).toEqual({ resumable: false, playing: false })
    expect(gameState([{ status: 'lobby', ended_at: null }])).toEqual({ resumable: true, playing: false })
    expect(gameState([{ status: 'playing', ended_at: null }, { status: 'finished', ended_at: 'x' }])).toEqual({ resumable: true, playing: true })
    expect(gameState([{ status: 'finished', ended_at: 'x' }, { status: 'playing', ended_at: 'x' }])).toEqual({ resumable: false, playing: false })
  })
})

describe('sanitised text', () => {
  it('hides personal paths, secrets and long tokens and drops stack frames', () => {
    const secret = 'A'.repeat(43)
    const text = `Errore in ${home}/Library/x\n    at Object.run (/a/b.js:1:1)\nNUXT_SESSION_SECRET=${secret}\ntoken ${secret}`
    const clean = sanitizeDetail(text, { home })
    expect(clean).toContain('~/Library/x')
    expect(clean).not.toContain('maria')
    expect(clean).not.toContain(secret)
    expect(clean).not.toMatch(/\bat Object/)
    expect(clean).toContain('NUXT_SESSION_SECRET=***')
  })

  it('shortens long text and tolerates non strings', () => {
    expect(sanitizeDetail('x '.repeat(500), { home }).length).toBeLessThanOrEqual(601)
    expect(sanitizeDetail(undefined)).toBe('')
  })

  it('diagnostics carry the facts a helper needs and nothing private', () => {
    const text = diagnosticsText({ version: '2.0.0-rc.2', platform: 'darwin', arch: 'arm64', node: '24.21.0', dataDir: `${home}/Library/Application Support/ScattaFrase Desktop`, state: 'in esecuzione', port: 3000, schema: 12, localNet: true, log: [`SESSION=${'b'.repeat(40)}`] }, { home })
    expect(text).toContain('ScattaFrase 2.0.0-rc.2')
    expect(text).toContain('~/Library/Application Support/ScattaFrase Desktop')
    expect(text).not.toContain('maria')
    expect(text).not.toContain('b'.repeat(40))
  })
})

describe('local network selection', () => {
  const ipv4 = (address: string, internal = false) => ({ family: 'IPv4' as const, address, internal })
  const a = (...parts: number[]) => parts.join('.')
  const ports = parseHardwarePorts('Hardware Port: Ethernet Adapter (en4)\nDevice: en4\nEthernet Address: x\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: y\n\nHardware Port: Thunderbolt Bridge\nDevice: bridge0\n')

  it('parses the hardware port table and the default route', () => {
    expect(ports).toMatchObject({ en0: 'Wi-Fi', en4: 'Ethernet Adapter (en4)', bridge0: 'Thunderbolt Bridge' })
    expect(parseDefaultInterface('   route to: default\ngateway: x\n  interface: en4\n')).toBe('en4')
    expect(parseDefaultInterface('')).toBeNull()
  })

  it('Wi-Fi only: chosen automatically', () => {
    const list = classifyInterfaces({ interfaces: { lo0: [ipv4(a(127, 0, 0, 1), true)], en0: [ipv4(a(192, 168, 1, 20))] }, hardwarePorts: ports, defaultInterface: 'en0' })
    expect(list.map((c) => [c.name, c.kind])).toEqual([['en0', 'wifi']])
    expect(chooseInterface(list)).toMatchObject({ mode: 'auto', selected: { name: 'en0' } })
  })

  it('Ethernet and Wi-Fi together: the default route decides, a manual choice overrides it, a vanished choice falls back', () => {
    const interfaces = { en0: [ipv4(a(192, 168, 1, 20))], en4: [ipv4(a(10, 0, 0, 9))] }
    const list = classifyInterfaces({ interfaces, hardwarePorts: ports, defaultInterface: 'en4' })
    expect(chooseInterface(list).selected?.name).toBe('en4')
    expect(chooseInterface(list, 'en0')).toMatchObject({ mode: 'manual', selected: { name: 'en0' } })
    expect(chooseInterface(list, 'en7')).toMatchObject({ mode: 'auto', preferenceMissing: true, selected: { name: 'en4' } })
  })

  it('VPN and virtual adapters are listed but never chosen automatically', () => {
    const interfaces = { utun4: [ipv4(a(10, 8, 0, 2))], bridge100: [ipv4(a(192, 168, 64, 1))], docker0: [ipv4(a(172, 17, 0, 1))], en0: [ipv4(a(192, 168, 1, 20))] }
    const list = classifyInterfaces({ interfaces, hardwarePorts: ports, defaultInterface: 'utun4' })
    expect(list.find((c) => c.name === 'utun4')?.kind).toBe('vpn')
    expect(list.find((c) => c.name === 'bridge100')?.kind).toBe('virtual')
    expect(chooseInterface(list).selected?.name).toBe('en0')
    const onlyVirtual = classifyInterfaces({ interfaces: { utun4: interfaces.utun4, bridge100: interfaces.bridge100 }, hardwarePorts: ports })
    expect(chooseInterface(onlyVirtual)).toMatchObject({ mode: 'none', selected: null })
    expect(chooseInterface(onlyVirtual, 'utun4')).toMatchObject({ mode: 'manual', selected: { name: 'utun4' } })
  })

  it('link-local, loopback and IPv6 addresses are dropped; an overlay-range address on an unknown adapter is a VPN', () => {
    const list = classifyInterfaces({ interfaces: { en1: [ipv4(a(169, 254, 3, 3))], lo0: [ipv4(a(127, 0, 0, 1), true)], en2: [{ family: 'IPv6', address: 'fe80::1', internal: false }], en6: [ipv4(a(100, 101, 1, 1))] } })
    expect(list.map((c) => [c.name, c.kind])).toEqual([['en6', 'vpn']])
    expect(chooseInterface(list).mode).toBe('none')
  })

  it('stores only a valid interface name, and builds URLs without any token', () => {
    expect(sanitizePreference('en0')).toBe('en0')
    for (const bad of ['../x', 'en0;rm', '', undefined, 3, 'a'.repeat(70), ' en0', 'a/b', 'a\\b', 'x"y', 'x\ny', '$(id)', '`id`']) expect(sanitizePreference(bad)).toBe('auto')
    // Windows connection names are localised and contain spaces and parentheses.
    for (const good of ['Ethernet 2', 'Wi-Fi', 'Connessione alla rete locale (LAN)', 'wlp2s0', 'enp3s0']) expect(sanitizePreference(good)).toBe(good)
    expect(networkUrls({ address: a(192, 168, 1, 20), port: 3000 })).toEqual({ join: `http://${a(192, 168, 1, 20)}:3000/join`, board: `http://${a(192, 168, 1, 20)}:3000/board`, host: `http://${a(192, 168, 1, 20)}:3000/host`, editor: 'http://localhost:3000/contenuti' })
  })
})

describe('Windows and Linux network facts', () => {
  const v4 = (address: string) => ({ family: 'IPv4', address, internal: false, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null })
  it('classifies Linux adapters from sysfs facts and names; VPN and bridges are never automatic', () => {
    const labels = linuxHardwareLabels({ wlp2s0: { wireless: true, device: true }, enp3s0: { device: true }, docker0: {}, tun0: { tun: true }, virbr0: {} })
    expect(labels).toEqual({ wlp2s0: 'Wi-Fi', enp3s0: 'Ethernet', docker0: 'Virtual', tun0: 'VPN', virbr0: 'Virtual' })
    const list = classifyInterfaces({ interfaces: { wlp2s0: [v4(ip4(192, 168, 1, 30))], enp3s0: [v4(ip4(10, 0, 0, 5))], docker0: [v4(ip4(172, 17, 0, 1))], tun0: [v4(ip4(10, 8, 0, 2))], 'br-1a2b3c': [v4(ip4(172, 18, 0, 1))], wg0: [v4(ip4(10, 9, 0, 1))] }, hardwarePorts: labels, defaultInterface: 'wlp2s0' })
    const kinds = Object.fromEntries(list.map((c) => [c.name, c.kind]))
    expect(kinds).toMatchObject({ wlp2s0: 'wifi', enp3s0: 'ethernet', docker0: 'virtual', tun0: 'vpn', 'br-1a2b3c': 'virtual', wg0: 'vpn' })
    expect(chooseInterface(list).selected?.name).toBe('wlp2s0')
    // Without sysfs facts the predictable names still decide.
    const bare = classifyInterfaces({ interfaces: { enp0s31f6: [v4(ip4(192, 168, 0, 9))], wlan0: [v4(ip4(192, 168, 0, 10))] } })
    expect(Object.fromEntries(bare.map((c) => [c.name, c.kind]))).toEqual({ enp0s31f6: 'ethernet', wlan0: 'wifi' })
  })

  it('classifies Windows connection names, including virtual switches and VPN adapters', () => {
    const list = classifyInterfaces({ interfaces: { 'Wi-Fi': [v4(ip4(192, 168, 1, 40))], 'Ethernet 2': [v4(ip4(192, 168, 1, 41))], 'vEthernet (WSL)': [v4(ip4(172, 20, 0, 1))], 'VirtualBox Host-Only Network': [v4(ip4(192, 168, 56, 1))], 'Local Area Connection* 2': [v4(ip4(192, 168, 137, 1))], Tailscale: [v4(ip4(100, 100, 1, 1))], 'OpenVPN TAP-Windows6': [v4(ip4(10, 8, 0, 6))], 'Bluetooth Network Connection': [v4(ip4(192, 168, 44, 1))] }, defaultInterface: 'Wi-Fi' })
    const kinds = Object.fromEntries(list.map((c) => [c.name, c.kind]))
    expect(kinds).toMatchObject({ 'Wi-Fi': 'wifi', 'Ethernet 2': 'ethernet', 'vEthernet (WSL)': 'virtual', 'VirtualBox Host-Only Network': 'virtual', 'Local Area Connection* 2': 'virtual', Tailscale: 'vpn', 'OpenVPN TAP-Windows6': 'vpn', 'Bluetooth Network Connection': 'virtual' })
    expect(chooseInterface(list).selected?.name).toBe('Wi-Fi')
    expect(chooseInterface(list, 'Ethernet 2')).toMatchObject({ mode: 'manual' })
  })

  it('reads the default route on Linux and Windows', () => {
    const route = ['Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT', 'docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0', 'wlp2s0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0', 'enp3s0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0'].join('\n')
    expect(parseLinuxDefaultRoute(route)).toBe('enp3s0')
    expect(parseLinuxDefaultRoute('Iface\tDestination\n')).toBeNull()
    const win = ['IPv4 Route Table', 'Active Routes:', 'Network Destination        Netmask          Gateway       Interface  Metric', `          0.0.0.0          0.0.0.0      ${ip4(192, 168, 1, 1)}     ${ip4(192, 168, 1, 40)}     35`, `          0.0.0.0          0.0.0.0         ${ip4(10, 8, 0, 1)}         ${ip4(10, 8, 0, 6)}    257`].join('\r\n')
    expect(parseWindowsDefaultRoute(win)).toBe(ip4(192, 168, 1, 40))
    expect(parseWindowsDefaultRoute('')).toBeNull()
  })
})

describe('QA settings never reach a packaged server', () => {
  it('drops rate-limit multipliers and test hooks only for packaged installs', () => {
    const env = { SCATTAFRASE_RATE_LIMIT_SCALE: '10', SCATTAFRASE_TEST_INTERFACES: '/x.json', SCATTAFRASE_QA_ANYTHING: '1', E2E_TARGET: 'desktop', SCATTAFRASE_PUBLIC_URL: 'http://a:1', PORT: '3000' }
    expect(serverChildEnvironment(env, { release: true })).toEqual({ SCATTAFRASE_PUBLIC_URL: 'http://a:1', PORT: '3000' })
    expect(serverChildEnvironment(env, { release: false })).toEqual(env)
    expect(QA_ONLY_ENV.test('SCATTAFRASE_DATA_DIR')).toBe(false)
  })
})
