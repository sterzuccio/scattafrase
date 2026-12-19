import { createHash, randomBytes, randomUUID } from 'node:crypto'

/**
 * Opaque session tokens (Host and Player).
 *
 * 256-bit values from the platform CSPRNG, sent only in HttpOnly cookies.
 * The database stores only their SHA-256 hash (looked up through a UNIQUE
 * index): a leaked database cannot be replayed as a session, and the hash
 * does not depend on NUXT_SESSION_SECRET, so sessions survive restarts even
 * when a development secret is ephemeral. Brute force against a 256-bit
 * random value is infeasible, so no slow hash or pepper is needed.
 */

export const SESSION_TOKEN_BYTES = 32
/** base64url of 32 bytes, without padding. */
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export function createSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
}

export function isWellFormedSessionToken(value: unknown): value is string {
  return typeof value === 'string' && SESSION_TOKEN_PATTERN.test(value)
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Opaque row identifiers (games, players, sessions). */
export function newId(): string {
  return randomUUID()
}

/** CSPRNG bytes for the lobby code generator (never the game RandomSource). */
export function cryptoRandomBytes(size: number): Uint8Array {
  return randomBytes(size)
}
