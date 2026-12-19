import { createHash, timingSafeEqual } from 'node:crypto'
import type { Clock } from '../../../shared/clock.ts'
import type { EditorAccess } from '../../../shared/content/editor.ts'
import { createSessionToken, hashSessionToken, isWellFormedSessionToken } from '../lobby/tokens.ts'
import { isLoopbackHostname, type NetworkInterfaces } from '../lobby/public-url.ts'

/**
 * Content editor authorization boundary.
 *
 * Independent of the game sessions: Host, Player and Board credentials are
 * never read here.
 * - `SCATTAFRASE_EDITOR_PASSWORD` configured: every access needs a dedicated
 *   editor session, obtained with the password (timing-safe comparison of
 *   SHA-256 digests; the password is never stored, logged or echoed).
 *   Sessions are opaque 256-bit tokens in an HttpOnly cookie; only their
 *   SHA-256 hash is kept, in memory: they expire after 2 hours without use or
 *   12 hours in all, end with `ESCI`, and never survive a restart.
 * - Not configured: only requests originating from the server machine
 *   (loopback, or one of its own interface addresses) are served; every LAN
 *   request is refused.
 * Anything unexpected fails closed.
 */

export const EDITOR_SESSION_COOKIE = 'sf_editor_session'
export const EDITOR_SESSION_IDLE_MS = 2 * 60 * 60 * 1000
export const EDITOR_SESSION_MAX_MS = 12 * 60 * 60 * 1000
export const MAX_EDITOR_SESSIONS = 32

export type EditorAuth = {
  readonly passwordConfigured: boolean
  /** Access level of a request (remote address + editor session cookie). */
  access(ip: string, token: string | undefined): EditorAccess
  /** A new session token for a correct password, null otherwise (or without a configured password). */
  login(password: string): string | null
  /** Ends the session of this token (no effect for an unknown token). */
  logout(token: string | undefined): void
  /** Number of live sessions (tests). */
  sessionCount(): number
}

type Session = { createdAt: number; lastSeenAt: number }

/** Strips the IPv4-mapped IPv6 prefix (`::ffff:127.0.0.1`). */
export function normalizeAddress(ip: string): string {
  const lower = ip.trim().toLowerCase()
  return lower.startsWith('::ffff:') && lower.includes('.') ? lower.slice('::ffff:'.length) : lower
}

/** True when the request comes from the server machine itself. */
export function isServerMachineAddress(ip: string, interfaces: NetworkInterfaces): boolean {
  const address = normalizeAddress(ip)
  if (address === '' || address === 'unknown') return false
  if (isLoopbackHostname(address)) return true
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (normalizeAddress(entry.address) === address) return true
    }
  }
  return false
}

export function createEditorAuth(options: { passwordDigest: string | null; clock: Clock; interfaces: () => NetworkInterfaces }): EditorAuth {
  const expected = options.passwordDigest && /^[0-9a-f]{64}$/.test(options.passwordDigest) ? Buffer.from(options.passwordDigest, 'hex') : null
  const sessions = new Map<string, Session>()

  const sweep = (now: number): void => {
    for (const [hash, session] of sessions) {
      if (now - session.lastSeenAt > EDITOR_SESSION_IDLE_MS || now - session.createdAt > EDITOR_SESSION_MAX_MS) sessions.delete(hash)
    }
  }

  const validSession = (token: string | undefined, now: number): boolean => {
    if (!isWellFormedSessionToken(token)) return false
    sweep(now)
    const session = sessions.get(hashSessionToken(token))
    if (!session) return false
    session.lastSeenAt = now
    return true
  }

  return {
    passwordConfigured: expected !== null,
    access(ip, token) {
      if (expected) return validSession(token, options.clock.now()) ? 'unlocked' : 'locked'
      try {
        return isServerMachineAddress(ip, options.interfaces()) ? 'open' : 'local_only'
      } catch {
        return 'local_only'
      }
    },
    login(password) {
      if (!expected) return null
      const candidate = createHash('sha256').update(password, 'utf8').digest()
      if (!timingSafeEqual(candidate, expected)) return null
      const now = options.clock.now()
      sweep(now)
      // Bounded memory: the oldest session gives way to the new one.
      while (sessions.size >= MAX_EDITOR_SESSIONS) {
        const oldest = [...sessions.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt)[0]
        if (!oldest) break
        sessions.delete(oldest[0])
      }
      const token = createSessionToken()
      sessions.set(hashSessionToken(token), { createdAt: now, lastSeenAt: now })
      return token
    },
    logout(token) {
      if (isWellFormedSessionToken(token)) sessions.delete(hashSessionToken(token))
    },
    sessionCount: () => sessions.size
  }
}
