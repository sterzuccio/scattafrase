import { describe, expect, it } from 'vitest'
import { canBuyVowel, nextActiveIndex, normalizeUsername } from '../../shared/game-rules'

describe('canBuyVowel', () => {
  it('requires enough round score', () => {
    expect(canBuyVowel(499, 500)).toBe(false)
    expect(canBuyVowel(500, 500)).toBe(true)
  })
  it('allows free vowel without balance', () => {
    expect(canBuyVowel(0, 500, true)).toBe(true)
  })
})

describe('normalizeUsername', () => {
  it('trims and normalizes case', () => {
    expect(normalizeUsername(' Marco ')).toBe('marco')
  })
})

describe('nextActiveIndex', () => {
  it('wraps and skips inactive players', () => {
    expect(nextActiveIndex(0, [true, false, true])).toBe(2)
    expect(nextActiveIndex(2, [true, false, true])).toBe(0)
  })
})
