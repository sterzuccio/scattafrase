import { linkSync, rmdirSync } from 'node:fs'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { acquireServerLock, inspectServerLock, SERVER_LOCK_FILE, ServerLockError } from '../../server/lib/ops/server-lock'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()

describe('data-directory lock (review round 1)', () => {
  it('is created whole, records where the server listens, and is released only by its owner', () => {
    const dataDir = temp.create()
    const release = acquireServerLock(dataDir, '1.0.0-rc.1', { port: 3456, host: '0.0.0.0' })
    const info = JSON.parse(readFileSync(join(dataDir, SERVER_LOCK_FILE), 'utf8'))
    expect(info).toMatchObject({ pid: process.pid, hostname: hostname(), appVersion: '1.0.0-rc.1', port: 3456, host: '0.0.0.0' })
    expect(readdirSync(dataDir)).toEqual([SERVER_LOCK_FILE])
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
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: 999_999, hostname: hostname(), startedAt: 'x', appVersion: 'old' }))
    acquireServerLock(dataDir, 'new')()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.ppid, hostname: hostname(), startedAt: 'x', appVersion: 'other' }))
    expect(() => acquireServerLock(dataDir, 'new')).toThrow(/Another Caccia alla Frase server is using this data directory/)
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
    expect(readdirSync(dataDir)).toEqual([SERVER_LOCK_FILE])
    release()
    expect(inspectServerLock(dataDir).state).toBe('free')
  })

  it('a lock with this process pid that this process does not hold is stale (a restarted container got its pid back)', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'old' }))
    expect(inspectServerLock(dataDir).state).toBe('stale')
    acquireServerLock(dataDir, 'new')()
  })

  it('a lock written before this boot is stale even if its pid is alive again', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.ppid, hostname: hostname(), startedAt: '2000-01-01T00:00:00.000Z', appVersion: 'old' }))
    expect(inspectServerLock(dataDir).state).toBe('stale')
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
  const stale = JSON.stringify({ pid: 999999, hostname: hostname(), startedAt: 'old' })
  writeFileSync(path, stale)
  mkdirSync(guard)
  expect(() => acquireServerLock(dir, 'B')).toThrow(ServerLockError)
  expect(readFileSync(path, 'utf8')).toBe(stale)
  rmdirSync(guard)
  let release: (() => void) | undefined
  const link = (tmp: string, dest: string) => {
    if (existsSync(guard)) {
      release = acquireServerLock(dir, 'C')
      expect(() => acquireServerLock(dir, 'B')).toThrow(ServerLockError)
    }
    linkSync(tmp, dest)
  }
  expect(() => acquireServerLock(dir, 'A', { link })).toThrow(ServerLockError)
  expect(inspectServerLock(dir)).toMatchObject({ state: 'active', info: { appVersion: 'C' } })
  expect(existsSync(guard)).toBe(false)
  release!()
})
