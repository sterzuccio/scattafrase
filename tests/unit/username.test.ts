import { describe, expect, it } from 'vitest'
import { normalizeUsername } from '../../shared/game-rules'
import { graphemeLength, usernameIssueMessage, usernameKey, validateUsername } from '../../shared/lobby/username'

describe('validateUsername', () => {
  it.each([
    ['Mario', 'Mario'],
    ['  Mario  ', 'Mario'],
    ['Super   Mario', 'Super Mario'],
    ['Zoë', 'Zoë'],
    ['Zoë', 'Zoë'], // decomposed input is stored NFC
    ['李小龙', '李小龙'],
    ['Ana 🎉', 'Ana 🎉'],
    ['👍🏽👍🏽', '👍🏽👍🏽'],
    ['Ab', 'Ab'],
    ['A'.repeat(20), 'A'.repeat(20)],
    ["D'Angelo-2", "D'Angelo-2"]
  ])('accepts %j as %j', (input, expected) => {
    expect(validateUsername(input)).toEqual({ ok: true, username: expected, key: usernameKey(expected) })
  })

  it.each([
    ['', 'empty'],
    ['    ', 'empty'],
    ['\t\n', 'empty'],
    ['A', 'too_short'],
    [' A ', 'too_short'],
    ['A'.repeat(21), 'too_long'],
    ['x'.repeat(201), 'too_long'],
    ['Ma\u0000rio', 'invalid_characters'],
    ['Ma\u0007rio', 'invalid_characters'],
    ['Mario\u202E', 'invalid_characters'], // bidi override
    ['Ma\u200Brio', 'invalid_characters'], // zero-width space
    ['<b>Mario</b>', 'invalid_characters'],
    ['Mario\uE000', 'invalid_characters'], // private use
    ['Mario\uD800', 'invalid_characters'], // lone surrogate
    ['--', 'no_visible_characters'],
    ['!?', 'no_visible_characters']
  ])('rejects %j (%s)', (input, issue) => {
    expect(validateUsername(input)).toEqual({ ok: false, issue })
  })

  it('rejects non-string input', () => {
    expect(validateUsername(42)).toEqual({ ok: false, issue: 'empty' })
    expect(validateUsername(undefined)).toEqual({ ok: false, issue: 'empty' })
  })

  it('counts user-perceived characters (grapheme clusters)', () => {
    expect(graphemeLength('👩\u200D👩\u200D👧')).toBe(1)
    expect(validateUsername('👩\u200D👩\u200D👧'.repeat(20)).ok).toBe(true)
    expect(validateUsername('👩\u200D👩\u200D👧'.repeat(21))).toEqual({ ok: false, issue: 'too_long' })
  })

  it('has a user-facing message for every issue', () => {
    for (const issue of ['empty', 'too_short', 'too_long', 'invalid_characters', 'no_visible_characters'] as const) {
      expect(usernameIssueMessage(issue)).toMatch(/\S/)
    }
  })
})

describe('usernameKey (case-insensitive uniqueness)', () => {
  it('treats case, width and spacing variants as the same name', () => {
    expect(usernameKey('Mario')).toBe(usernameKey('mario'))
    expect(usernameKey('MARIO')).toBe(usernameKey('mArIo'))
    expect(usernameKey('Ｍａｒｉｏ')).toBe(usernameKey('mario')) // full-width (NFKC)
    expect(usernameKey('Super  Mario ')).toBe(usernameKey('super mario'))
    expect(usernameKey('Zoë')).toBe(usernameKey('ZOË'))
  })

  it('keeps different names different', () => {
    expect(usernameKey('Mario')).not.toBe(usernameKey('Maria'))
  })

  it('is what the starter helper normalizeUsername delegates to', () => {
    expect(normalizeUsername(' Marco ')).toBe('marco')
    expect(normalizeUsername('Ｍａｒｃｏ')).toBe(usernameKey('marco'))
  })
})
