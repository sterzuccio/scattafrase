/**
 * Username rules ("Username").
 *
 * Deterministic pipeline, shared by join and Host rename:
 * 1. Unicode NFC normalization;
 * 2. every whitespace run becomes a single space, then trim;
 * 3. rejection (never silent removal) of control/format characters
 *    (except ZWJ and emoji tags used by emoji sequences), unassigned,
 *    private-use or lone surrogate code points, and `<` `>`;
 * 4. length 2–20 user-perceived characters (grapheme clusters);
 * 5. at least one letter, digit or emoji.
 *
 * The display name is stored as sanitized; uniqueness uses `usernameKey`
 * (NFKC + collapsed spaces + it-IT lowercase), so `Mario` and `mario` cannot
 * coexist in a game.
 * The database UNIQUE(game_id, username_norm) remains the last line of defense.
 */

export const USERNAME_MIN_LENGTH = 2
export const USERNAME_MAX_LENGTH = 20
/** Raw input cap checked before any processing. */
export const USERNAME_MAX_INPUT_LENGTH = 200

export type UsernameIssue = 'empty' | 'too_short' | 'too_long' | 'invalid_characters' | 'no_visible_characters'

export type UsernameResult = { ok: true; username: string; key: string } | { ok: false; issue: UsernameIssue }

const WHITESPACE_RUN = /\s+/gu
const ZWJ = '\u200D'
const FORBIDDEN_MARKUP = /[<>]/u
const FORBIDDEN_CATEGORY = /[\p{Cc}\p{Cn}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u
const FORMAT_CHARACTER = /\p{Cf}/gu
const EMOJI_TAG = /^[\u{E0020}-\u{E007F}]$/u
const VISIBLE = /[\p{L}\p{N}\p{Extended_Pictographic}]/u

const segmenter = new Intl.Segmenter('it', { granularity: 'grapheme' })

export function graphemeLength(value: string): number {
  return Array.from(segmenter.segment(value)).length
}

function collapseWhitespace(value: string): string {
  return value.replace(WHITESPACE_RUN, ' ').trim()
}

function hasForbiddenCharacters(value: string): boolean {
  if (FORBIDDEN_MARKUP.test(value) || FORBIDDEN_CATEGORY.test(value)) return true
  for (const match of value.matchAll(FORMAT_CHARACTER)) {
    const char = match[0]
    if (char !== ZWJ && !EMOJI_TAG.test(char)) return true
  }
  return false
}

/** Uniqueness key: NFKC, collapsed whitespace, case-insensitive. */
export function usernameKey(value: string): string {
  return collapseWhitespace(value.normalize('NFKC')).toLocaleLowerCase('it-IT')
}

export function validateUsername(input: unknown): UsernameResult {
  if (typeof input !== 'string') return { ok: false, issue: 'empty' }
  if (input.length > USERNAME_MAX_INPUT_LENGTH) return { ok: false, issue: 'too_long' }
  const username = collapseWhitespace(input.normalize('NFC'))
  if (username === '') return { ok: false, issue: 'empty' }
  if (hasForbiddenCharacters(username)) return { ok: false, issue: 'invalid_characters' }
  const length = graphemeLength(username)
  if (length < USERNAME_MIN_LENGTH) return { ok: false, issue: 'too_short' }
  if (length > USERNAME_MAX_LENGTH) return { ok: false, issue: 'too_long' }
  if (!VISIBLE.test(username)) return { ok: false, issue: 'no_visible_characters' }
  return { ok: true, username, key: usernameKey(username) }
}

const ISSUE_MESSAGES: Record<UsernameIssue, string> = {
  empty: 'Inserisci un nome.',
  too_short: `Il nome deve avere almeno ${USERNAME_MIN_LENGTH} caratteri.`,
  too_long: `Il nome può avere al massimo ${USERNAME_MAX_LENGTH} caratteri.`,
  invalid_characters: 'Il nome contiene caratteri non consentiti.',
  no_visible_characters: 'Il nome deve contenere almeno una lettera o un numero.'
}

export function usernameIssueMessage(issue: UsernameIssue): string {
  return ISSUE_MESSAGES[issue]
}
