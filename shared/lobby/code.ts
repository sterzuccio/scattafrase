/**
 * Public lobby code.
 *
 * 6 uppercase alphanumeric characters from an explicit alphabet without the
 * ambiguous characters 0 O 1 I L. The code identifies a lobby for Board, QR
 * and URLs; it is not an authentication secret.
 */

export const LOBBY_CODE_LENGTH = 6

/** A–Z without I, L, O and 2–9: 31 symbols, 31^6 ≈ 8.9 × 10^8 codes. */
export const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const LOBBY_CODE_AMBIGUOUS = '0O1IL'

const LOBBY_CODE_PATTERN = new RegExp(`^[${LOBBY_CODE_ALPHABET}]{${LOBBY_CODE_LENGTH}}$`)

/** Fills a buffer with uniformly random bytes (server: node:crypto randomFillSync). */
export type RandomBytes = (size: number) => Uint8Array

/** Largest multiple of the alphabet size below 256: rejection sampling avoids modulo bias. */
const REJECTION_LIMIT = 256 - (256 % LOBBY_CODE_ALPHABET.length)

export function generateLobbyCode(randomBytes: RandomBytes): string {
  let code = ''
  while (code.length < LOBBY_CODE_LENGTH) {
    for (const byte of randomBytes(LOBBY_CODE_LENGTH * 2)) {
      if (byte >= REJECTION_LIMIT) continue
      code += LOBBY_CODE_ALPHABET[byte % LOBBY_CODE_ALPHABET.length]
      if (code.length === LOBBY_CODE_LENGTH) break
    }
  }
  return code
}

/** Accepts user input such as ` ab-c d2 3 ` and returns the canonical form, or null. */
export function normalizeLobbyCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const candidate = input.replace(/[\s-]/g, '').toUpperCase()
  return LOBBY_CODE_PATTERN.test(candidate) ? candidate : null
}

export function isLobbyCode(value: unknown): value is string {
  return typeof value === 'string' && LOBBY_CODE_PATTERN.test(value)
}
