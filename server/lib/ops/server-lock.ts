import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, mkdirSync, realpathSync, rmdirSync, statfsSync, unlinkSync, utimesSync, writeSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * Ownership of a data directory.
 *
 * The authority is the operating system, not a clock. The owner binds a listening local socket
 * (`<data dir>/.server.sock`; a named pipe on Windows) at startup and keeps it for the life of the process. The kernel
 * closes it when the process ends in any way (exit, crash, SIGKILL, container stop), and keeps it open while the process
 * is alive even when its event loop is blocked for minutes, when it is SIGSTOPped, or when the virtual machine is
 * paused. Anyone can therefore test "is there a live owner" with a connect: a connection that succeeds, hangs, or fails
 * in any way other than ECONNREFUSED/ENOENT means a live (or not provably dead) owner and the data directory is refused.
 * Only a socket file nobody listens on (ECONNREFUSED), seen on the same kernel, proves a dead owner. No heartbeat and no
 * timeout ever decide that an owner is dead. A unix socket is not tied to a PID or network namespace, so containers
 * sharing a volume on one kernel see each other's owner; the PID of the owner is not used for these locks at all
 * (pid reuse is irrelevant).
 *
 * `.server.lock` stays as the information file (who, where it listens, which socket) and as the whole mechanism for
 * the legacy case where a socket cannot exist (see below). It appears atomically with its full content (temporary
 * file, fsync, hard link) after the socket is bound, and is removed before the socket is closed, so a lock file
 * always has a socket behind it while its owner lives. The owner's socket is the mutex: the data directory is taken
 * by whoever binds it. A dead socket file is reclaimed under an exclusive guard directory (`.server.lock.reclaim`),
 * after re-probing under the guard; the owner closes its socket under the same guard, so a reclaimer never unlinks a
 * newer owner's socket. Never move a successor's lock. A guard left by a crash inside that millisecond window requires an
 * offline operator check (docs/INSTALL.md).
 *
 * Cases decided without a socket, always conservatively:
 * - a lock without a socket (written by a version before 2.1, by an owner whose filesystem cannot hold sockets:
 *   exFAT/FAT32, some network shares, or by a process not allowed to listen on a local socket) is judged by pid only
 *   when it provably comes from this PID namespace of this boot (same host name, same kernel boot, same PID 1 life);
 *   one whose namespace cannot be established (another PID 1 life, a record or a reader without the PID 1 part, a
 *   record without boot id read on Linux, a Linux record read elsewhere) is ACTIVE until an operator removes it once
 *   sure that no server runs. Wall-clock times recorded in the lock never decide (clocks jump);
 * - a lock from another kernel boot is a dead owner only on a local block filesystem (ext4, xfs, btrfs, ...), which one
 *   kernel at a time can mount: on FUSE/virtiofs/9p or any filesystem not known to be local it is ACTIVE, because a
 *   second machine (or virtual machine) with the same host name may be using the directory;
 * - a lock that names a socket nobody here could bind or probe as dead (this process may not listen on local sockets,
 *   or the socket file is missing) is not proof: its owner is probed, and only a refused connection counts;
 * - a lock from another machine, an unreadable one, and any leftover on a network filesystem (NFS, SMB, ...)
 *   are ACTIVE (fail closed): the operator removes them by hand;
 * - where the data-directory path is too long for a socket path, the socket lives in the temp directory
 *   (host-local, keyed by the real path): protection is then limited to processes of one host namespace.
 * Where the filesystem has no hard links the lock file is created with an exclusive open instead.
 */

export const SERVER_LOCK_FILE = '.server.lock'

export type LockInfo = { pid: number; hostname: string; startedAt: string; appVersion: string; bootId?: string; endpoint?: string; port?: number; host?: string }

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
/**
 * Linux: kernel boot id plus the start time of PID 1 of this PID namespace (`<boot id>/<ticks>`). On a host PID 1 is the
 * init system and never changes until reboot; in a container it is the container's first process, so a restarted or
 * recreated container sees the lock of its previous life as stale even when an unrelated process reuses the old pid.
 */
export function currentBootId(read: (path: string) => string = (path) => readFileSync(path, 'utf8')): string | null {
  let kernel: string
  try {
    kernel = read('/proc/sys/kernel/random/boot_id').trim()
  } catch {
    return null
  }
  if (!kernel) return null
  try {
    // Field 22 (starttime) of /proc/1/stat; the command name (field 2) may contain spaces, so count after its ')'.
    const stat = read('/proc/1/stat')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const start = fields[19]
    return start && /^\d+$/.test(start) ? `${kernel}/${start}` : kernel
  } catch {
    return kernel
  }
}

let bootIdSource: () => string | null = () => currentBootId()

/** Tests only: simulate the boot id seen by this process (another container, another boot). */
export function setBootIdSourceForTests(source: (() => string | null) | null): void {
  bootIdSource = source ?? (() => currentBootId())
}

/** Different boots, or (both recorded) different PID-1 lives of the same boot: the owner cannot be running any more. */
export function bootChanged(recorded: string, current: string): boolean {
  const [recordedKernel, recordedInit] = recorded.split('/')
  const [currentKernel, currentInit] = current.split('/')
  if (recordedKernel !== currentKernel) return true
  return recordedInit !== undefined && currentInit !== undefined && recordedInit !== currentInit
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  // Linux: a pid reused by an unrelated program is not a ScattaFrase process.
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
        ...(typeof value.endpoint === 'string' ? { endpoint: value.endpoint } : {}),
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

// ---- The kernel-managed liveness endpoint ----------------------------------------------------------------------

export const SOCKET_FILE = '.server.sock'
/** Interval of the compatibility touch of the lock file (older releases treat 20 s without a touch as stale). */
export const LEGACY_TOUCH_MS = 5_000

/** Longest unix socket path accepted (sun_path is 104 bytes on macOS and 108 on Linux, including the final NUL). */
const MAX_SOCKET_PATH = 100

type Endpoint = { path: string; scope: 'data' | 'local' | 'pipe' }

function realDir(dataDir: string): string {
  try {
    return realpathSync(dataDir)
  } catch {
    return resolve(dataDir)
  }
}

/** Where the owner of `dataDir` listens: the data directory itself (shared by every container on the volume), else a host-local fallback. */
function endpointsFor(dataDir: string): { primary: Endpoint; local: Endpoint } {
  const real = realDir(dataDir)
  const digest = createHash('sha256').update(process.platform === 'win32' ? real.toLowerCase() : real).digest('hex').slice(0, 24)
  const pipe: Endpoint = { path: `\\\\.\\pipe\\scattafrase-lock-${digest}`, scope: 'pipe' }
  if (process.platform === 'win32') return { primary: pipe, local: pipe }
  const dataSocket = join(real, SOCKET_FILE)
  const tmp = join(tmpdir(), `sf-lock-${digest.slice(0, 16)}.sock`)
  const local: Endpoint = { path: Buffer.byteLength(tmp) <= MAX_SOCKET_PATH ? tmp : `/tmp/sf-lock-${digest.slice(0, 16)}.sock`, scope: 'local' }
  return { primary: Buffer.byteLength(dataSocket) <= MAX_SOCKET_PATH ? { path: dataSocket, scope: 'data' } : local, local }
}

export type ProbeResult = 'live' | 'dead' | 'absent' | 'unknown'

const PROBE_SCRIPT = `const s=require('node:net').connect(process.argv[1]);const t=setTimeout(()=>{process.stdout.write('timeout');process.exit(0)},2500);s.on('connect',()=>{process.stdout.write('live');process.exit(0)});s.on('error',(e)=>{clearTimeout(t);process.stdout.write(String(e.code));process.exit(0)})`

/**
 * Is somebody listening on this endpoint? Decided by the kernel through a real connect, made by a short-lived child
 * process (the callers are synchronous). A connection that is accepted by the kernel, even if the owner never
 * accepts it because it is busy or frozen, is "live". Anything but ECONNREFUSED (socket file left by a dead process)
 * and ENOENT (nothing there) is "unknown" and treated as live.
 */
function probeEndpoint(endpoint: Endpoint): ProbeResult {
  if (!existsSync(endpoint.path)) return 'absent'
  const result = spawnSync(process.execPath, ['-e', PROBE_SCRIPT, endpoint.path], { encoding: 'utf8', timeout: 8_000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  if (result.error || result.status !== 0) return 'unknown'
  const out = result.stdout.trim()
  if (out === 'live') return 'live'
  if (out === 'ECONNREFUSED') return 'dead'
  if (out === 'ENOENT') return 'absent'
  return 'unknown'
}

/** Linux filesystem types that are network filesystems (statfs f_type): sockets there are not visible across hosts. */
const NETWORK_FS_TYPES = new Set([0x6969, 0x517b, 0xff534d42, 0xfe534d42, 0x00c36400, 0x5346414f, 0x01021997, 0x73757245, 0x564c])

/** Network volume (NFS, SMB, ...): a dead socket there proves nothing, so nothing is ever reclaimed automatically. */
let networkFsOverride: ((dataDir: string) => boolean) | null = null
export function setNetworkFilesystemForTests(detector: ((dataDir: string) => boolean) | null): void {
  networkFsOverride = detector
}
/**
 * Linux local block filesystems (statfs f_type): mounted read-write by one kernel at a time, so a lock written under
 * another kernel boot there belongs to a kernel that no longer runs on it. Anything else (FUSE, virtiofs, 9p, cluster
 * filesystems, unknown types, other systems) is not proof.
 */
const LOCAL_FS_TYPES = new Set([0xef53, 0x58465342, 0x9123683e, 0x01021994, 0x794c7630, 0x2fc12fc1, 0xf2f52010, 0xca451a4e, 0x52654973, 0x3153464a])
let localFsOverride: ((dataDir: string) => boolean) | null = null
/** Tests only: simulate a filesystem known (or not known) to be local to one kernel. */
export function setLocalFilesystemForTests(detector: ((dataDir: string) => boolean) | null): void {
  localFsOverride = detector
}
function onLocalBlockFilesystem(dataDir: string): boolean {
  if (localFsOverride) return localFsOverride(dataDir)
  if (process.platform !== 'linux') return false
  try {
    return LOCAL_FS_TYPES.has(Number(statfsSync(dataDir).type))
  } catch {
    return false
  }
}

function onNetworkFilesystem(dataDir: string): boolean {
  if (networkFsOverride) return networkFsOverride(dataDir)
  if (process.platform === 'win32') return dataDir.startsWith('\\\\')
  if (process.platform !== 'linux') return false
  try {
    return NETWORK_FS_TYPES.has(Number(statfsSync(dataDir).type))
  } catch {
    return false
  }
}

type Held = { release: () => void; server: Server }
/** Endpoints this process listens on, by path. */
const heldEndpoints = new Map<string, Held>()
/** Lock contents written, and not yet released, by this process (legacy same-pid check). */
const held = new Set<string>()

type ListenResult = { server: Server } | { code: string }

/** Binds and listens synchronously (a pipe or unix path is bound inside listen()); `server.listening` tells the outcome. */
function listenSync(endpoint: Endpoint): ListenResult {
  const server = createServer((socket) => {
    socket.on('error', () => undefined)
    socket.destroy()
  })
  let failure: string | undefined
  server.on('error', (error) => {
    failure = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN'
  })
  server.unref()
  try {
    server.listen(endpoint.path)
  } catch (error) {
    return { code: (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN' }
  }
  if (server.listening) return { server }
  try {
    server.close()
  } catch {
    // Never opened.
  }
  // The error event is delivered on the next tick; on a pipe path the only distinguishable cases are "exists" or not.
  return { code: failure ?? (existsSync(endpoint.path) ? 'EADDRINUSE' : 'EUNKNOWN') }
}

/**
 * Did the owner of `info` run under this kernel boot? `true`: same kernel; `'rebooted'`: provably an earlier boot of a
 * kernel that alone can mount this (local) filesystem; `false`: not provable (another machine may be running it).
 */
function sameKernel(info: LockInfo, bootId: string | null, dataDir: string): boolean | 'rebooted' {
  if (bootId && info.bootId) {
    if (bootId.split('/')[0] === info.bootId.split('/')[0]) return true
    return info.hostname === hostname() && onLocalBlockFilesystem(dataDir) ? 'rebooted' : false
  }
  // A record from Linux read elsewhere, or the reverse: another kernel by definition.
  if (bootId || info.bootId) return false
  return info.hostname === hostname()
}

/**
 * Decides a lock file whose socket (if any) is not live. Never uses a clock to call an owner dead.
 * `silent` is the endpoint this caller has just proven silent (bound it, or probed it refused), or null.
 */
function judgeWithoutListener(info: LockInfo | null, dataDir: string, silent: Endpoint | null, probeOther: (endpoint: Endpoint) => ProbeResult): 'stale' | 'active' {
  if (!info) return 'active'
  if (onNetworkFilesystem(dataDir)) return 'active'
  if (info.endpoint) {
    const { primary, local } = endpointsFor(dataDir)
    if (primary.scope === 'local' || info.endpoint !== primary.path) {
      // Host-local socket (long path or a filesystem without sockets): another container or host sharing this
      // directory has its own /tmp, so a silent socket here proves nothing about it. Judge it like a lock
      // without a socket: other hostname or PID namespace = active, same namespace = only a dead pid is stale.
      if (info.endpoint === local.path && info.endpoint !== silent?.path) {
        const other = probeOther(local)
        if (other === 'live' || other === 'unknown') return 'active'
      }
      return legacyState(info, dataDir)
    }
    // Socket-era lock in the data directory: its owner is dead only if its socket is provably silent on this kernel.
    if (info.endpoint !== silent?.path) {
      const probe = probeOther(primary)
      if (probe === 'live' || probe === 'unknown') return 'active'
      // No socket file at all: nothing proves the owner dead (removed by hand, or never visible here); judge by pid.
      if (probe === 'absent') return legacyState(info, dataDir)
    }
    const kernel = sameKernel(info, bootIdSource(), dataDir)
    return kernel === false ? 'active' : 'stale'
  }
  return legacyState(info, dataDir)
}

/**
 * Lock files written without a socket (before 2.1, on a filesystem that cannot hold sockets, or by a process that may
 * not listen). The pid decides only inside the PID namespace that provably wrote the lock.
 */
function legacyState(info: LockInfo, dataDir: string): 'stale' | 'active' {
  if (info.hostname !== hostname()) return 'active'
  const bootId = bootIdSource()
  if (bootId || info.bootId) {
    // Linux on one side at least: the namespace must be established from both records.
    if (!bootId || !info.bootId) return 'active'
    const [recordedKernel, recordedInit] = info.bootId.split('/')
    const [currentKernel, currentInit] = bootId.split('/')
    if (recordedKernel !== currentKernel) return onLocalBlockFilesystem(dataDir) ? 'stale' : 'active'
    // Same kernel: another PID 1 life (a sibling or former container), or a namespace that cannot be told apart.
    if (recordedInit === undefined || currentInit === undefined || recordedInit !== currentInit) return 'active'
  }
  if (info.pid === process.pid) return 'stale' // callers check `held` first
  return alive(info.pid) ? 'active' : 'stale'
}

/** Who owns the data directory right now. */
export function inspectServerLock(dataDir: string): LockState {
  const path = join(dataDir, SERVER_LOCK_FILE)
  const { primary, local } = endpointsFor(dataDir)
  const raw = existsSync(path) ? readRaw(path) : undefined
  // Present but unreadable (permissions, a directory): active, fail closed.
  if (raw === null) return { state: 'active', info: null }
  const info = raw === undefined ? null : parseLock(raw)
  const candidates = [primary, ...(info?.endpoint === local.path && local.path !== primary.path ? [local] : [])]
  for (const candidate of candidates) {
    if (heldEndpoints.has(candidate.path)) return { state: 'active', info }
    const probe = probeEndpoint(candidate)
    if (probe === 'live' || probe === 'unknown') return { state: 'active', info }
  }
  if (raw === undefined) return { state: 'free' }
  if (info && info.pid === process.pid && !info.endpoint && held.has(raw)) return { state: 'active', info }
  const verdict = judgeWithoutListener(info, dataDir, null, probeEndpoint)
  return verdict === 'stale' && info ? { state: 'stale', info } : { state: 'active', info }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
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

const TAKEN = 'Un altro server ScattaFrase ha preso questa directory dati nello stesso momento.'

function activeError(info: LockInfo | null): ServerLockError {
  return new ServerLockError(`Un altro server ScattaFrase sta usando questa directory dati${info ? ` (pid ${info.pid} su ${info.hostname})` : ''}.`, info)
}

function readInfo(path: string): LockInfo | null {
  const raw = readRaw(path)
  return raw === null ? null : parseLock(raw)
}

/** Takes ownership for this process; returns the release function. */
export function acquireServerLock(dataDir: string, appVersion: string, options: AcquireOptions = {}): () => void {
  const path = join(dataDir, SERVER_LOCK_FILE)
  const guard = path + '.reclaim'
  const { primary, local } = endpointsFor(dataDir)
  const link = options.link ?? linkSync

  const inProcess = heldEndpoints.get(primary.path) ?? heldEndpoints.get(local.path)
  if (inProcess) {
    if (options.takeOverSameProcess !== true) throw activeError(readInfo(path))
    inProcess.release()
  }

  // 1. Take the kernel-managed mutex: bind the listening endpoint.
  let endpoint: Endpoint | null = primary
  let listener: Server | null = null
  /** A socket file was found at our endpoint and proven dead (connection refused) before we bound it. */
  let deadSocketReplaced = false
  for (let attempt = 0; attempt < 3 && listener === null && endpoint !== null; attempt++) {
    const result = listenSync(endpoint)
    if ('server' in result) {
      listener = result.server
      break
    }
    if (result.code === 'EADDRINUSE') {
      const probe = probeEndpoint(endpoint)
      const info = readInfo(path)
      if (probe === 'live' || probe === 'unknown') throw activeError(info)
      const raw = readRaw(path)
      // A socket file nobody listens on: dead owner, if it is provably on this kernel and the volume is local.
      if (onNetworkFilesystem(dataDir) || (raw !== null && judgeWithoutListener(info, dataDir, endpoint, probeEndpoint) !== 'stale')) throw activeError(info)
      try {
        mkdirSync(guard, { mode: 0o700 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ServerLockError(TAKEN, info)
        throw error
      }
      try {
        const again = probeEndpoint(endpoint)
        if (again === 'live' || again === 'unknown') throw activeError(info)
        if (again === 'dead') {
          removeQuietly(endpoint.path)
          deadSocketReplaced = true
        }
      } finally {
        rmdirSync(guard)
      }
      continue
    }
    // The filesystem cannot hold a socket here (FAT, SMB, some bind mounts): host-local endpoint, else the lock file alone.
    endpoint = endpoint.scope === 'data' ? local : null
  }
  if (listener === null && endpoint !== null) throw new ServerLockError(TAKEN, readInfo(path))
  if (listener) {
    // Another process may sit on the fallback endpoint of this directory while we got the primary one, or the reverse.
    for (const other of [primary, local]) {
      if (other.path === endpoint?.path) continue
      const probe = probeEndpoint(other)
      if (probe === 'live' || probe === 'unknown') {
        listener.close()
        throw activeError(readInfo(path))
      }
    }
  }
  const closeListener = () => {
    if (!listener) return
    // The guard keeps a reclaimer from observing our closed-but-not-yet-unlinked socket as a dead owner's.
    let guarded = false
    for (let attempt = 0; attempt < 20 && !guarded; attempt++) {
      try {
        mkdirSync(guard, { mode: 0o700 })
        guarded = true
      } catch {
        sleepSync(50)
      }
    }
    try {
      listener.close()
    } finally {
      if (guarded) {
        try {
          rmdirSync(guard)
        } catch {
          // Gone.
        }
      }
    }
  }

  const bootId = bootIdSource()
  const info: LockInfo = {
    pid: process.pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
    appVersion,
    ...(bootId ? { bootId } : {}),
    ...(endpoint ? { endpoint: endpoint.path } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.host !== undefined ? { host: options.host } : {})
  }
  // The nonce tells this owner apart from any other lock content, also from this process.
  const written = `${JSON.stringify({ ...info, nonce: randomBytes(8).toString('hex') })}\n`

  // 2. We own the mutex. Replace a previous owner's information file; refuse a live owner that has no socket (legacy / file-only).
  try {
    let acquired = false
    for (let attempt = 0; attempt < 3 && !acquired; attempt++) {
      if (createExclusive(path, written, link)) {
        acquired = true
        break
      }
      const raw = readRaw(path)
      if (raw === null) continue
      const previous = parseLock(raw)
      if (previous && previous.pid === process.pid && previous.hostname === hostname() && held.has(raw) && options.takeOverSameProcess !== true) throw activeError(previous)
      // Only a socket inside the shared data directory (or a machine-wide named pipe) proves the previous owner dead:
      // a host-local fallback socket is private to this container/host, and a network filesystem is never trusted.
      const sameSocketEra = previous?.endpoint !== undefined && previous.endpoint === endpoint?.path && endpoint.scope !== 'local' && !onNetworkFilesystem(dataDir)
      // We hold the socket the previous owner advertised. It proves that owner dead only if its socket file was still
      // there and refused connections: a crash leaves the file, a clean stop removes the lock first. Bound at the first
      // try, the file had been removed by someone while its owner may still listen on it: judge by pid instead.
      const sameProcessTakeOver = previous !== null && previous.pid === process.pid && previous.hostname === hostname() && options.takeOverSameProcess === true
      const verdict = sameProcessTakeOver || (sameSocketEra && deadSocketReplaced && previous !== null && sameKernel(previous, bootIdSource(), dataDir) !== false) ? 'stale' : sameSocketEra && previous && !deadSocketReplaced ? legacyState(previous, dataDir) : sameSocketEra ? 'active' : judgeWithoutListener(previous, dataDir, listener ? endpoint : null, probeEndpoint)
      if (verdict !== 'stale') throw activeError(previous)
      try {
        mkdirSync(guard, { mode: 0o700 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ServerLockError(TAKEN, previous)
        throw error
      }
      try {
        if (readRaw(path) !== raw) throw new ServerLockError(TAKEN, previous)
        unlinkSync(path)
        acquired = createExclusive(path, written, link)
      } finally {
        rmdirSync(guard)
      }
    }
    if (!acquired) throw new ServerLockError(TAKEN, null)
  } catch (error) {
    closeListener()
    throw error
  }
  held.add(written)

  // Compatibility only: releases up to 2.0.0-rc.2 (and the earlier test builds of 2.1) judge a sibling container's lock by its modification time
  // (stale after 20 s without a touch). Keep touching it so a mixed or downgraded deployment does not take over a live
  // owner. This version never reads the timestamp: liveness is the socket.
  const touch = setInterval(() => {
    try {
      if (readFileSync(path, 'utf8') === written) utimesSync(path, new Date(), new Date())
    } catch {
      // The file is checked again on the next tick; a missing file is never recreated here.
    }
  }, LEGACY_TOUCH_MS)
  touch.unref()

  let released = false
  const release = () => {
    if (released) return
    released = true
    clearInterval(touch)
    held.delete(written)
    if (endpoint && heldEndpoints.get(endpoint.path)?.release === release) heldEndpoints.delete(endpoint.path)
    // Order matters: the information file goes first, the socket last, so a lock file never outlives its socket.
    try {
      if (readFileSync(path, 'utf8') === written) unlinkSync(path)
    } catch {
      // Already gone.
    }
    closeListener()
  }
  if (endpoint && listener) heldEndpoints.set(endpoint.path, { release, server: listener })
  return release
}
