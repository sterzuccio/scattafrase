import { describe, expect, it } from 'vitest'
import {
  LOBBY_CODE_ALPHABET,
  LOBBY_CODE_AMBIGUOUS,
  LOBBY_CODE_LENGTH,
  generateLobbyCode,
  isLobbyCode,
  normalizeLobbyCode,
  type RandomBytes
} from '../../shared/lobby/code'
import { cryptoRandomBytes } from '../../server/lib/lobby/tokens'

/** Deterministic byte source: replays the given bytes cyclically. */
function bytes(values: number[]): RandomBytes {
  let index = 0
  return (size) => Uint8Array.from({ length: size }, () => values[index++ % values.length] as number)
}

describe('lobby code alphabet', () => {
  it('is uppercase alphanumeric, without ambiguous characters or duplicates', () => {
    expect(LOBBY_CODE_ALPHABET).toMatch(/^[A-Z0-9]+$/)
    for (const character of LOBBY_CODE_AMBIGUOUS) expect(LOBBY_CODE_ALPHABET).not.toContain(character)
    expect(new Set(LOBBY_CODE_ALPHABET).size).toBe(LOBBY_CODE_ALPHABET.length)
    expect(LOBBY_CODE_ALPHABET).toBe('ABCDEFGHJKMNPQRSTUVWXYZ23456789')
    expect(LOBBY_CODE_LENGTH).toBe(6)
  })
})

describe('generateLobbyCode', () => {
  it('maps bytes onto the alphabet deterministically', () => {
    expect(generateLobbyCode(bytes([0, 1, 2, 3, 4, 30]))).toBe('ABCDE9')
    expect(generateLobbyCode(bytes([31, 32, 62]))).toBe('ABAABA')
  })

  it('rejects bytes that would bias the distribution', () => {
    // 248..255 are discarded (256 % 31 = 8), so the code continues with later bytes.
    expect(generateLobbyCode(bytes([255, 248, 0, 250, 1, 2, 3, 4, 5]))).toBe('ABCDEF')
  })

  it('produces valid codes from the server CSPRNG', () => {
    const codes = new Set<string>()
    for (let i = 0; i < 2000; i++) {
      const code = generateLobbyCode(cryptoRandomBytes)
      expect(isLobbyCode(code)).toBe(true)
      codes.add(code)
    }
    // 31^6 possible codes: collisions among 2000 samples are practically impossible.
    expect(codes.size).toBeGreaterThan(1990)
  })

  it('uses every alphabet symbol over a large sample', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 500; i++) for (const character of generateLobbyCode(cryptoRandomBytes)) seen.add(character)
    expect([...seen].sort().join('')).toBe([...LOBBY_CODE_ALPHABET].sort().join(''))
  })
})

describe('normalizeLobbyCode', () => {
  it.each([
    ['abcdef', 'ABCDEF'],
    [' ab-cd ef ', 'ABCDEF'],
    ['234567', '234567']
  ])('accepts %j', (input, expected) => {
    expect(normalizeLobbyCode(input)).toBe(expected)
  })

  it.each([['ABCDE'], ['ABCDEFG'], ['ABCDE0'], ['ABCDEO'], ['ABCDE1'], ['ABCDEI'], ['ABCDEL'], ['ABC DE!'], [''], [42], [null]])(
    'rejects %j',
    (input) => {
      expect(normalizeLobbyCode(input)).toBeNull()
    }
  )

  it('isLobbyCode only accepts canonical form', () => {
    expect(isLobbyCode('ABCDEF')).toBe(true)
    expect(isLobbyCode('abcdef')).toBe(false)
  })
})
