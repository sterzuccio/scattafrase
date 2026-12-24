import { extraConsonants, extraVowels, normalizeSpecial } from './languages.ts'
/**
 * Phrase cells and masked presentation.
 *
 * The phrase text is normalized (NFC, uppercase, single spaces) and split into
 * code points. Every letter (`\p{L}`, accented letters included) is a tile to
 * guess; whitespace separates words; every other character (apostrophes,
 * hyphens, punctuation, digits) is shown as a fixed symbol. A tile is
 * identified by its code point index in the normalized text: revealing a tile
 * and revealing every occurrence of a letter use the same representation.
 *
 * Which letters a call reveals (e.g. accented variants) is a game rule owned by
 * the engines; this module only masks the positions it is given.
 */

export type PhraseCell =
  | { kind: 'letter'; index: number; char: string }
  | { kind: 'symbol'; index: number; char: string }
  | { kind: 'space'; index: number }

/** A Board/Player tile: `letter` is null while the tile is hidden. */
export type PhraseTile = { kind: 'letter'; letter: string | null } | { kind: 'symbol'; char: string }

/** Masked phrase sent to Board/Player: never the solution, only revealed letters. */
export type MaskedPhrase = {
  words: PhraseTile[][]
  letterCount: number
  revealedCount: number
}

const LETTER = /^\p{L}$/u
const SPACE = /^\s$/u

export function normalizePhraseText(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleUpperCase('it-IT')
}

/** Runtime and editor must agree on cell positions, especially for German ß. */
export function catalogText(text: string, language: string): string {
  return normalizePhraseText(normalizeSpecial(text, language))
}

export function phraseCells(text: string): PhraseCell[] {
  return Array.from(normalizePhraseText(text), (char, index): PhraseCell => {
    if (SPACE.test(char)) return { kind: 'space', index }
    if (LETTER.test(char)) return { kind: 'letter', index, char }
    return { kind: 'symbol', index, char }
  })
}

/** Indexes of the letter tiles (the positions that can be hidden or revealed). */
export function letterIndexes(text: string): number[] {
  return phraseCells(text)
    .filter((cell) => cell.kind === 'letter')
    .map((cell) => cell.index)
}

/** Letter tiles whose letter is one of `letters` (exact, normalized comparison). */
export function indexesOfLetters(text: string, letters: Iterable<string>): number[] {
  const wanted = new Set(Array.from(letters, (letter) => normalizePhraseText(letter)))
  return phraseCells(text)
    .filter((cell) => cell.kind === 'letter' && wanted.has(cell.char))
    .map((cell) => cell.index)
}

/**
 * Masks the phrase: hidden tiles carry `letter: null`, so the projection never
 * contains a letter that is not revealed. Indexes that are not letter tiles are
 * ignored.
 */
export function maskPhrase(text: string, revealed: Iterable<number>): MaskedPhrase {
  const shown = new Set(revealed)
  const words: PhraseTile[][] = []
  let word: PhraseTile[] = []
  let letterCount = 0
  let revealedCount = 0
  for (const cell of phraseCells(text)) {
    if (cell.kind === 'space') {
      if (word.length > 0) words.push(word)
      word = []
      continue
    }
    if (cell.kind === 'symbol') {
      word.push({ kind: 'symbol', char: cell.char })
      continue
    }
    letterCount += 1
    const visible = shown.has(cell.index)
    if (visible) revealedCount += 1
    word.push({ kind: 'letter', letter: visible ? cell.char : null })
  }
  if (word.length > 0) words.push(word)
  return { words, letterCount, revealedCount }
}

export type PhraseLayout = {
  columns: number
  /** Board rows: each row lists the word indexes it contains, in order. */
  rows: number[][]
}

/**
 * Word wrap for the phrase grid: words are never split. A phrase with at most
 * `maxRows` words gets one word per row, as in the Board concept
 * (RITORNO / AL / FUTURO). Longer phrases wrap greedily with one empty cell
 * between words; the grid has at least `minColumns` columns and grows (up to
 * `maxColumns`, or the longest word) until the phrase fits in `maxRows` rows;
 * a phrase that still does not fit uses more rows.
 */
export function layoutPhrase(
  wordLengths: readonly number[],
  options: { minColumns: number; maxColumns: number; maxRows: number }
): PhraseLayout {
  const longest = Math.max(0, ...wordLengths)
  const wrap = (columns: number): number[][] => {
    const rows: number[][] = []
    let row: number[] = []
    let used = 0
    wordLengths.forEach((length, index) => {
      const needed = row.length === 0 ? length : used + 1 + length
      if (row.length > 0 && needed > columns) {
        rows.push(row)
        row = [index]
        used = length
      } else {
        row.push(index)
        used = needed
      }
    })
    if (row.length > 0) rows.push(row)
    return rows
  }
  const first = Math.max(options.minColumns, longest)
  if (wordLengths.length <= options.maxRows) return { columns: first, rows: wordLengths.map((_, index) => [index]) }
  for (let columns = first; columns <= Math.max(first, options.maxColumns); columns++) {
    const rows = wrap(columns)
    if (rows.length <= options.maxRows) return { columns, rows }
  }
  const columns = Math.max(first, options.maxColumns)
  return { columns, rows: wrap(columns) }
}

// Classic engine: letter calls by base letter.

const COMBINING_MARK = /\p{M}/gu
const VOWEL_BASES = new Set(['A', 'E', 'I', 'O', 'U'])

/**
 * Base letter of a tile: accents and other combining marks removed
 * (`È`, `É`, `E` → `E`). Calling a base letter reveals every variant.
 */
export function letterBase(char: string, language = 'it'): string {
  const key = normalizeSpecial(char.normalize('NFC'), language).toUpperCase()
  if (key.length === 1 && (extraConsonants(language) + extraVowels(language)).includes(key)) return key
  return char.normalize('NFD').replace(COMBINING_MARK, '').normalize('NFC').toLocaleUpperCase('it-IT')
}

/**
 * Canonical form of a solution or an answer: language-aware base letters and
 * digits only. It is the key of the automatic judgement and of the in-game
 * anti-repetition (`textKey`).
 */
export function canonicalAnswer(value: string, language = 'it'): string {
  return Array.from(normalizeSpecial(value.normalize('NFC'), language), (c) => letterBase(c, language)).join('').replace(/[^\p{L}\p{N}]/gu, '')
}

/** `vowel` (A E I O U), `consonant` (other A–Z) or `other` (a letter no keyboard can call: only the Jolly reveals it). */
export function letterKind(base: string, language = 'it'): 'vowel' | 'consonant' | 'other' {
  if (base.length !== 1) return 'other'
  if (VOWEL_BASES.has(base) || extraVowels(language).includes(base)) return 'vowel'
  return /^[A-Z]$/.test(base) || extraConsonants(language).includes(base) ? 'consonant' : 'other'
}

/** Letter tiles whose base letter is `base`, accented variants included. */
export function indexesOfBase(text: string, base: string, language = 'it'): number[] {
  return phraseCells(text)
    .filter((cell) => cell.kind === 'letter' && letterBase(cell.char, language) === base)
    .map((cell) => cell.index)
}

/** Hidden letter tiles in reading order (left to right in the normalized text). */
export function hiddenLetterIndexes(text: string, revealed: Iterable<number>): number[] {
  const shown = new Set(revealed)
  return letterIndexes(text).filter((index) => !shown.has(index))
}

/** Base letter of the letter tile at `index` (null if it is not a letter tile). */
export function baseAt(text: string, index: number, language = 'it'): string | null {
  const cell = phraseCells(text)[index]
  return cell?.kind === 'letter' ? letterBase(cell.char, language) : null
}

/**
 * Jolly numbering: hidden letter tiles of the masked phrase numbered
 * 1…N in reading order. Spaces, symbols (punctuation, digits) and revealed
 * tiles get no number. Same order as `hiddenLetterIndexes` on the server, so
 * the number a Player or the Host gives maps to exactly one tile.
 */
export function jokerTileNumbers(phrase: MaskedPhrase): Array<Array<number | null>> {
  let next = 1
  return phrase.words.map((word) => word.map((tile) => (tile.kind === 'letter' && tile.letter === null ? next++ : null)))
}

// Content editors: a phrase must fit the Board grid.

/** Board phrase grid (`GamePhraseBoard`): at least 14 columns, growing up to 20, on 4 rows. */
export const BOARD_PHRASE_GRID = { minColumns: 14, maxColumns: 20, rows: 4 } as const

/** Letters and symbols of each word of the normalized phrase (spaces separate words). */
export function phraseWordLengths(text: string): number[] {
  const lengths: number[] = []
  let current = 0
  for (const cell of phraseCells(text)) {
    if (cell.kind === 'space') {
      if (current > 0) lengths.push(current)
      current = 0
    } else {
      current += 1
    }
  }
  if (current > 0) lengths.push(current)
  return lengths
}

/** True when the Board shows the whole phrase on its grid without extra rows or columns. */
export function phraseFitsBoard(text: string): boolean {
  const layout = layoutPhrase(phraseWordLengths(text), {
    minColumns: BOARD_PHRASE_GRID.minColumns,
    maxColumns: BOARD_PHRASE_GRID.maxColumns,
    maxRows: BOARD_PHRASE_GRID.rows
  })
  return layout.rows.length <= BOARD_PHRASE_GRID.rows && layout.columns <= BOARD_PHRASE_GRID.maxColumns
}
