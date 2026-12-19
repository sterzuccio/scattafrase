import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, mkdirSync, rmdirSync, unlinkSync, writeSync } from 'node:fs'
import { hostname, uptime } from 'node:os'
import { join } from 'node:path'

/**
 * Ownership of a data directory.
 *
 * The server creates `.server.lock` at startup and removes it when it closes;
 * `db:migrate`, `install` and `restore` hold it while they work. A second
 * owner is refused. The lock appears atomically with its full content
 * (temporary file, fsync, hard link), so it is never empty or half written.
 *
 * A lock written on this machine is stale, and replaced, when its process no
 * longer exists, when it comes from a previous boot (Linux boot id, elsewhere
 * its start time), when its pid now runs a program that is not Node.js
 * (Linux), or when it carries this process's own pid without being held by it
 * (a restarted container that got its old pid back). A lock from another
 * machine, or an unreadable one, is treated as active (fail closed): the
 * operator removes it by hand once sure that no server runs
 * (docs/INSTALL.md). Reclaimers serialize through an exclusive directory and
 * re-read the exact bytes under that guard. Never move a successor's lock.
 * A leftover guard after a crash requires an offline operator check.
 * Where the filesystem has no hard links (exFAT, FAT32, some network shares)
 * the lock is created with an exclusive open instead.
 */

export const SERVER_LOCK_FILE = '.server.lock'

export type LockInfo = { pid: number; hostname: string; startedAt: string; appVersion: string; bootId?: string; port?: number; host?: string }

export type LockState = { state: 'free' } | { state: 'stale'; info: LockInfo } | { state: 'active'; info: LockInfo | null }

export class ServerLockError extends Error {
  readonly info: LockInfo | null
  constructor(message: string, info: LockInfo | null) {
    super(message)
    this.name = 'ServerLockError'
    this.info = info
  }
}

/** Linux boot identifier (new at every boot), or null elsewhere. */
function currentBootId(): string | null {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null
  } catch {
    return null
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  // Linux: a pid reused by an unrelated program is not a Caccia alla Frase process.
  try {
    const command = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return command === '' || /node/i.test(command)
  } catch {
    return true
  }
}

function parseLock(raw: string): LockInfo | null {
  try {
    const value = JSON.parse(raw) as Partial<LockInfo>
    if (typeof value.pid === 'number' && Number.isInteger(value.pid) && value.pid > 0 && typeof value.hostname === 'string' && typeof value.startedAt === 'string') {
      return {
        pid: value.pid,
        hostname: value.hostname,
        startedAt: value.startedAt,
        appVersion: typeof value.appVersion === 'string' ? value.appVersion : 'unknown',
        ...(typeof value.bootId === 'string' ? { bootId: value.bootId } : {}),
        ...(typeof value.port === 'number' && Number.isInteger(value.port) ? { port: value.port } : {}),
        ...(typeof value.host === 'string' ? { host: value.host } : {})
      }
    }
  } catch {
    // Unreadable: decided by the caller (active, fail closed).
  }
  return null
}

function readRaw(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Lock contents written, and not yet released, by this process. */
const held = new Set<string>()

/** Margin for the start-time comparison with the boot time (clock adjustments). */
const BOOT_MARGIN_MS = 60_000

function stateOf(raw: string): Exclude<LockState, { state: 'free' }> {
  const info = parseLock(raw)
  if (!info || info.hostname !== hostname()) return { state: 'active', info }
  if (info.pid === process.pid) return held.has(raw) ? { state: 'active', info } : { state: 'stale', info }
  const bootId = currentBootId()
  if (bootId && info.bootId) {
    if (info.bootId !== bootId) return { state: 'stale', info }
  } else {
    const started = Date.parse(info.startedAt)
    if (Number.isFinite(started) && started < Date.now() - uptime() * 1000 - BOOT_MARGIN_MS) return { state: 'stale', info }
  }
  return alive(info.pid) ? { state: 'active', info } : { state: 'stale', info }
}

/** Who owns the data directory right now. */
export function inspectServerLock(dataDir: string): LockState {
  const path = join(dataDir, SERVER_LOCK_FILE)
  if (!existsSync(path)) return { state: 'free' }
  const raw = readRaw(path)
  // Present but unreadable (permissions, a directory): active, fail closed.
  return raw === null ? { state: 'active', info: null } : stateOf(raw)
}

const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'])

function removeQuietly(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // Best effort (already gone, or held by another program on Windows).
  }
}

function writeAndSync(fd: number, content: string): void {
  try {
    writeSync(fd, content)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Exclusive open: may be seen empty for an instant, which readers treat as active (fail closed). */
function createByOpen(path: string, content: string): boolean {
  let fd: number
  try {
    fd = openSync(path, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  writeAndSync(fd, content)
  return true
}

/** Creates `path` with `content` only if it does not exist, never visible half written where hard links exist. */
function createExclusive(path: string, content: string, link: (existing: string, target: string) => void): boolean {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeAndSync(openSync(tmp, 'wx', 0o600), content)
  } catch (error) {
    removeQuietly(tmp)
    throw error
  }
  try {
    link(tmp, path)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (code === 'EEXIST') return false
    if (NO_HARD_LINKS.has(code)) return createByOpen(path, content)
    throw error
  } finally {
    removeQuietly(tmp)
  }
}

export type AcquireOptions = {
  /** Development only: a server reloaded in the same process takes over its own lock. */
  takeOverSameProcess?: boolean
  /** Where the server listens, so `npm run check` can find it. */
  port?: number
  host?: string
  /** Replaceable only to simulate a filesystem without hard links (tests). */
  link?: (existing: string, target: string) => void
}

const TAKEN = 'Another Caccia alla Frase server took this data directory at the same time.'

/** Takes ownership for this process; returns the release function. */
export function acquireServerLock(dataDir: string, appVersion: string, options: AcquireOptions = {}): () => void {
  const path = join(dataDir, SERVER_LOCK_FILE)
  const bootId = currentBootId()
  const info: LockInfo = {
    pid: process.pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
    appVersion,
    ...(bootId ? { bootId } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.host !== undefined ? { host: options.host } : {})
  }
  // The nonce tells this owner apart from any other lock content, also from this process.
  const written = `${JSON.stringify({ ...info, nonce: randomBytes(8).toString('hex') })}\n`

  let acquired = false
  for (let attempt = 0; attempt < 3 && !acquired; attempt++) {
    if (createExclusive(path, written, options.link ?? linkSync)) {
      acquired = true
      break
    }
    const raw = readRaw(path)
    if (raw === null) continue
    const current = stateOf(raw)
    const ownedHere = options.takeOverSameProcess === true && current.info?.pid === process.pid && current.info.hostname === hostname()
    if (current.state === 'active' && !ownedHere) {
      throw new ServerLockError(`Another Caccia alla Frase server is using this data directory${current.info ? ` (pid ${current.info.pid} on ${current.info.hostname})` : ''}.`, current.info)
    }
    // A, B and C may all have observed the same dead owner. Only a
    // reclaimer holding this guard may remove it. Fresh creators still race
    // via createExclusive, so no winner is ever displaced by a late reader.
    const guard = path + '.reclaim'
    try {
      mkdirSync(guard, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ServerLockError(TAKEN, current.info)
      throw error
    }
    try {
      if (readRaw(path) !== raw) throw new ServerLockError(TAKEN, current.info)
      unlinkSync(path)
      acquired = createExclusive(path, written, options.link ?? linkSync)
    } finally {
      rmdirSync(guard)
    }
  }
  if (!acquired) throw new ServerLockError(TAKEN, null)
  held.add(written)

  let released = false
  return () => {
    if (released) return
    released = true
    held.delete(written)
    try {
      if (readFileSync(path, 'utf8') === written) unlinkSync(path)
    } catch {
      // Already gone.
    }
  }
}
