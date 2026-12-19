import { describe, expect, it } from 'vitest'
import {
  CONTENT_SEGMENT_PATTERN,
  EDITOR_LIMITS,
  cleanStoredPhrase,
  cleanStoredWheel,
  cleanText,
  validatePhraseDraft,
  validateWheelDraft,
  type PhraseDraft,
  type WheelDraft
} from '../../shared/content/editor'
import { BOARD_PHRASE_GRID, phraseFitsBoard, phraseWordLengths } from '../../shared/game/phrase'

const draft = (overrides: Partial<PhraseDraft> = {}): PhraseDraft => ({
  text: 'Il tempo vola',
  tags: ['modi-di-dire'],
  hints: [{ id: null, text: 'Passa in fretta.', enabled: true }],
  enabled: true,
  notes: null,
  ...overrides
})

const wheel = (overrides: Partial<WheelDraft> = {}): WheelDraft => ({
  name: 'Serata',
  segments: [
    { id: null, type: 'money', value: 500 },
    { id: null, type: 'bankrupt_round', value: null },
    { id: null, type: 'joker', value: null }
  ],
  ...overrides
})

const paths = (result: { ok: boolean; issues?: Array<{ path: string }> }) => (result.ok ? [] : (result.issues ?? []).map((issue) => issue.path))

describe('Board fit', () => {
  it('counts the German sharp S as one cell when saving', () => {
    expect(validatePhraseDraft(draft({ text: 'ß'.repeat(20) }), 'de').ok).toBe(true)
    expect(validatePhraseDraft(draft({ text: 'ß'.repeat(21) }), 'de').ok).toBe(false)
  })
  it('uses the Board grid: 14 to 20 columns on 4 rows, words never split', () => {
    expect(BOARD_PHRASE_GRID).toEqual({ minColumns: 14, maxColumns: 20, rows: 4 })
    expect(phraseWordLengths("L'ALBA  È   QUI")).toEqual([6, 1, 3])
    expect(phraseFitsBoard('CHI DORME NON PIGLIA PESCI')).toBe(true)
    expect(phraseFitsBoard('IL TEMPO VOLA')).toBe(true)
    // One word longer than the widest grid.
    expect(phraseFitsBoard('A'.repeat(21))).toBe(false)
    expect(phraseFitsBoard('A'.repeat(20))).toBe(true)
    // Four full rows of 20 fit, a fifth row does not.
    const row = 'ABCDEFGHIJ KLMNOPQRS'
    expect(phraseFitsBoard([row, row, row, row].join(' '))).toBe(true)
    expect(phraseFitsBoard([row, row, row, row, 'X'].join(' '))).toBe(false)
  })
})

describe('phrase drafts', () => {
  it('accepts a valid draft and stores clean NFC text', () => {
    const result = validatePhraseDraft(draft({ text: '  Perché\tÉ  così ', tags: [' proverbi '], notes: '  nota  ' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.text).toBe('Perché É così')
    expect(result.value.text).toBe(result.value.text.normalize('NFC'))
    expect(result.value.tags).toEqual(['proverbi'])
    expect(result.value.notes).toBe('nota')
    expect(validatePhraseDraft(draft({ notes: '   ' }))).toMatchObject({ ok: true, value: { notes: null } })
  })

  it('keeps accents, apostrophes and digits (rule: digits always visible)', () => {
    expect(validatePhraseDraft(draft({ text: "L'età dell'oro 2000" })).ok).toBe(true)
    expect(validatePhraseDraft(draft({ text: 'ÆØÅ ÇÑ' })).ok).toBe(true)
  })

  it('rejects texts without letters, that do not fit, too long or with control characters', () => {
    expect(paths(validatePhraseDraft(draft({ text: '' })))).toEqual(['text'])
    expect(paths(validatePhraseDraft(draft({ text: '1234 - !' })))).toEqual(['text'])
    expect(paths(validatePhraseDraft(draft({ text: 'A'.repeat(25) })))).toEqual(['text'])
    expect(paths(validatePhraseDraft(draft({ text: 'ciao '.repeat(60) })))).toEqual(['text'])
    expect(paths(validatePhraseDraft(draft({ text: 'ciao​mondo' })))).toEqual(['text'])
    expect(paths(validatePhraseDraft(draft({ text: 'ciao\u0007mondo' })))).toEqual(['text'])
  })

  it('needs one to 20 distinct tags of at most 100 characters', () => {
    expect(paths(validatePhraseDraft(draft({ tags: [] })))).toEqual(['tags'])
    expect(paths(validatePhraseDraft(draft({ tags: ['a', ' a '] })))).toEqual(['tags[1]'])
    expect(paths(validatePhraseDraft(draft({ tags: ['  '] })))).toEqual(['tags[0]'])
    expect(paths(validatePhraseDraft(draft({ tags: ['x'.repeat(EDITOR_LIMITS.tagMax + 1)] })))).toEqual(['tags[0]'])
    expect(validatePhraseDraft(draft({ tags: Array.from({ length: 20 }, (_, i) => `t${i}`) })).ok).toBe(true)
    expect(paths(validatePhraseDraft(draft({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })))).toEqual(['tags'])
  })

  it('limits hints (10, text up to 200) and notes (500)', () => {
    const hints = Array.from({ length: 11 }, () => ({ id: null, text: 'h', enabled: true }))
    expect(paths(validatePhraseDraft(draft({ hints })))).toEqual(['hints'])
    expect(validatePhraseDraft(draft({ hints: hints.slice(0, 10) })).ok).toBe(true)
    expect(paths(validatePhraseDraft(draft({ hints: [{ id: null, text: 'x'.repeat(201), enabled: true }] })))).toEqual(['hints[0].text'])
    expect(paths(validatePhraseDraft(draft({ hints: [{ id: null, text: ' ', enabled: false }] })))).toEqual(['hints[0].text'])
    expect(paths(validatePhraseDraft(draft({ hints: [{ id: 'h1', text: 'a', enabled: true }, { id: 'h1', text: 'b', enabled: true }] })))).toEqual(['hints[1].id'])
    expect(paths(validatePhraseDraft(draft({ hints: [{ id: '../x', text: 'a', enabled: true }] })))).toEqual(['hints[0].id'])
    expect(paths(validatePhraseDraft(draft({ notes: 'n'.repeat(501) })))).toEqual(['notes'])
    expect(validatePhraseDraft(draft({ notes: 'n'.repeat(500) })).ok).toBe(true)
  })

  it('cleans stored or imported phrases with the same rules, ids included', () => {
    const ok = cleanStoredPhrase({ id: 'it-easy-000001', text: 'IL  TEMPO VOLA', tags: ['modi-di-dire'], hints: [{ id: 'h1', text: 'Passa.' }] }, '[0]')
    expect(ok.issues).toEqual([])
    expect(ok.value).toEqual({ id: 'it-easy-000001', text: 'IL TEMPO VOLA', tags: ['modi-di-dire'], hints: [{ id: 'h1', text: 'Passa.', enabled: true }], enabled: true, notes: null })
    expect(cleanStoredPhrase({ id: '../etc', text: 'ok', tags: ['a'], hints: [] }, '[0]').issues.map((issue) => issue.path)).toEqual(['[0].id'])
    expect(cleanStoredPhrase({ id: 'x', text: '---', tags: [], hints: [] }, '[3]').issues.map((issue) => issue.path)).toEqual(['[3].text', '[3].tags'])
  })
})

describe('wheel drafts', () => {
  it('accepts money, negative, lose-turn and bonus sectors of the registry', () => {
    expect(validateWheelDraft(wheel()).ok).toBe(true)
    expect(validateWheelDraft(wheel({ segments: [{ id: null, type: 'jackpot', value: 5000 }, { id: null, type: 'lose_turn', value: null }] })).ok).toBe(true)
  })

  it('rejects unknown or retired types, wrong values and bonus-only wheels', () => {
    expect(paths(validateWheelDraft(wheel({ name: '  ' })))).toEqual(['name'])
    expect(paths(validateWheelDraft(wheel({ segments: [] })))).toEqual(['segments'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'bankrupt', value: null }] })))).toContain('segments[0].type')
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'money', value: null }] })))).toEqual(['segments[0].value'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'money', value: -5 }] })))).toEqual(['segments[0].value'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'money', value: 1_000_001 }] })))).toEqual(['segments[0].value'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'lose_turn', value: 100 }] })))).toEqual(['segments[0].value'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: null, type: 'joker', value: null }] })))).toEqual(['segments'])
    const many = Array.from({ length: 65 }, () => ({ id: null, type: 'money', value: 100 }))
    expect(paths(validateWheelDraft(wheel({ segments: many })))).toEqual(['segments'])
    expect(paths(validateWheelDraft(wheel({ segments: [{ id: 's1', type: 'money', value: 1 }, { id: 's1', type: 'money', value: 2 }] })))).toEqual(['segments[1].id'])
  })

  it('cleans stored wheels and checks the id format', () => {
    expect(cleanStoredWheel({ id: 'standard', name: ' Ruota  standard ', segments: [{ id: 's1', type: 'money', value: 100 }] }, 'w').value.name).toBe('Ruota standard')
    expect(cleanStoredWheel({ id: 'Standard', name: 'x', segments: [{ id: 's1', type: 'money', value: 100 }] }, 'w').issues.map((issue) => issue.path)).toEqual(['w.id'])
  })
})

describe('identifiers', () => {
  it('accepts safe segments only', () => {
    for (const ok of ['it', 'facile', 'en-us', 'livello_2', 'a'.repeat(64)]) expect(CONTENT_SEGMENT_PATTERN.test(ok)).toBe(true)
    for (const bad of ['', 'IT', '../it', 'it/facile', '.hidden', '-x', 'a'.repeat(65), 'é', 'it.json', 'con spazio']) expect(CONTENT_SEGMENT_PATTERN.test(bad)).toBe(false)
  })

  it('cleanText normalizes whitespace and NFC', () => {
    expect(cleanText(' a\n\tb  ')).toBe('a b')
    expect(cleanText('É')).toBe('É')
  })
})

describe('server ids never collide (review round 1)', () => {
  it('counts suffixes of any length and skips every taken candidate', async () => {
    const { nextNumberedId, nextPhraseId } = await import('../../server/lib/content/working')
    expect(nextPhraseId('it', 'facile', new Set())).toBe('it-facile-000001')
    expect(nextPhraseId('it', 'facile', new Set(['it-facile-000007', 'it-easy-000099']))).toBe('it-facile-000008')
    const huge = new Set(['it-facile-999999999999'])
    const first = nextPhraseId('it', 'facile', huge)
    expect(first).toBe('it-facile-1000000000000')
    huge.add(first)
    expect(nextPhraseId('it', 'facile', huge)).toBe('it-facile-1000000000001')
    expect(nextNumberedId('h', new Set(['h999999999']))).toBe('h1000000000')
    expect(nextNumberedId('h', new Set(['h999999999', 'h1000000000']))).toBe('h1000000001')
    expect(nextNumberedId('s', new Set(['s1', 's3']))).toBe('s4')
  })
})
