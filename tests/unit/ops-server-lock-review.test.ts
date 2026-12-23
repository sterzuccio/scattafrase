import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireServerLock, currentBootId, inspectServerLock, SERVER_LOCK_FILE, ServerLockError, setBootIdSourceForTests, setNetworkFilesystemForTests, SOCKET_FILE } from '../../server/lib/ops/server-lock'
import { probeLocalSockets } from '../support/local-sockets'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()
// Tests that observe the owner's socket need one; without it the same properties are checked by
// ops-server-lock-nosocket.test.ts (a skipped test here is NOT a pass).
const sockets = await probeLocalSockets()
const needsSocket = `[needs a local socket: ${sockets.reason}]`
/** The boot record of this very PID namespace (Linux), so a lock below is provably from here; nothing elsewhere. */
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}
afterEach(() => {
  setBootIdSourceForTests(null)
  setNetworkFilesystemForTests(null)
})

/** A data directory whose path is too long for an in-directory unix socket: the lock falls back to a host-local one. */
function longDir(): { dir: string; local: string } {
  let dir = temp.create()
  while (Buffer.byteLength(join(dir, SOCKET_FILE)) <= 104) {
    dir = join(dir, 'a'.repeat(20))
    mkdirSync(dir, { recursive: true })
  }
  const digest = createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 24)
  let local = join(tmpdir(), `sf-lock-${digest.slice(0, 16)}.sock`)
  if (Buffer.byteLength(local) > 100) local = `/tmp/sf-lock-${digest.slice(0, 16)}.sock`
  return { dir, local }
}

describe.skipIf(process.platform === 'win32')('data-directory lock: independent review regressions', () => {
  it('never takes over a host-local-socket lock written by another container of the same kernel', () => {
    const { dir, local } = longDir()
    const foreign = `${JSON.stringify({ pid: 7, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'other-container', bootId: 'kernel-x/1111', endpoint: local, nonce: 'aa' })}\n`
    writeFileSync(join(dir, SERVER_LOCK_FILE), foreign)
    setBootIdSourceForTests(() => 'kernel-x/2222')
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'this-container')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(foreign)
  })

  it('never takes over a socket-era lock on a network filesystem, even with the same endpoint path', () => {
    const { dir, local } = longDir()
    const foreign = `${JSON.stringify({ pid: process.pid, hostname: 'another-host', startedAt: new Date().toISOString(), appVersion: 'remote', endpoint: local, nonce: 'bb' })}\n`
    writeFileSync(join(dir, SERVER_LOCK_FILE), foreign)
    setNetworkFilesystemForTests(() => true)
    expect(inspectServerLock(dir).state).toBe('active')
    expect(() => acquireServerLock(dir, 'here')).toThrow(ServerLockError)
    expect(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).toBe(foreign)
  })

  it('still reclaims a host-local lock of a dead process of this very namespace', () => {
    const { dir, local } = longDir()
    writeFileSync(join(dir, SERVER_LOCK_FILE), `${JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'dead', endpoint: local, nonce: 'cc', ...here() })}\n`)
    const release = acquireServerLock(dir, 'next')
    expect(JSON.parse(readFileSync(join(dir, SERVER_LOCK_FILE), 'utf8')).appVersion).toBe('next')
    release()
  })

  it.runIf(sockets.available)(`leaves a newer owner untouched: a pending reclaim guard or a live owner stop every reclaimer ${needsSocket}`, () => {
    const dir = temp.create()
    const path = join(dir, SERVER_LOCK_FILE)
    const stale = JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'old', appVersion: 'old', ...here() })
    writeFileSync(path, stale)
    mkdirSync(`${path}.reclaim`)
    expect(() => acquireServerLock(dir, 'B')).toThrow(ServerLockError)
    expect(readFileSync(path, 'utf8')).toBe(stale)
    rmdirSync(`${path}.reclaim`)
    const owner = acquireServerLock(dir, 'C')
    const written = readFileSync(path, 'utf8')
    for (const contender of ['D', 'E']) expect(() => acquireServerLock(dir, contender)).toThrow(ServerLockError)
    expect(readFileSync(path, 'utf8')).toBe(written)
    expect(existsSync(join(dir, SOCKET_FILE))).toBe(true)
    owner()
  })
})

describe('data-directory lock: compatibility with releases that judge by modification time', () => {
  it('keeps touching the lock file while held, and stops after release', async () => {
    const { vi } = await import('vitest')
    const { statSync, utimesSync } = await import('node:fs')
    const { LEGACY_TOUCH_MS } = await import('../../server/lib/ops/server-lock')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const dir = temp.create()
      const release = acquireServerLock(dir, 'touching')
      const path = join(dir, SERVER_LOCK_FILE)
      const old = new Date(Date.now() - 60_000)
      utimesSync(path, old, old)
      vi.advanceTimersByTime(LEGACY_TOUCH_MS + 10)
      expect(Date.now() - statSync(path).mtimeMs).toBeLessThan(10_000)
      release()
      expect(existsSync(path)).toBe(false)
      vi.advanceTimersByTime(LEGACY_TOUCH_MS * 2)
      expect(existsSync(path)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe.skipIf(process.platform === 'win32')('data-directory lock: a competitor during a reclaim', () => {
  // The competitor starts inside the reclaim itself: after the stale lock was removed under the guard and before
  // the reclaimer links its own (the second link call of the reclaimer), which is the interleaving that matters.
  for (const withSocket of [true, false]) {
    it.runIf(!withSocket || sockets.available)(`a server starting in the middle of a reclaim never makes a second owner (${withSocket ? `socket ${needsSocket}` : 'listening on sockets refused'})`, async () => {
      const { linkSync } = await import('node:fs')
      const { denyLocalSocketsInProcess } = await import('../support/local-sockets')
      const restore = withSocket ? () => undefined : denyLocalSocketsInProcess()
      try {
        const dir = temp.create()
        const path = join(dir, SERVER_LOCK_FILE)
        writeFileSync(path, JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'old', appVersion: 'old', ...here() }))
        let links = 0
        let competitor: { release: () => void } | ServerLockError | 'not attempted' = 'not attempted'
        let staleRemovedWhenCompeting = false
        const link = (tmp: string, dest: string) => {
          links++
          if (links === 2) {
            staleRemovedWhenCompeting = !existsSync(path) && existsSync(`${path}.reclaim`)
            try {
              competitor = { release: acquireServerLock(dir, 'C') }
            } catch (error) {
              competitor = error as ServerLockError
            }
          }
          linkSync(tmp, dest)
        }
        let reclaimer: (() => void) | ServerLockError
        try {
          reclaimer = acquireServerLock(dir, 'A', { link })
        } catch (error) {
          reclaimer = error as ServerLockError
        }
        // The competitor really ran inside the reclaim window.
        expect(links).toBeGreaterThanOrEqual(2)
        expect(staleRemovedWhenCompeting).toBe(true)
        const owners = [reclaimer, competitor].filter((value) => typeof value === 'function' || (typeof value === 'object' && 'release' in value))
        expect(owners).toHaveLength(1)
        const refused = [reclaimer, competitor].find((value) => value instanceof ServerLockError)
        expect(refused).toBeInstanceOf(ServerLockError)
        const winner = JSON.parse(readFileSync(path, 'utf8')).appVersion
        if (withSocket) expect(winner).toBe('A') // the reclaimer holds the socket: the competitor cannot get in
        expect(inspectServerLock(dir)).toMatchObject({ state: 'active', info: { appVersion: winner } })
        if (typeof reclaimer === 'function') reclaimer()
        // assigned inside the injected hook: widen it back from the narrowed initial value
        const competitorResult = competitor as { release: () => void } | ServerLockError | 'not attempted'
        if (typeof competitorResult === 'object' && 'release' in competitorResult) competitorResult.release()
        expect(inspectServerLock(dir).state).toBe('free')
      } finally {
        restore()
      }
    })
  }
})
