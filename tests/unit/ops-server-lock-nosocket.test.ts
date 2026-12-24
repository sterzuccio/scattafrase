import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireServerLock, currentBootId, inspectServerLock, SERVER_LOCK_FILE, ServerLockError, setBootIdSourceForTests, setLocalFilesystemForTests, SOCKET_FILE } from '../../server/lib/ops/server-lock'
import { DENY_LOCAL_SOCKETS_ENV, denyLocalSocketsInProcess, probeLocalSockets } from '../support/local-sockets'
import { useTempDirs } from '../support/temp-dir'

// The data-directory lock where a process may not listen on local sockets (sandboxes, seccomp profiles that refuse
// AF_UNIX, filesystems without sockets): the lock file alone must still keep a second server out. The refusal is
// simulated (listen EPERM) in this process and in real child processes, so these tests run on every system.
const temp = useTempDirs()
const MODULE = fileURLToPath(new URL('../../server/lib/ops/server-lock.ts', import.meta.url))
const CHILD = fileURLToPath(new URL('../support/server-lock-child.mjs', import.meta.url))
const CLI = fileURLToPath(new URL('../../bootstrap/scripts/desktop-cli.mjs', import.meta.url))
const DENY = fileURLToPath(new URL('../support/deny-local-sockets.cjs', import.meta.url))
const sockets = await probeLocalSockets()
const children: ChildProcess[] = []
let restoreSockets: (() => void) | null = null

afterEach(() => {
  restoreSockets?.()
  restoreSockets = null
  setBootIdSourceForTests(null)
  setLocalFilesystemForTests(null)
  for (const child of children.splice(0)) {
    try {
      child.kill('SIGCONT')
      child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

/** The boot record of this very PID namespace (Linux), so a lock below is provably from here; nothing elsewhere. */
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}
const noSockets = () => {
  restoreSockets = denyLocalSocketsInProcess()
}
const writeLock = (dir: string, extra: Record<string, unknown> = {}) => {
  const raw = `${JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 't', nonce: 'x', ...here(), ...extra })}\n`
  writeFileSync(join(dir, SERVER_LOCK_FILE), raw)
  return raw
}

type Child = { proc: ChildProcess; first: Promise<string>; exited: Promise<number | null> }
function start(dir: string, action: string, options: { denySockets: boolean; boot?: string }): Child {
  const env = { ...process.env, SF_TEST_DENY_LOCAL_SOCKETS: options.denySockets ? '1' : '0' }
  const proc = spawn(process.execPath, [CHILD, MODULE, dir, action, ...(options.boot ? [options.boot] : [])], { stdio: ['ignore', 'pipe', 'inherit'], env })
  children.push(proc)
  const first = new Promise<string>((resolve) => {
    let buffer = ''
    proc.stdout!.on('data', (chunk) => {
      buffer += String(chunk)
      if (buffer.includes('\n')) resolve(buffer.split('\n')[0]!)
    })
    proc.on('exit', () => resolve(buffer.split('\n')[0] || 'EXITED'))
  })
  const exited = new Promise<number | null>((resolve) => proc.on('exit', (code) => resolve(code)))
  return { proc, first, exited }
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe.skipIf(process.platform === 'win32')('no local socket: real processes', () => {
  // Needs an owner that holds a real socket; where no process can listen the scenario cannot occur (reported skipped).
  it.runIf(sockets.available)(`a process that may not listen never takes over an owner that holds its socket [needs a local socket: ${sockets.reason}]`, async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold', { denySockets: false })
    expect(await owner.first).toBe('ACQUIRED')
    const lock = readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')
    expect(JSON.parse(lock).endpoint).toBe(join(realpathSync(dir), SOCKET_FILE))
    // Before the fix a process unable to listen judged this socket-era lock stale without probing it, and took over.
    expect(await start(dir, 'hold', { denySockets: true }).first).toBe('REFUSED ServerLockError')
    noSockets()
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'in-process')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(lock)
    expect(owner.proc.exitCode).toBeNull()
  }, 30_000)

  it.runIf(sockets.available)(`a live owner whose socket file was removed by someone keeps the directory (binding the freed path is no proof) [needs a local socket: ${sockets.reason}]`, async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold', { denySockets: false })
    expect(await owner.first).toBe('ACQUIRED')
    const lock = readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')
    // A cleanup tool or an operator deletes the socket file: the owner still listens on the unlinked socket.
    const { rmSync } = await import('node:fs')
    rmSync(join(dir, SOCKET_FILE))
    // Before the fix the newcomer bound the freed path, took the owner's lock for a dead one and became a second owner.
    expect(await start(dir, 'hold', { denySockets: false }).first).toBe('REFUSED ServerLockError')
    expect(await start(dir, 'hold', { denySockets: true }).first).toBe('REFUSED ServerLockError')
    expect(inspectServerLock(dir).state).toBe('active')
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(lock)
    expect(owner.proc.exitCode).toBeNull()
  }, 30_000)

  it('exactly one of many simultaneous starters wins, with the lock file alone', async () => {
    const dir = temp.create()
    const racers = Array.from({ length: 8 }, () => start(dir, 'hold', { denySockets: true }))
    const results = await Promise.all(racers.map((racer) => racer.first))
    expect(results.filter((line) => line === 'ACQUIRED')).toHaveLength(1)
    expect(results.filter((line) => line === 'REFUSED ServerLockError')).toHaveLength(7)
    const info = JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8'))
    expect(info.pid).toBe(racers[results.indexOf('ACQUIRED')]!.proc.pid)
    expect(info.endpoint).toBeUndefined()
    expect(existsSync(join(dir, SOCKET_FILE))).toBe(false)
  }, 30_000)

  it('a busy or paused (SIGSTOP) owner keeps the directory: no clock, no heartbeat decides', async () => {
    const dir = temp.create()
    const owner = start(dir, 'block:4000', { denySockets: true })
    expect(await owner.first).toBe('ACQUIRED')
    expect(await start(dir, 'hold', { denySockets: true }).first).toBe('REFUSED ServerLockError')
    owner.proc.kill('SIGSTOP')
    await pause(1_500)
    expect(await start(dir, 'hold', { denySockets: true }).first).toBe('REFUSED ServerLockError')
    // Another container of the same kernel (other PID 1 life) cannot see the owner's pid: refused as well.
    const kernel = (currentBootId() ?? 'kernel-x/1').split('/')[0]
    expect(await start(dir, 'hold', { denySockets: true, boot: `${kernel}/424242` }).first).toBe('REFUSED ServerLockError')
    noSockets()
    expect(inspectServerLock(dir).state).toBe('active')
    owner.proc.kill('SIGCONT')
    expect(owner.proc.exitCode).toBeNull()
  }, 30_000)

  it('recovers at once after SIGKILL of the owner (dead pid, same PID namespace), with no stray files', async () => {
    const dir = temp.create()
    const first = start(dir, 'hold', { denySockets: true })
    expect(await first.first).toBe('ACQUIRED')
    first.proc.kill('SIGKILL')
    await first.exited
    noSockets()
    expect(inspectServerLock(dir).state).toBe('stale')
    const second = start(dir, 'hold', { denySockets: true })
    expect(await second.first).toBe('ACQUIRED')
    expect(JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).pid).toBe(second.proc.pid)
    second.proc.kill('SIGTERM')
    await second.exited
    expect(readdirSync(dir)).toEqual([])
  }, 30_000)

  it('the desktop supervisor refuses to serve a directory held by a socket-less owner, with the stable in-use code', async () => {
    const dir = join(temp.create(), 'dati')
    mkdirSync(dir)
    const owner = start(dir, 'hold', { denySockets: true })
    expect(await owner.first).toBe('ACQUIRED')
    const lock = readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')
    const result = spawnSync(process.execPath, ['--require', DENY, CLI, 'serve', '--detached', '--data-dir', dir, '--port', '39157'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', ...DENY_LOCAL_SOCKETS_ENV },
      timeout: 60_000
    })
    const events = result.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(result.status).not.toBe(0)
    expect(events.find((event) => event.event === 'error')).toMatchObject({ code: 'in-use' })
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(lock)
    expect(existsSync(join(dir, 'scattafrase.sqlite'))).toBe(false)
  }, 60_000)
})

describe('no local socket: what the lock file must prove', () => {
  it('the owner keeps the directory, a second acquisition is refused, release frees it', () => {
    noSockets()
    const dir = temp.create()
    const release = acquireServerLock(dir, 'a')
    expect(JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).endpoint).toBeUndefined()
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'b')).toThrow(ServerLockError)
    release()
    expect(inspectServerLock(dir)).toEqual({ state: 'free' })
  })

  it('a path too long for an in-directory socket, with no fallback socket either, still excludes a second owner', () => {
    noSockets()
    let dir = temp.create()
    while (Buffer.byteLength(join(dir, SOCKET_FILE)) <= 104) {
      dir = join(dir, 'b'.repeat(20))
      mkdirSync(dir, { recursive: true })
    }
    const release = acquireServerLock(dir, 'a')
    expect(() => acquireServerLock(dir, 'b')).toThrow(ServerLockError)
    release()
    expect(readdirSync(dir)).toEqual([])
  })

  it('a lock naming the in-directory socket, whose socket file is missing, is judged by pid (live = active)', () => {
    noSockets()
    const dir = temp.create()
    const endpoint = join(realpathSync(dir), SOCKET_FILE)
    const live = writeLock(dir, { pid: process.ppid, endpoint })
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(live)
    writeLock(dir, { pid: 999_999, endpoint })
    expect(inspectServerLock(dir).state).toBe('stale')
    acquireServerLock(dir, 'x')()
  })

  it('a live pid stays active whatever start time the lock records (a clock jump is not a reboot)', () => {
    noSockets()
    const dir = temp.create()
    const raw = writeLock(dir, { pid: process.ppid, startedAt: '1999-01-01T00:00:00.000Z' })
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(raw)
  })

  it('a dead pid decides only inside the PID namespace that provably wrote the lock', () => {
    noSockets()
    const dir = temp.create()
    const cases: Array<{ reader: string | null; recorded: string | null; expected: 'stale' | 'active'; why: string }> = [
      { reader: 'k1/100', recorded: 'k1/100', expected: 'stale', why: 'same kernel, same PID 1 life' },
      { reader: 'k1/100', recorded: 'k1/200', expected: 'active', why: 'another container of the same kernel' },
      { reader: 'k1/100', recorded: 'k1', expected: 'active', why: 'an older record without the PID 1 part' },
      { reader: 'k1', recorded: 'k1/100', expected: 'active', why: 'a reader that cannot read its PID 1' },
      { reader: 'k1/100', recorded: null, expected: 'active', why: 'a record without boot id read on Linux' },
      { reader: null, recorded: 'k1/100', expected: 'active', why: 'a Linux record read on another system' },
      { reader: null, recorded: null, expected: 'stale', why: 'no boot ids on either side (macOS, Windows): same host' }
    ]
    for (const { reader, recorded, expected, why } of cases) {
      setBootIdSourceForTests(() => reader)
      writeFileSync(join(dir, SERVER_LOCK_FILE), JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'x', appVersion: 'o', ...(recorded ? { bootId: recorded } : {}) }))
      expect({ why, state: inspectServerLock(dir).state }).toEqual({ why, state: expected })
    }
  })

  it('another kernel boot is a dead owner only on a local block filesystem, and never for another host name', () => {
    noSockets()
    const dir = temp.create()
    setBootIdSourceForTests(() => 'k2/1')
    writeLock(dir, { pid: process.ppid, bootId: 'k1/1' })
    setLocalFilesystemForTests(() => false)
    expect(inspectServerLock(dir).state).toBe('active')
    setLocalFilesystemForTests(() => true)
    expect(inspectServerLock(dir).state).toBe('stale')
    writeLock(dir, { pid: process.ppid, bootId: 'k1/1', hostname: 'twin-machine' })
    expect(inspectServerLock(dir).state).toBe('active')
  })
})
