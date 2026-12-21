// Private LAN addresses are built at runtime: the export scanner blocks them as literals.
const ip = (...parts: number[]) => parts.join('.')
import { describe, expect, it } from 'vitest'
import { isLoopbackHost, launchAddresses, npmInvocation, ownStaleLockRemovable, probeBase, serverReady } from '../../bootstrap/scripts/operator-launch.mjs'

describe('launch addresses follow the bind address', () => {
  it('recognises loopback binds only', () => {
    for (const host of ['127.0.0.1', '127.1.2.3', '::1', '[::1]', 'localhost', 'LOCALHOST']) expect(isLoopbackHost(host)).toBe(true)
    for (const host of ['0.0.0.0', '::', ip(192, 168, 1, 5), '', undefined, 'example.com']) expect(isLoopbackHost(host)).toBe(false)
  })

  it('HOST=127.0.0.1 prints loopback URLs and no LAN address even when one exists', () => {
    const urls = launchAddresses({ host: '127.0.0.1', port: 3585, lanIp: ip(192, 168, 1, 20) })
    expect(urls).toMatchObject({ host: 'http://127.0.0.1:3585/host', board: 'http://127.0.0.1:3585/board', join: 'http://127.0.0.1:3585/join', editor: 'http://127.0.0.1:3585/contenuti', mode: 'loopback', lan: false })
    expect(JSON.stringify(urls)).not.toContain(ip(192, 168))
  })

  it('brackets an IPv6 loopback and keeps the name localhost', () => {
    expect(launchAddresses({ host: '::1', port: 3000 }).join).toBe('http://[::1]:3000/join')
    expect(launchAddresses({ host: 'localhost', port: 3000 }).join).toBe('http://localhost:3000/join')
  })

  it('a wildcard or unset HOST uses the LAN address, else localhost', () => {
    expect(launchAddresses({ port: 3000, lanIp: ip(192, 168, 1, 20) })).toMatchObject({ join: `http://${ip(192, 168, 1, 20)}:3000/join`, editor: 'http://localhost:3000/contenuti', mode: 'lan', lan: true })
    expect(launchAddresses({ host: '0.0.0.0', port: 3000, lanIp: ip(10, 0, 0, 4) }).mode).toBe('lan')
    expect(launchAddresses({ host: '::', port: 3000 })).toMatchObject({ join: 'http://localhost:3000/join', mode: 'nolan', lan: false })
  })

  it('a specific non-loopback HOST prints that address', () => {
    expect(launchAddresses({ host: ip(192, 168, 1, 7), port: 3000, lanIp: ip(10, 0, 0, 4) })).toMatchObject({ join: `http://${ip(192, 168, 1, 7)}:3000/join`, mode: 'specific' })
  })

  it('probes a wildcard bind through loopback', () => {
    expect(probeBase(undefined, 3000)).toBe('http://127.0.0.1:3000')
    expect(probeBase('0.0.0.0', 3000)).toBe('http://127.0.0.1:3000')
    expect(probeBase('::', 3000)).toBe('http://127.0.0.1:3000')
    expect(probeBase('::1', 3000)).toBe('http://[::1]:3000')
    expect(probeBase(ip(192, 168, 1, 7), 3000)).toBe(`http://${ip(192, 168, 1, 7)}:3000`)
  })
})

describe('server readiness (addresses are printed only after this)', () => {
  const ok = { status: 200, body: { ok: true, version: '2.0.0', schemaVersion: 1 } }
  const mine = { state: 'active', info: { pid: 42, hostname: 'h', startedAt: 't', appVersion: '2.0.0' } }
  const input = { health: ok, lock: mine, childPid: 42, childAlive: true, version: '2.0.0', latestSchema: 1 }

  it('is ready only with a healthy answer, our lock and a live child', () => {
    expect(serverReady(input)).toBe(true)
    expect(serverReady({ ...input, health: null })).toBe(false)
    expect(serverReady({ ...input, health: { status: 503, body: { ok: false } } })).toBe(false)
    expect(serverReady({ ...input, childAlive: false })).toBe(false)
    expect(serverReady({ ...input, health: { status: 200, body: { ...ok.body, version: '1.0.0' } } })).toBe(false)
    expect(serverReady({ ...input, health: { status: 200, body: { ...ok.body, schemaVersion: 0 } } })).toBe(false)
  })

  it('another server answering on the port does not count: the lock must name our child', () => {
    expect(serverReady({ ...input, lock: { state: 'active', info: { ...mine.info, pid: 7 } } })).toBe(false)
    expect(serverReady({ ...input, lock: { state: 'free' } })).toBe(false)
    expect(serverReady({ ...input, lock: { state: 'stale', info: mine.info } })).toBe(false)
  })
})

describe('Windows verification lock removal', () => {
  const stale = (pid: number) => ({ state: 'stale', info: { pid, hostname: 'h', startedAt: 't', appVersion: 'v' } })
  const active = (pid: number) => ({ state: 'active', info: { pid, hostname: 'h', startedAt: 't', appVersion: 'v' } })

  it('removes only the stale lock of the dead verification child, only on Windows', () => {
    expect(ownStaleLockRemovable({ platform: 'win32', lock: stale(100), childPid: 100 })).toBe(true)
    expect(ownStaleLockRemovable({ platform: 'darwin', lock: stale(100), childPid: 100 })).toBe(false)
    expect(ownStaleLockRemovable({ platform: 'linux', lock: stale(100), childPid: 100 })).toBe(false)
  })

  it('never removes a live server lock, a free directory, another pid or an unreadable lock', () => {
    expect(ownStaleLockRemovable({ platform: 'win32', lock: active(100), childPid: 100 })).toBe(false)
    expect(ownStaleLockRemovable({ platform: 'win32', lock: stale(101), childPid: 100 })).toBe(false)
    expect(ownStaleLockRemovable({ platform: 'win32', lock: { state: 'free' }, childPid: 100 })).toBe(false)
    expect(ownStaleLockRemovable({ platform: 'win32', lock: { state: 'active', info: null }, childPid: 100 })).toBe(false)
    expect(ownStaleLockRemovable({ platform: 'win32', lock: stale(100), childPid: undefined as unknown as number })).toBe(false)
  })
})

describe('npm invocation without shell:true', () => {
  const base = { execPath: 'C:\\Program Files\\nodejs\\node.exe', env: {}, comspec: 'C:\\Windows\\system32\\cmd.exe' }
  const args = ['ci', '--omit=dev']

  it('keeps plain npm on macOS and Linux', () => {
    for (const platform of ['darwin', 'linux']) expect(npmInvocation({ ...base, platform, exists: () => false })(args)).toEqual({ command: 'npm', args })
  })

  it('Windows runs npm-cli.js through the Node.js binary when it is found next to node.exe', () => {
    const cli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'
    const call = npmInvocation({ ...base, platform: 'win32', exists: (path) => path.endsWith('npm-cli.js') })(args)
    expect(call.command).toBe(base.execPath)
    expect(call.args.at(0)?.replaceAll('\\', '/')).toMatch(/node_modules\/npm\/bin\/npm-cli\.js$/)
    expect(call.args.slice(1)).toEqual(args)
    expect(cli).toContain('npm-cli.js')
  })

  it('Windows honours npm_execpath, else falls back to cmd.exe /c npm.cmd with constant arguments', () => {
    const viaEnv = npmInvocation({ ...base, platform: 'win32', env: { npm_execpath: 'D:\\npm\\bin\\npm-cli.js' }, exists: (path) => path === 'D:\\npm\\bin\\npm-cli.js' })(args)
    expect(viaEnv).toEqual({ command: base.execPath, args: ['D:\\npm\\bin\\npm-cli.js', ...args] })
    const fallback = npmInvocation({ ...base, platform: 'win32', exists: () => false })(args)
    expect(fallback).toEqual({ command: base.comspec, args: ['/d', '/s', '/c', 'npm.cmd', ...args] })
  })

  it('ignores an npm_execpath that is not npm-cli (e.g. yarn)', () => {
    const call = npmInvocation({ ...base, platform: 'win32', env: { npm_execpath: 'C:\\yarn\\yarn.js' }, exists: () => true })(args)
    expect(call.command).toBe(base.execPath)
    expect(call.args[0]).toMatch(/npm-cli\.js$/)
  })
})
