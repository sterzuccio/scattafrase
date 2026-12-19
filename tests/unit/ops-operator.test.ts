import { chmodSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DataRootError } from '../../server/lib/ops/data-root'
import {
  buildState,
  ensureConfigFile,
  lanAddresses,
  OperatorConfigError,
  parseConfigText,
  permissionWarnings,
  readConfigFile,
  writeBuildStamp,
  RELEASE_FILE,
  renderSystemdUnit,
  resolveDataDir,
  serverEnvironment,
  serverPort
} from '../../server/lib/ops/operator'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()

function releaseApp(): string {
  const app = temp.create()
  writeFileSync(join(app, RELEASE_FILE), '{}')
  return app
}

const host = (env: Record<string, string | undefined> = {}, cwd = '/') => ({ platform: 'linux' as const, env, home: '/home/pi', cwd })

describe('operator data directory', () => {
  it('a release installation defaults to the per-OS root; a development checkout keeps ./data', () => {
    const release = releaseApp()
    expect(resolveDataDir(release, undefined, host())).toEqual({ dataDir: '/home/pi/.local/share/scattafrase', release: true, source: 'default' })
    const dev = temp.create()
    expect(resolveDataDir(dev, undefined, host())).toEqual({ dataDir: join(dev, 'data'), release: false, source: 'default' })
  })

  it('--data-dir wins over SCATTAFRASE_DATA_DIR, relative to the current directory', () => {
    const release = releaseApp()
    const outside = temp.create()
    expect(resolveDataDir(release, 'wg', host({ SCATTAFRASE_DATA_DIR: '/srv/other' }, outside))).toMatchObject({ dataDir: join(outside, 'wg'), source: 'argument' })
    expect(resolveDataDir(release, undefined, host({ SCATTAFRASE_DATA_DIR: outside }))).toMatchObject({ dataDir: outside, source: 'environment' })
  })

  it('a release refuses a data directory inside the application or a relative environment value', () => {
    const release = releaseApp()
    expect(() => resolveDataDir(release, join(release, 'data'), host())).toThrow(DataRootError)
    expect(() => resolveDataDir(release, undefined, host({ SCATTAFRASE_DATA_DIR: './data' }))).toThrow(/assoluto/)
    expect(() => resolveDataDir(release, undefined, host({ SCATTAFRASE_DATA_DIR: release }))).toThrow(DataRootError)
  })
})

describe('installation configuration (config.env)', () => {
  it('is created once with a generated secret and owner-only permissions, never overwritten', () => {
    const dataDir = temp.create()
    const first = ensureConfigFile(dataDir, () => 'generated-secret-generated-secret-0123')
    expect(first.created).toBe(true)
    expect(readConfigFile(dataDir)).toEqual({ NUXT_SESSION_SECRET: 'generated-secret-generated-secret-0123' })
    if (process.platform !== 'win32') expect(statSync(first.path).mode & 0o777).toBe(0o600)
    writeFileSync(first.path, 'NUXT_SESSION_SECRET=operator-edited-value-operator-edited\nSCATTAFRASE_EDITOR_PASSWORD=una-password-lunga\n')
    expect(ensureConfigFile(dataDir, () => 'other').created).toBe(false)
    expect(readFileSync(first.path, 'utf8')).toContain('operator-edited-value')
  })

  it('refuses keys that would move the data elsewhere', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, 'config.env'), 'SCATTAFRASE_DB=/tmp/elsewhere.sqlite\n')
    expect(() => readConfigFile(dataDir)).toThrow(OperatorConfigError)
    writeFileSync(join(dataDir, 'config.env'), 'SCATTAFRASE_DATA_DIR=/tmp\n')
    expect(() => readConfigFile(dataDir)).toThrow(OperatorConfigError)
  })

  it('builds the server environment: file, then explicit variables, then the data directory', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, 'config.env'), 'NUXT_SESSION_SECRET=from-file-from-file-from-file-0123\nPORT=4000\n')
    const env = serverEnvironment({ PORT: '5000', SCATTAFRASE_DATA_DIR: '/ignored' }, dataDir, true)
    expect(env).toMatchObject({ NUXT_SESSION_SECRET: 'from-file-from-file-from-file-0123', PORT: '5000', SCATTAFRASE_DATA_DIR: dataDir, NODE_ENV: 'production' })
    expect(serverPort(env)).toBe(5000)
    expect(serverPort({})).toBe(3000)
    expect(() => serverPort({ PORT: 'abc' })).toThrow(OperatorConfigError)
    expect(() => serverEnvironment({ SCATTAFRASE_DB: '/x.sqlite' }, dataDir, true)).toThrow(OperatorConfigError)
  })
})

describe('LAN addresses and build freshness', () => {
  it('prints Host, Board and Join on the first LAN IPv4, the editor on this machine', () => {
    const interfaces = { en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null }] } as never
    expect(lanAddresses(interfaces, 3000)).toEqual({
      host: 'http://192.168.1.20:3000/host',
      board: 'http://192.168.1.20:3000/board',
      join: 'http://192.168.1.20:3000/join',
      editor: 'http://localhost:3000/contenuti',
      lan: true
    })
    expect(lanAddresses({}, 3000).lan).toBe(false)
  })

  it('rebuilds when the build is missing or older than the sources', () => {
    const app = temp.create()
    expect(buildState(app)).toBe('missing')
    mkdirSync(join(app, 'server'), { recursive: true })
    writeFileSync(join(app, 'server', 'a.ts'), 'x')
    mkdirSync(join(app, '.output', 'server'), { recursive: true })
    writeFileSync(join(app, '.output', 'server', 'index.mjs'), '')
    writeFileSync(join(app, '.output', 'nitro.json'), '{}')
    const old = new Date(Date.now() - 60_000)
    utimesSync(join(app, 'server', 'a.ts'), old, old)
    utimesSync(join(app, 'server'), old, old)
    expect(buildState(app)).toBe('current')
    writeFileSync(join(app, 'server', 'b.ts'), 'y')
    expect(buildState(app)).toBe('stale')
  })
})

describe('optional systemd unit', () => {
  const input = { user: 'pi', appDir: '/home/pi/scattafrase/app', dataDir: '/home/pi/.local/share/scattafrase', nodePath: '/usr/bin/node', version: '1.0.0-rc.1' }

  it('runs the built server as an unprivileged user with the explicit data directory and no secrets', () => {
    const unit = renderSystemdUnit(input)
    expect(unit).toContain('User=pi')
    expect(unit).toContain('WorkingDirectory=/home/pi/scattafrase/app')
    expect(unit).toContain('EnvironmentFile=/home/pi/.local/share/scattafrase/config.env')
    expect(unit).toContain('Environment=SCATTAFRASE_DATA_DIR=/home/pi/.local/share/scattafrase')
    expect(unit).toContain('ExecStart=/usr/bin/node /home/pi/scattafrase/app/.output/server/index.mjs')
    expect(unit).toContain('KillSignal=SIGTERM')
    expect(unit).toContain('StartLimitBurst=5')
    expect(unit).toContain('NoNewPrivileges=yes')
    expect(unit).toContain('ReadWritePaths=/home/pi/.local/share/scattafrase')
    expect(unit).not.toMatch(/SECRET|PASSWORD/)
  })

  it('refuses root and paths that need quoting', () => {
    expect(() => renderSystemdUnit({ ...input, user: 'root' })).toThrow(OperatorConfigError)
    expect(() => renderSystemdUnit({ ...input, user: 'Pi User' })).toThrow(OperatorConfigError)
    for (const path of ['/home/pi/my app', '/home/pi/a;b', 'relative/path', '/home/pi/../etc', '/home/pi/$HOME', '/home/pi/a\nb']) {
      expect(() => renderSystemdUnit({ ...input, appDir: path }), path).toThrow(OperatorConfigError)
    }
  })
})

describe('review round 1 regressions', () => {
  it('config.env accepts only values that Node.js and systemd read the same way', () => {
    expect(parseConfigText('# commento\n\nNUXT_SESSION_SECRET=AbC-12_xyz\r\nPORT=3000\n')).toEqual({ NUXT_SESSION_SECRET: 'AbC-12_xyz', PORT: '3000' })
    for (const line of ['SCATTAFRASE_EDITOR_PASSWORD=Pass#2026word', 'X="quoted"', "X='q'", 'X=a b', 'X=back\\slash', 'not a line', ' X=leading', 'X=trailing ']) {
      expect(() => parseConfigText(line), line).toThrow(OperatorConfigError)
    }
    try {
      parseConfigText('SCATTAFRASE_EDITOR_PASSWORD=Secret#Value')
    } catch (error) {
      expect((error as Error).message).toContain('SCATTAFRASE_EDITOR_PASSWORD')
      expect((error as Error).message).not.toContain('Secret')
    }
  })

  it('warns when the data directory or config.env are open to other users', () => {
    if (process.platform === 'win32') return
    const dataDir = temp.create()
    chmodSync(dataDir, 0o755)
    writeFileSync(join(dataDir, 'config.env'), 'X=1\n', { mode: 0o644 })
    chmodSync(join(dataDir, 'config.env'), 0o644)
    expect(permissionWarnings(dataDir)).toHaveLength(2)
    chmodSync(dataDir, 0o700)
    chmodSync(join(dataDir, 'config.env'), 0o600)
    expect(permissionWarnings(dataDir)).toEqual([])
  })

  it('a release build is current only when stamped for this release (file times prove nothing after tar)', () => {
    const app = releaseApp()
    writeFileSync(join(app, RELEASE_FILE), JSON.stringify({ appVersion: '1.0.0-rc.1', commit: 'a'.repeat(40) }))
    mkdirSync(join(app, '.output', 'server'), { recursive: true })
    writeFileSync(join(app, '.output', 'server', 'index.mjs'), '')
    writeFileSync(join(app, '.output', 'nitro.json'), '{}')
    expect(buildState(app)).toBe('stale')
    writeBuildStamp(app)
    expect(buildState(app)).toBe('current')
    writeFileSync(join(app, RELEASE_FILE), JSON.stringify({ appVersion: '1.0.0-rc.2', commit: 'b'.repeat(40) }))
    expect(buildState(app)).toBe('stale')
  })
})

