import { rmdirSync } from 'node:fs'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { acquireServerLock, currentBootId, inspectServerLock, SERVER_LOCK_FILE, ServerLockError } from '../../server/lib/ops/server-lock'
import { probeLocalSockets } from '../support/local-sockets'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()
// Where listening on a local socket is refused (some sandboxes), the lock runs on its file alone: the expected
// directory content differs, the exclusion properties do not (see ops-server-lock-nosocket.test.ts).
const sockets = await probeLocalSockets()
// On Windows the endpoint is a named pipe, which leaves no file in the data directory.
const ownFiles = sockets.available && process.platform !== 'win32' ? [SERVER_LOCK_FILE, '.server.sock'].sort() : [SERVER_LOCK_FILE]
/** The boot record of this very PID namespace (Linux), so a lock below is provably from here; nothing elsewhere. */
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}

describe('data-directory lock (review round 1)', () => {
  it('is created whole, records where the server listens, and is released only by its owner', () => {
    const dataDir = temp.create()
    const release = acquireServerLock(dataDir, '1.0.0-rc.1', { port: 3456, host: '0.0.0.0' })
    const info = JSON.parse(readFileSync(join(dataDir, SERVER_LOCK_FILE), 'utf8'))
    expect(info).toMatchObject({ pid: process.pid, hostname: hostname(), appVersion: '1.0.0-rc.1', port: 3456, host: '0.0.0.0' })
    expect(readdirSync(dataDir).sort()).toEqual(ownFiles)
    // Without a socket the lock must not advertise one (a reader would otherwise wait for a socket that never existed).
    if (!sockets.available) expect(info.endpoint).toBeUndefined()
    expect(inspectServerLock(dataDir)).toMatchObject({ state: 'active', info: { port: 3456 } })
    release()
    expect(existsSync(join(dataDir, SERVER_LOCK_FILE))).toBe(false)
  })

  it('takes over a lock of the same process only when asked (development reloads), never by default', () => {
    const dataDir = temp.create()
    const first = acquireServerLock(dataDir, 'a')
    expect(() => acquireServerLock(dataDir, 'b')).toThrow(ServerLockError)
    const second = acquireServerLock(dataDir, 'b', { takeOverSameProcess: true })
    first()
    // The first owner's release does not remove the lock it no longer owns.
    expect(inspectServerLock(dataDir).state).toBe('active')
    second()
    expect(inspectServerLock(dataDir).state).toBe('free')
  })

  it('replaces a stale lock, refuses a live or foreign one and fails closed on an unreadable one', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'x', appVersion: 'old', ...here() }))
    acquireServerLock(dataDir, 'new')()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.ppid, hostname: hostname(), startedAt: 'x', appVersion: 'other', ...here() }))
    expect(() => acquireServerLock(dataDir, 'new')).toThrow(/Un altro server ScattaFrase sta usando questa directory dati/)
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: 999_999, hostname: 'another-machine', startedAt: 'x', appVersion: 'other' }))
    expect(() => acquireServerLock(dataDir, 'new')).toThrow(ServerLockError)
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), '')
    expect(inspectServerLock(dataDir)).toEqual({ state: 'active', info: null })
    // No temporary or replaced lock files are left behind.
    expect(readdirSync(dataDir)).toEqual([SERVER_LOCK_FILE])
  })

  it.runIf(existsSync('/proc/sys/kernel/random/boot_id'))('treats a lock from a previous boot as stale even if its pid is alive again', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: 'x', appVersion: 'old', bootId: 'previous-boot' }))
    expect(inspectServerLock(dataDir).state).toBe('stale')
  })
})

describe('data-directory lock (review round 2)', () => {
  it('works on filesystems without hard links (exFAT, FAT32, some network shares)', () => {
    const dataDir = temp.create()
    const noLinks = () => {
      throw Object.assign(new Error('operation not supported'), { code: 'ENOTSUP' })
    }
    const release = acquireServerLock(dataDir, 'a', { link: noLinks })
    expect(inspectServerLock(dataDir).state).toBe('active')
    expect(() => acquireServerLock(dataDir, 'b', { link: noLinks })).toThrow(ServerLockError)
    expect(readdirSync(dataDir).sort()).toEqual(ownFiles)
    release()
    expect(inspectServerLock(dataDir).state).toBe('free')
  })

  it('a lock with this process pid that this process does not hold is stale (a restarted container got its pid back)', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'old', ...here() }))
    expect(inspectServerLock(dataDir).state).toBe('stale')
    acquireServerLock(dataDir, 'new')()
  })

  it('a recorded start time never decides: a live pid stays active even if the lock claims to predate this boot (clocks jump)', () => {
    const dataDir = temp.create()
    const lock = JSON.stringify({ pid: process.ppid, hostname: hostname(), startedAt: '2000-01-01T00:00:00.000Z', appVersion: 'old', ...here() })
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), lock)
    expect(inspectServerLock(dataDir).state).toBe('active')
    expect(() => acquireServerLock(dataDir, 'new')).toThrow(ServerLockError)
    expect(readFileSync(join(dataDir, SERVER_LOCK_FILE), 'utf8')).toBe(lock)
  })

  it('a lock that exists but cannot be read is active (fail closed), never free', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, SERVER_LOCK_FILE))
    expect(inspectServerLock(dataDir)).toEqual({ state: 'active', info: null })
    expect(() => acquireServerLock(dataDir, 'x')).toThrow(ServerLockError)
  })
})

it('serializes competing reclaimers and leaves a new owner untouched', () => {
  const dir = temp.create()
  const path = join(dir, SERVER_LOCK_FILE)
  const guard = path + '.reclaim'
  const stale = JSON.stringify({ pid: 999999, hostname: hostname(), startedAt: 'old', ...here() })
  writeFileSync(path, stale)
  mkdirSync(guard)
  expect(() => acquireServerLock(dir, 'B')).toThrow(ServerLockError)
  expect(readFileSync(path, 'utf8')).toBe(stale)
  rmdirSync(guard)
  // A reclaimer that finds the guard taken backs off; the guard is never left behind by a successful acquisition.
  acquireServerLock(dir, 'A')()
  expect(existsSync(guard)).toBe(false)
  expect(readdirSync(dir)).toEqual([])
})

describe('container-aware boot identity (2.1-B)', () => {
  it('adds the start time of PID 1 to the kernel boot id and compares old and new formats safely', async () => {
    const { currentBootId, bootChanged } = await import('../../server/lib/ops/server-lock')
    const files: Record<string, string> = { '/proc/sys/kernel/random/boot_id': 'k1\n', '/proc/1/stat': '1 (node a b) S 0 1 1 0 -1 4194560 1 0 0 0 0 0 0 0 20 0 1 0 4242 1 1' }
    expect(currentBootId((path) => files[path] ?? (() => { throw new Error('no') })())).toBe('k1/4242')
    expect(currentBootId((path) => (path.includes('boot_id') ? 'k1' : (() => { throw new Error('no') })()))).toBe('k1')
    expect(currentBootId(() => { throw new Error('not linux') })).toBeNull()
    // Same kernel, other container life: stale. A record without the init part (older versions) is compared on the kernel only.
    expect(bootChanged('k1/4242', 'k1/9000')).toBe(true)
    expect(bootChanged('k1/4242', 'k1/4242')).toBe(false)
    expect(bootChanged('k1', 'k1/9000')).toBe(false)
    expect(bootChanged('k0', 'k1/9000')).toBe(true)
  })
})
