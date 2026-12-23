import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { acquireServerLock, currentBootId, inspectServerLock, SERVER_LOCK_FILE, ServerLockError, setBootIdSourceForTests, setLocalFilesystemForTests, setNetworkFilesystemForTests, SOCKET_FILE } from '../../server/lib/ops/server-lock'
import { probeLocalSockets } from '../support/local-sockets'
import { useTempDirs } from '../support/temp-dir'

// 2.1.0 2.1: the data-directory lock is decided by the kernel (a listening socket held for the life of the process),
// never by a clock. Real child processes: the owner blocks its event loop, is paused, killed, or races with others.
const temp = useTempDirs()
// These scenarios observe the owner's socket. Where listening on local sockets is refused they are skipped with the
// reason in their name (NOT a pass) and ops-server-lock-nosocket.test.ts checks the same exclusion without a socket.
const sockets = await probeLocalSockets()
const needsSocket = `[needs a local socket: ${sockets.reason}]`
/** The boot record of this very PID namespace (Linux), so a lock below is provably from here; nothing elsewhere. */
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}
const MODULE = fileURLToPath(new URL('../../server/lib/ops/server-lock.ts', import.meta.url))
const CHILD = fileURLToPath(new URL('../support/server-lock-child.mjs', import.meta.url))
const children: ChildProcess[] = []
// The two long tests run concurrently, so they cannot share the per-test temp directories (removed after each test).
const longRunDirs: string[] = []
const longRunDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'scattafrase-long-'))
  longRunDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of longRunDirs) rmSync(dir, { recursive: true, force: true })
})

afterEach(() => {
  setBootIdSourceForTests(null)
  setNetworkFilesystemForTests(null)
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

type Child = { proc: ChildProcess; first: Promise<string>; exited: Promise<number | null> }

function start(dir: string, action: string, boot?: string): Child {
  const proc = spawn(process.execPath, [CHILD, MODULE, dir, action, ...(boot ? [boot] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(proc)
  const first = new Promise<string>((resolve) => {
    let buffer = ''
    proc.stdout!.on('data', (chunk) => {
      buffer += String(chunk)
      const line = buffer.split('\n')[0]
      if (buffer.includes('\n')) resolve(line!)
    })
    proc.on('exit', () => resolve(buffer.split('\n')[0] || 'EXITED'))
  })
  const exited = new Promise<number | null>((resolve) => proc.on('exit', (code) => resolve(code)))
  return { proc, first, exited }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const writeLock = (dir: string, extra: Record<string, unknown> = {}) =>
  writeFileSync(join(dir, SERVER_LOCK_FILE), `${JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 't', nonce: 'x', ...here(), ...extra })}\n`)

describe('one live owner per data directory, whatever the owner is doing', () => {
  // The two long scenarios run side by side inside one test (they share the children cleanup of the file).
  it.runIf(process.platform !== 'win32' && sockets.available)(`refuses a second server while the owner blocks its event loop for over 20 s or is paused (SIGSTOP) for over 60 s ${needsSocket}`, async () => {
    const blocked = async () => {
      const dir = longRunDir()
      const owner = start(dir, 'block:26000', 'kernel-a/1')
      expect(await owner.first).toBe('ACQUIRED')
      const early = start(dir, 'hold', 'kernel-a/2') // another container: other PID 1, same kernel boot
      expect(await early.first).toBe('REFUSED ServerLockError')
      await pause(23_000) // longer than the old 20 s heartbeat limit; the owner is still blocked
      expect(inspectServerLock(dir).state).toBe('active')
      expect(() => acquireServerLock(dir, 'in-process')).toThrow(ServerLockError)
      expect(await start(dir, 'hold', 'kernel-a/3').first).toBe('REFUSED ServerLockError')
      expect(owner.proc.exitCode).toBeNull()
    }
    const paused = async () => {
      const dir = longRunDir()
      const owner = start(dir, 'hold')
      expect(await owner.first).toBe('ACQUIRED')
      owner.proc.kill('SIGSTOP')
      expect(await start(dir, 'hold', 'kernel-b/9').first).toBe('REFUSED ServerLockError')
      await pause(62_000)
      expect(inspectServerLock(dir).state).toBe('active')
      expect(await start(dir, 'hold').first).toBe('REFUSED ServerLockError')
      owner.proc.kill('SIGCONT')
      await pause(500)
      expect(inspectServerLock(dir).state).toBe('active')
      expect(owner.proc.exitCode).toBeNull()
    }
    await Promise.all([blocked(), paused()])
  }, 100_000)

  it('lets exactly one of many simultaneous starters win', async () => {
    const dir = temp.create()
    const racers = Array.from({ length: 8 }, (_, index) => start(dir, 'hold', `kernel-a/${index}`))
    const results = await Promise.all(racers.map((racer) => racer.first))
    expect(results.filter((line) => line === 'ACQUIRED')).toHaveLength(1)
    expect(results.filter((line) => line === 'REFUSED ServerLockError')).toHaveLength(7)
    const info = JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8'))
    const winner = racers[results.indexOf('ACQUIRED')]!
    expect(info.pid).toBe(winner.proc.pid)
  }, 30_000)

  it.runIf(sockets.available)(`recovers at once after SIGKILL (no waiting), leaving no second owner and no stray files ${needsSocket}`, async () => {
    const dir = temp.create()
    const first = start(dir, 'hold', 'kernel-a/1')
    expect(await first.first).toBe('ACQUIRED')
    expect(inspectServerLock(dir).state).toBe('active')
    first.proc.kill('SIGKILL')
    await first.exited
    expect(existsSync(join(dir, SOCKET_FILE))).toBe(true) // the dead owner's socket file is left behind
    setBootIdSourceForTests(() => 'kernel-a/0') // this reader is on the owner's (simulated) kernel
    expect(inspectServerLock(dir).state).toBe('stale')
    const started = Date.now()
    const second = start(dir, 'hold', 'kernel-a/2')
    expect(await second.first).toBe('ACQUIRED')
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).pid).toBe(second.proc.pid)
    second.proc.kill('SIGTERM')
    await second.exited
    expect(readdirSync(dir)).toEqual([])
  }, 30_000)

  it('a clean stop removes the lock file and the socket', async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    expect(await owner.first).toBe('ACQUIRED')
    owner.proc.kill('SIGTERM')
    await owner.exited
    expect(readdirSync(dir)).toEqual([])
    expect(inspectServerLock(dir)).toEqual({ state: 'free' })
  })
})

describe('what a lock file claims never decides by itself', () => {
  it('a reused pid is irrelevant: the recorded pid is alive but nobody listens, so the owner is dead', async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    await owner.first
    owner.proc.kill('SIGKILL')
    await owner.exited
    writeLock(dir, { pid: process.pid, endpoint: join(realpathSync(dir), SOCKET_FILE) }) // this live process's pid
    expect(inspectServerLock(dir).state).toBe('stale')
    acquireServerLock(dir, 'new')()
  })

  it.runIf(sockets.available)(`a live listener beats a lock file that names a dead pid ${needsSocket}`, async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    expect(await owner.first).toBe('ACQUIRED')
    writeLock(dir, { pid: 999_999, endpoint: join(realpathSync(dir), SOCKET_FILE) })
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
  })

  it('a corrupted or empty lock file is never taken over (fail closed), with or without a listener', async () => {
    const dir = temp.create()
    writeFileSync(join(dir, SERVER_LOCK_FILE), '{"pid": 12, "host')
    expect(inspectServerLock(dir)).toEqual({ state: 'active', info: null })
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    writeFileSync(join(dir, SERVER_LOCK_FILE), '')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe('')
    expect(existsSync(join(dir, SOCKET_FILE))).toBe(false) // the refused attempt did not leave its socket behind
  })

  it('a socket left by a crash without any lock file is reclaimed', async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    await owner.first
    owner.proc.kill('SIGKILL')
    await owner.exited
    rmSync(join(dir, SERVER_LOCK_FILE), { force: true })
    expect(inspectServerLock(dir)).toEqual({ state: 'free' })
    acquireServerLock(dir, 'new')()
  })

  it('a dead socket seen from another machine (other kernel boot, other host name) is not proof: refused', async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    await owner.first
    owner.proc.kill('SIGKILL')
    await owner.exited
    writeLock(dir, { hostname: 'another-machine', bootId: 'someone-elses-kernel/1', endpoint: join(realpathSync(dir), SOCKET_FILE) })
    setBootIdSourceForTests(() => 'my-kernel/1')
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
  })

  it('on a network filesystem nothing is reclaimed automatically, but a free directory is usable', async () => {
    setNetworkFilesystemForTests(() => true)
    const dir = temp.create()
    acquireServerLock(dir, 'a')()
    const owner = start(dir, 'hold')
    await owner.first
    owner.proc.kill('SIGKILL')
    await owner.exited
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
  })

  it('a lock without a socket from another PID namespace of the same boot (older version) is active until an operator removes it', () => {
    setBootIdSourceForTests(() => 'kernel-a/2222')
    const dir = temp.create()
    writeLock(dir, { pid: 1, bootId: 'kernel-a/1111' })
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
  })

  it('a lock without a socket from another boot of the kernel is stale at once on a local block filesystem', () => {
    setBootIdSourceForTests(() => 'kernel-b/1111')
    setLocalFilesystemForTests(() => true)
    const dir = temp.create()
    writeLock(dir, { pid: 1, bootId: 'kernel-a/1111' })
    expect(inspectServerLock(dir).state).toBe('stale')
    acquireServerLock(dir, 'x')()
  })

  it('another kernel boot is no proof on a filesystem not known to be local (FUSE, virtiofs, 9p): a twin host may own it', () => {
    setBootIdSourceForTests(() => 'kernel-b/1111')
    setLocalFilesystemForTests(() => false)
    const dir = temp.create()
    writeLock(dir, { pid: 1, bootId: 'kernel-a/1111' })
    const before = readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    // Same with a dead socket of the other kernel left in the directory.
    writeLock(dir, { pid: 1, bootId: 'kernel-a/1111', endpoint: join(realpathSync(dir), SOCKET_FILE) })
    expect(inspectServerLock(dir).state).toBe('active')
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).not.toBe(before)
  })

  it('a leftover reclaim guard fails closed and touches nothing', async () => {
    const dir = temp.create()
    const owner = start(dir, 'hold')
    await owner.first
    owner.proc.kill('SIGKILL')
    await owner.exited
    const guard = join(dir, `${SERVER_LOCK_FILE}.reclaim`)
    mkdirSync(guard)
    const before = readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')
    expect(() => acquireServerLock(dir, 'x')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(before)
    rmdirSync(guard)
    acquireServerLock(dir, 'x')()
  })

  it('never removes the lock of a newer owner when an older release runs late', () => {
    const dir = temp.create()
    const first = acquireServerLock(dir, 'a')
    const second = acquireServerLock(dir, 'b', { takeOverSameProcess: true })
    first()
    expect(inspectServerLock(dir)).toMatchObject({ state: 'active', info: { appVersion: 'b' } })
    expect(() => acquireServerLock(dir, 'c')).toThrow(ServerLockError)
    second()
    expect(readdirSync(dir)).toEqual([])
  })

  it.runIf(sockets.available)(`a path too long for a socket falls back to a host-local socket and still excludes a second owner ${needsSocket}`, () => {
    let dir = temp.create()
    while (Buffer.byteLength(join(dir, SOCKET_FILE)) <= 104) {
      dir = join(dir, 'a'.repeat(20))
      mkdirSync(dir, { recursive: true })
    }
    const release = acquireServerLock(dir, 'a')
    const info = JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8'))
    expect(info.endpoint).toMatch(/sf-lock-[0-9a-f]{16}\.sock$/)
    expect(existsSync(join(dir, SOCKET_FILE))).toBe(false)
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'b')).toThrow(ServerLockError)
    release()
    expect(existsSync(info.endpoint)).toBe(false)
    expect(inspectServerLock(dir)).toEqual({ state: 'free' })
  })
})
