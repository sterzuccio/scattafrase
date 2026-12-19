/**
 * Session cookies. Host and Player use distinct names so one browser can hold
 * both roles (for example the owner testing on one machine).
 *
 * Attributes: HttpOnly (never readable by page scripts), SameSite=Lax (sent on
 * top-level navigation from a QR/link, not on cross-site subrequests), Path=/,
 * persistent Max-Age so sessions survive browser and machine restarts.
 * Secure is set only when the request itself is HTTPS: LAN play is usually
 * plain HTTP and a Secure cookie would never be sent back there.
 */

export const PAIR_COOKIE = 'wg_pairing'
export const HOST_SESSION_COOKIE = 'wg_host_session'
export const PLAYER_SESSION_COOKIE = 'wg_player_session'
export const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export type SessionCookieOptions = {
  httpOnly: true
  sameSite: 'lax'
  path: '/'
  maxAge: number
  secure: boolean
}

export function sessionCookieOptions(protocol: 'http' | 'https'): SessionCookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_COOKIE_MAX_AGE_SECONDS, secure: protocol === 'https' }
}

/** Reads one cookie from a raw Cookie header (Socket.IO handshake). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator === -1) continue
    if (part.slice(0, separator).trim() !== name) continue
    const value = part.slice(separator + 1).trim()
    try {
      return decodeURIComponent(value)
    } catch {
      return undefined
    }
  }
  return undefined
}
