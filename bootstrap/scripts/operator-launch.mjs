// Pure decision logic of the operator CLI (start, install health check, npm
// invocation). Node.js builtins only and no side effects, so it can run before
// `npm ci` and is unit tested (tests/unit/operator-launch.test.ts).
import { dirname, join } from 'node:path'

/** True for a bind address that only this computer can reach. */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const value = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return value === 'localhost' || value === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
}

const WILDCARD_HOSTS = new Set(['', '0.0.0.0', '::', '::0'])

/** Where this computer can probe the server it started (a wildcard bind answers on loopback). */
export function probeBase(host, port) {
  const value = (host ?? '').trim().replace(/^\[|\]$/g, '')
  const name = WILDCARD_HOSTS.has(value) ? '127.0.0.1' : value
  return `http://${name.includes(':') ? `[${name}]` : name}:${port}`
}

/**
 * Addresses to print once the server is ready, coherent with the bind address:
 * a loopback HOST gets loopback URLs only (never a LAN address that nothing
 * listens on); a specific non-loopback HOST prints that address; otherwise the
 * first LAN IPv4 (or localhost when there is none). `lan` tells whether the URLs
 * are reachable by other devices.
 * @param {{ host?: string, port: number, lanIp?: string }} input
 */
export function launchAddresses({ host, port, lanIp }) {
  const bind = (host ?? '').trim().replace(/^\[|\]$/g, '')
  const url = (name) => `http://${name.includes(':') ? `[${name}]` : name}:${port}`
  let base
  let mode
  let editorBase = url('localhost')
  if (isLoopbackHost(bind)) {
    base = url(bind.toLowerCase() === 'localhost' ? 'localhost' : bind)
    editorBase = base
    mode = 'loopback'
  } else if (bind !== '' && !WILDCARD_HOSTS.has(bind)) {
    base = url(bind)
    mode = 'specific'
  } else {
    base = url(lanIp ?? 'localhost')
    mode = lanIp ? 'lan' : 'nolan'
  }
  return { host: `${base}/host`, board: `${base}/board`, join: `${base}/join`, editor: `${editorBase}/contenuti`, mode, lan: mode === 'lan' || mode === 'specific' }
}

/** Lock removal after the temporary verification server (Windows only: it cannot be stopped in an orderly way). Only the dead child's own stale lock. */
export function ownStaleLockRemovable({ platform, lock, childPid }) {
  return platform === 'win32' && Number.isInteger(childPid) && lock?.state === 'stale' && lock.info?.pid === childPid
}

export const VERIFICATION_LOCK_MESSAGE = 'Il server di verifica non ha rilasciato la directory dati alla chiusura.'

/**
 * Outcome of the data directory lock after the temporary verification server has stopped. Removal happens only
 * on Windows, only for a stale lock carrying the dead child's pid, and the decision is taken again right before
 * the removal; every other state that is not "free" (live foreign lock, stale foreign lock, pid reused by a live
 * process, unreadable lock) is left untouched and reported as not released (the install fails with exit code 1).
 * @param {{ platform: string, childPid: number, inspect: () => any, remove: () => void }} input
 * @returns {{ released: boolean, removed: boolean, state: string }}
 */
export function settleVerificationLock({ platform, childPid, inspect, remove }) {
  let lock = inspect()
  let removed = false
  if (ownStaleLockRemovable({ platform, lock, childPid })) {
    if (ownStaleLockRemovable({ platform, lock: inspect(), childPid })) {
      remove()
      removed = true
    }
    lock = inspect()
  }
  return { released: lock.state === 'free', removed, state: lock.state }
}

/**
 * Readiness of a started server: its health answers, the data directory lock
 * names this very child (a server already listening on the port, not ours,
 * cannot pass for it) and the child is still alive.
 */
export function serverReady({ health, lock, childPid, childAlive, latestSchema, version }) {
  if (!childAlive || health === null || health === undefined) return false
  if (health.status !== 200 || health.body?.ok !== true) return false
  if (version !== undefined && health.body.version !== version) return false
  if (latestSchema !== undefined && health.body.schemaVersion !== latestSchema) return false
  return lock?.state === 'active' && lock.info?.pid === childPid
}

/**
 * How to run npm. Windows: node + npm-cli.js next to the Node.js binary (or
 * from npm_execpath); if neither exists it throws, because npm.cmd cannot be
 * spawned without a shell and no shell is ever started from environment-derived
 * paths. No `shell: true`, so no DEP0190 warning. Elsewhere: npm.
 * @param {{ platform: string, execPath: string, env: Record<string,string|undefined>, exists: (path: string) => boolean }} input
 */
export function npmInvocation({ platform, execPath, env, exists }) {
  return (args) => {
    if (platform !== 'win32') return { command: 'npm', args }
    const candidates = [env.npm_execpath, join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    for (const candidate of candidates) {
      if (candidate && /npm-cli\.c?js$/i.test(candidate) && exists(candidate)) return { command: execPath, args: [candidate, ...args] }
    }
    throw new Error('npm non trovato accanto a Node.js (node_modules\\npm\\bin\\npm-cli.js): reinstallare Node.js 24 LTS dal sito ufficiale.')
  }
}
