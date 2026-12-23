import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_VOWEL_COST,
  categoryLabel,
  firstTurnPlayer,
  hintState,
  isValidVowelCost,
  nextTurnPlayer,
  selectPhrase,
  selectRandomHint
} from '../../shared/game/rules'
import { HostGameIntentSchemas } from '../../shared/game/intents'
import { createSeededRandom } from '../../shared/random'
import { loadPhraseCatalog } from '../../server/lib/content/phrases'
import { parseAmount } from '../../app/composables/hostActions'

const random = () => createSeededRandom(42)

describe('phrase selection (anti-repetition)', () => {
  const phrases = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

  it('picks only phrases unused in the game, preferring the lowest global usage', () => {
    const usage = (id: string) => ({ a: { game: 1, global: 1 }, b: { game: 0, global: 5 }, c: { game: 0, global: 2 } })[id] ?? { game: 0, global: 0 }
    for (let seed = 0; seed < 20; seed++) {
      expect(selectPhrase(phrases, usage, { allowRepeat: false }, createSeededRandom(seed))).toEqual({ ok: true, phrase: { id: 'c' } })
    }
  })

  it('reports exhaustion instead of recycling, and repeats only when allowed (least used first)', () => {
    const usage = (id: string) => ({ a: { game: 2, global: 2 }, b: { game: 1, global: 9 }, c: { game: 1, global: 3 } })[id] ?? { game: 0, global: 0 }
    expect(selectPhrase(phrases, usage, { allowRepeat: false }, random())).toEqual({ ok: false, reason: 'PHRASES_EXHAUSTED' })
    expect(selectPhrase(phrases, usage, { allowRepeat: true }, random())).toEqual({ ok: true, phrase: { id: 'c' } })
    expect(selectPhrase([], usage, { allowRepeat: true }, random())).toEqual({ ok: false, reason: 'NO_PHRASES' })
  })

  it('uses the injected random source among ties', () => {
    const none = () => ({ game: 0, global: 0 })
    const picks = new Set(Array.from({ length: 30 }, (_, seed) => (selectPhrase(phrases, none, { allowRepeat: false }, createSeededRandom(seed)) as { phrase: { id: string } }).phrase.id))
    expect(picks).toEqual(new Set(['a', 'b', 'c']))
  })
})

describe('random hint (no silent reuse)', () => {
  const hints = [
    { id: 'h1', enabled: true },
    { id: 'h2', enabled: true },
    { id: 'h3', enabled: false }
  ]

  it('chooses among enabled unused hints only', () => {
    expect(selectRandomHint(hints, (id) => (id === 'h1' ? 1 : 0), { allowReuse: false }, random())).toEqual({ ok: true, hint: hints[1] })
  })

  it('stops at exhaustion until the Host authorizes reuse, then prefers the least used', () => {
    const used = (id: string) => ({ h1: 3, h2: 1 })[id] ?? 0
    expect(selectRandomHint(hints, used, { allowReuse: false }, random())).toEqual({ ok: false, reason: 'HINTS_EXHAUSTED' })
    expect(selectRandomHint(hints, used, { allowReuse: true }, random())).toEqual({ ok: true, hint: hints[1] })
    expect(selectRandomHint([{ id: 'x', enabled: false }], () => 0, { allowReuse: true }, random())).toEqual({ ok: false, reason: 'HINT_NOT_FOUND' })
  })

  it('never re-picks the hint on screen when another one exists', () => {
    for (let seed = 0; seed < 20; seed++) {
      expect(selectRandomHint(hints, () => 1, { allowReuse: true, exclude: 'h1' }, createSeededRandom(seed))).toEqual({ ok: true, hint: hints[1] })
    }
    expect(selectRandomHint([hints[0] as (typeof hints)[number]], () => 1, { allowReuse: true, exclude: 'h1' }, random())).toEqual({ ok: true, hint: hints[0] })
  })

  it('labels hints as selected, used or new', () => {
    expect(hintState('h1', 'h1', 2)).toBe('selected')
    expect(hintState('h1', 'h2', 1)).toBe('used')
    expect(hintState('h1', null, 0)).toBe('new')
  })
})

describe('turns', () => {
  const players = [
    { id: 'a', active: true },
    { id: 'b', active: false },
    { id: 'c', active: true },
    { id: 'd', active: true }
  ]

  it('passes to the next active player, skipping inactive ones and wrapping', () => {
    expect(nextTurnPlayer(players, 'a')).toBe('c')
    expect(nextTurnPlayer(players, 'd')).toBe('a')
    expect(nextTurnPlayer(players, 'b')).toBe('c')
    expect(nextTurnPlayer(players, null)).toBe('a')
    expect(nextTurnPlayer(players, 'unknown')).toBe('a')
    expect(nextTurnPlayer([{ id: 'a', active: true }], 'a')).toBe('a')
    expect(nextTurnPlayer([{ id: 'a', active: false }], 'a')).toBeNull()
  })

  it('rotates the round opener among active players', () => {
    expect([1, 2, 3, 4].map((ordinal) => firstTurnPlayer(players, ordinal))).toEqual(['a', 'c', 'd', 'a'])
    expect(firstTurnPlayer([], 1)).toBeNull()
  })
})

describe('settings and labels', () => {
  it('validates the vowel cost (default 500, integer 0–100000)', () => {
    expect(DEFAULT_VOWEL_COST).toBe(500)
    for (const cost of [0, 500, 100_000]) expect(isValidVowelCost(cost)).toBe(true)
    for (const cost of [-1, 100_001, 1.5, Number.NaN]) expect(isValidVowelCost(cost)).toBe(false)
  })

  it('parses Host amounts strictly (empty or malformed input is rejected)', () => {
    expect(parseAmount('500')).toBe(500)
    expect(parseAmount(' 1.000 ')).toBe(1000)
    expect(parseAmount('12 345')).toBe(12345)
    for (const raw of ['', '  ', 'abc', '1,5', '-5', '1e3']) expect(parseAmount(raw)).toBeNull()
    expect(parseAmount('-1.500', { allowNegative: true })).toBe(-1500)
  })

  it('turns content tags into category labels', () => {
    expect(categoryLabel('modi-di-dire')).toBe('Modi di dire')
    expect(categoryLabel('cinema_e_film')).toBe('Cinema e film')
    expect(categoryLabel('')).toBe('')
  })

  it('validates Host intent payloads strictly', () => {
    const envelope = (payload: unknown) => ({ gameId: 'g', requestId: 'request-123', expectedRevision: 0, payload })
    expect(HostGameIntentSchemas['vowel:set-cost'].safeParse(envelope({ cost: 700 })).success).toBe(true)
    expect(HostGameIntentSchemas['vowel:set-cost'].safeParse(envelope({ cost: 700, extra: 1 })).success).toBe(false)
    expect(HostGameIntentSchemas['game:start'].safeParse(envelope({ mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null })).success).toBe(true)
    expect(HostGameIntentSchemas['game:start'].safeParse(envelope({ mode: 'classic', language: '../it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null })).success).toBe(false)
    expect(HostGameIntentSchemas['score:adjust'].safeParse(envelope({ playerId: 'p', score: 1e9, roundScore: 0 })).success).toBe(false)
  })
})

describe('runtime phrase catalog', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const root = (files: Record<string, unknown>) => {
    const dir = mkdtempSync(join(tmpdir(), 'scattafrase-catalog-'))
    dirs.push(dir)
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content))
    }
    return dir
  }

  it('loads phrases with language/difficulty from the path, skipping invalid files and records', () => {
    const data = root({
      'phrases/it/facile.json': [
        { id: 'p1', text: ' ritorno  al futuro ', tags: ['cinema'], hints: [{ id: 'h1', text: 'Tempo' }] },
        { id: 'p2', text: '2001', tags: ['x'] },
        { id: 'p3', text: 'Spenta', tags: ['x'], enabled: false }
      ],
      'phrases/it/media.json': [{ id: 'p1', text: 'Duplicato', tags: ['x'] }],
      'phrases/en/hard.json': '{ broken',
      'phrases/IT/Upper.json': [{ id: 'z', text: 'Ignorata', tags: ['x'] }]
    })
    const catalog = loadPhraseCatalog([{ origin: 'data', dir: data }])
    expect(catalog.origin).toBe('data')
    expect(catalog.phrases).toEqual([
      {
        id: 'p1',
        language: 'it',
        difficulty: 'facile',
        text: 'RITORNO AL FUTURO',
        tags: ['cinema'],
        hints: [{ id: 'h1', text: 'Tempo', enabled: true }],
        // Personal content without a classification is Classic.
        audience: 'classic',
        ageBand: null,
        familyEligible: false,
        catalog: 'personal',
        origin: 'personal',
        textKey: 'it:RITORNOALFUTURO'
      }
    ])
    expect(catalog.byId('p1')?.text).toBe('RITORNO AL FUTURO')
    expect(catalog.issues.map((issue) => `${issue.file}:${issue.path}`)).toEqual([
      'data/phrases/en/hard.json:',
      'data/phrases/it/facile.json:[1].text',
      'data/phrases/it/media.json:[0].id'
    ])
  })

  it('falls back to the next root (bundled examples) when the data directory has no phrases', () => {
    const examples = root({ 'phrases/it/facile.json': [{ id: 'e1', text: 'Il tempo vola', tags: ['modi-di-dire'] }] })
    const catalog = loadPhraseCatalog([
      { origin: 'data', dir: root({}) },
      { origin: 'examples', dir: examples }
    ])
    expect(catalog.origin).toBe('examples')
    expect(catalog.phrases.map((phrase) => phrase.id)).toEqual(['e1'])
    expect(loadPhraseCatalog([{ origin: 'data', dir: root({}) }])).toMatchObject({ origin: 'none', phrases: [] })
  })
})
