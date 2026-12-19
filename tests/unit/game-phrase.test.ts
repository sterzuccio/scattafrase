import { describe, expect, it } from 'vitest'
import { indexesOfLetters, layoutPhrase, letterIndexes, maskPhrase, normalizePhraseText, phraseCells } from '../../shared/game/phrase'

const lettersOf = (masked: ReturnType<typeof maskPhrase>) =>
  masked.words.flat().flatMap((tile) => (tile.kind === 'letter' && tile.letter !== null ? [tile.letter] : []))

describe('phrase normalization and cells', () => {
  it('normalizes case, spacing and Unicode composition', () => {
    expect(normalizePhraseText('  ritorno   al\tfuturo ')).toBe('RITORNO AL FUTURO')
    expect(normalizePhraseText('perché')).toBe('PERCHÉ')
  })

  it('classifies letters (accented too), spaces and fixed symbols', () => {
    const cells = phraseCells("L'ACQUA È 2-VOLTE!")
    expect(cells.filter((cell) => cell.kind === 'space')).toHaveLength(2)
    expect(cells.filter((cell) => cell.kind === 'symbol').map((cell) => (cell.kind === 'symbol' ? cell.char : ''))).toEqual(["'", '2', '-', '!'])
    expect(cells.find((cell) => cell.kind === 'letter' && cell.char === 'È')).toBeDefined()
    expect(letterIndexes('AB C')).toEqual([0, 1, 3])
  })

  it('finds every occurrence of the requested letters', () => {
    expect(indexesOfLetters('RITORNO AL FUTURO', ['O'])).toEqual([3, 6, 16])
    expect(indexesOfLetters('RITORNO AL FUTURO', 'rt')).toEqual([0, 2, 4, 13, 15])
  })
})

describe('maskPhrase', () => {
  it('keeps hidden tiles without any letter (no solution in the projection)', () => {
    const masked = maskPhrase('RITORNO AL FUTURO', [])
    expect(masked.letterCount).toBe(15)
    expect(masked.revealedCount).toBe(0)
    expect(lettersOf(masked)).toEqual([])
    expect(JSON.stringify(masked.words)).not.toMatch(/[A-Z]/)
    expect(masked.words.map((word) => word.length)).toEqual([7, 2, 6])
  })

  it('reveals exactly the given positions', () => {
    const masked = maskPhrase('RITORNO AL FUTURO', indexesOfLetters('RITORNO AL FUTURO', ['O']))
    expect(masked.revealedCount).toBe(3)
    expect(lettersOf(masked)).toEqual(['O', 'O', 'O'])
    expect(masked.words[0]?.[3]).toEqual({ kind: 'letter', letter: 'O' })
    expect(masked.words[0]?.[0]).toEqual({ kind: 'letter', letter: null })
    const json = JSON.stringify(masked)
    for (const hidden of ['R', 'I', 'T', 'N', 'A', 'L', 'F', 'U']) expect(json).not.toContain(`"${hidden}"`)
  })

  it('shows symbols, ignores non-letter indexes and reveals everything when solved', () => {
    const text = "L'ACQUA"
    expect(maskPhrase(text, [1]).words[0]).toEqual([
      { kind: 'letter', letter: null },
      { kind: 'symbol', char: "'" },
      ...Array.from({ length: 5 }, () => ({ kind: 'letter', letter: null }))
    ])
    const solved = maskPhrase(text, letterIndexes(text))
    expect(lettersOf(solved).join('')).toBe('LACQUA')
    expect(solved.revealedCount).toBe(solved.letterCount)
  })
})

describe('layoutPhrase', () => {
  const options = { minColumns: 14, maxColumns: 20, maxRows: 4 }

  it('puts one word per row when the words fit the rows (concept: RITORNO / AL / FUTURO)', () => {
    expect(layoutPhrase([7, 2, 6], options)).toEqual({ columns: 14, rows: [[0], [1], [2]] })
    expect(layoutPhrase([3, 5, 3, 6], options)).toEqual({ columns: 14, rows: [[0], [1], [2], [3]] })
    expect(layoutPhrase([], options)).toEqual({ columns: 14, rows: [] })
  })

  it('wraps longer phrases greedily without splitting words', () => {
    expect(layoutPhrase([3, 5, 3, 6, 5], options)).toEqual({ columns: 14, rows: [[0, 1, 2], [3, 4]] })
  })

  it('widens the grid for long words and long phrases', () => {
    expect(layoutPhrase([17], options)).toEqual({ columns: 17, rows: [[0]] })
    expect(layoutPhrase([8, 8, 8, 8, 8], options)).toEqual({ columns: 17, rows: [[0, 1], [2, 3], [4]] })
  })

  it('uses more rows only when the widest grid still does not fit', () => {
    const huge = layoutPhrase(Array.from({ length: 12 }, () => 9), options)
    expect(huge.columns).toBe(20)
    expect(huge.rows.length).toBeGreaterThan(4)
    expect(huge.rows.flat()).toEqual(Array.from({ length: 12 }, (_, index) => index))
  })
})
