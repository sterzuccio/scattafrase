import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { textKey, type PoolFilter } from '../../shared/content/catalog'
import { canonicalAnswer, catalogText } from '../../shared/game/phrase'
import type { RandomSource } from '../../shared/random'
import type { CatalogPhrase, PhraseCatalog } from '../../server/lib/content/phrases'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { LobbyError } from '../../server/lib/lobby/errors'
import { createPhraseDraw } from '../../server/lib/game/phrase-draw'
import { summarizeCatalog } from '../../server/lib/game/audience-summary'
import { seedRound } from '../support/game-fixtures'
import { useTempDirs } from '../support/temp-dir'

/**
 * Pool, anti-repetition and language weighting of the phrase draw on a
 * real migrated SQLite database with synthetic catalogs of different sizes.
 */

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

function openGame(gameId = 'g1'): SqliteDatabase {
  const db = openDatabase(join(temp.create(), 'draw.sqlite'))
  open.push(db)
  applyMigrations(db, migrations)
  db.prepare("INSERT INTO games (id, status, created_at) VALUES (?, 'lobby', '2026-01-01T00:00:00.000Z')").run(gameId)
  return db
}

type Spec = Partial<Pick<CatalogPhrase, 'audience' | 'ageBand' | 'familyEligible' | 'catalog' | 'origin' | 'tags' | 'difficulty'>>
function phrase(id: string, language: string, text: string, spec: Spec = {}): CatalogPhrase {
  const normalized = catalogText(text, language)
  return {
    id, language, difficulty: spec.difficulty ?? 'facile', text: normalized, tags: spec.tags ?? ['t'], hints: [],
    audience: spec.audience ?? 'classic', ageBand: spec.ageBand ?? null, familyEligible: spec.familyEligible ?? false,
    catalog: spec.catalog ?? (`classic-${language}` as CatalogPhrase['catalog']), origin: spec.origin ?? 'official',
    textKey: textKey(language, canonicalAnswer(normalized, language))
  }
}
function catalogOf(phrases: CatalogPhrase[], hideFromIndex: string[] = []): PhraseCatalog {
  const index = new Map(phrases.filter((p) => !hideFromIndex.includes(p.id)).map((p) => [p.id, p]))
  return { origin: 'data', phrases, issues: [], byId: (id) => index.get(id) }
}
/** Deterministic PRNG (mulberry32) for the share measurements. */
function seeded(seed: number): RandomSource {
  let a = seed >>> 0
  return {
    next: () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
}
const clock = createManualClock(Date.UTC(2026, 11, 1))
const pool = (audience: PoolFilter['audience'], sources: PoolFilter['sources'], extra: Partial<PoolFilter> = {}): PoolFilter => ({ audience, sources, tags: [], ageBand: null, ...extra })
const it_ = (difficulty = 'facile') => ({ language: 'it', difficulty })
const code = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    if (error instanceof LobbyError) return error.code
    throw error
  }
  return 'NO_ERROR'
}

describe('draw and availability use the same admission predicate', () => {
  const phrases = [
    phrase('c1', 'it', 'Sole', { tags: ['cielo'] }),
    phrase('c2', 'it', 'Luna piena', { tags: ['cielo'] }),
    phrase('j1', 'it', 'Il gatto dorme', { audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'junior-it' }),
    phrase('j2', 'it', 'Il cane corre', { audience: 'junior', ageBand: '9-11', catalog: 'junior-it' }),
    phrase('p1', 'it', 'Casa mia', { catalog: 'personal', origin: 'personal' })
  ]

  it('never takes content of another audience, with any seed', () => {
    const expected: Record<string, string[]> = { classic: ['c1', 'c2', 'p1'], junior: ['j1', 'j2'], family: ['j1'], custom: ['p1'] }
    for (const [audience, ids] of Object.entries(expected)) {
      for (let seed = 1; seed <= 25; seed++) {
        const db = openGame()
        const draw = createPhraseDraw({ db, clock, random: seeded(seed), catalog: catalogOf(phrases) })
        const filter = { ...pool(audience as PoolFilter['audience'], [it_()]), allowRepeat: true }
        for (let i = 0; i < 6; i++) expect(ids).toContain(draw.draw('g1', filter).id)
      }
    }
  })

  it('reports counts computed with the draw predicate, in-game usage and Timed enablement', () => {
    const db = openGame()
    const draw = createPhraseDraw({ db, clock, random: seeded(3), catalog: catalogOf(phrases) })
    const classic = pool('classic', [it_()])
    expect(draw.availability('g1', classic)).toMatchObject({ eligible: 3, unusedInGame: 3, timed: { 5: false, 10: false, 15: false, 20: false } })
    draw.draw('g1', { ...pool('junior', [it_()]), allowRepeat: false })
    expect(draw.availability('g1', pool('junior', [it_()]))).toMatchObject({ eligible: 2, unusedInGame: 1 })
    expect(draw.availability('g1', pool('classic', [it_()], { tags: ['cielo'] }))).toMatchObject({ eligible: 2, unusedInGame: 2 })
    const empty = draw.availability('g1', pool('family', [{ language: 'en', difficulty: 'easy' }]))
    expect(empty).toMatchObject({ eligible: 0, unusedInGame: 0, bySource: [{ language: 'en', difficulty: 'easy', eligible: 0, unusedInGame: 0 }], byTag: [] })
    // Category counts ignore the category filter (they help choosing categories) but honor audience and sources.
    expect(draw.availability('g1', pool('classic', [it_()], { tags: ['cielo'] })).byTag.map((t) => t.tag)).toEqual(['cielo', 't'])
    // No text, id or hint in the answer.
    expect(JSON.stringify(draw.availability('g1', classic))).not.toMatch(/Sole|Luna|c1|c2|gatto/i)
  })

  it('Timed options 5/10/15/20 turn on exactly at 5, 10, 15 and 20 unused solutions', () => {
    for (const [count, expected] of [[0, [false, false, false, false]], [4, [false, false, false, false]], [5, [true, false, false, false]], [10, [true, true, false, false]], [14, [true, true, false, false]], [15, [true, true, true, false]], [19, [true, true, true, false]], [20, [true, true, true, true]], [21, [true, true, true, true]]] as const) {
      const db = openGame()
      const many = Array.from({ length: count }, (_, i) => phrase(`n${i}`, 'it', `Frase numero ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${Math.floor(i / 26)} uno`))
      const draw = createPhraseDraw({ db, clock, random: seeded(1), catalog: catalogOf(many) })
      const timed = draw.availability('g1', pool('classic', [it_()])).timed
      expect([timed[5], timed[10], timed[15], timed[20]]).toEqual(expected)
    }
  })
})

describe('anti-repetition by equivalent text (AD-5)', () => {
  const dupes = [
    phrase('c-sole', 'it', 'Sole', { tags: ['dup'] }),
    phrase('j-sole', 'it', 'SOLE!', { audience: 'junior', ageBand: '6-8', catalog: 'junior-it', tags: ['dup'] }),
    phrase('my-sole', 'it', 'sole', { catalog: 'personal', origin: 'personal', tags: ['dup'] }),
    phrase('c-luna', 'it', 'Luna', { tags: ['dup'] })
  ]

  it('counts a phrase with the same canonical text as played, across audiences and ids', () => {
    const db = openGame()
    const draw = createPhraseDraw({ db, clock, random: seeded(5), catalog: catalogOf(dupes) })
    expect(draw.draw('g1', { ...pool('junior', [it_()]), allowRepeat: false }).id).toBe('j-sole')
    // Classic pool: c-sole, my-sole (same text as the played Junior one) and c-luna: only Luna is new.
    const classic = pool('classic', [it_()])
    expect(draw.availability('g1', classic)).toMatchObject({ eligible: 3, unusedInGame: 1 })
    expect(draw.draw('g1', { ...classic, allowRepeat: false }).id).toBe('c-luna')
    expect(code(() => draw.draw('g1', { ...classic, allowRepeat: false }))).toBe('PHRASES_EXHAUSTED')
    // Explicit allowRepeat keeps its meaning.
    expect(['c-sole', 'my-sole', 'c-luna', 'j-sole']).toContain(draw.draw('g1', { ...classic, allowRepeat: true }).id)
    // Another game starts clean; the global history stays per id and is not reset.
    db.prepare("INSERT INTO games (id, status, created_at) VALUES ('g2', 'lobby', '2026-01-01T00:00:00.000Z')").run()
    expect(draw.availability('g2', classic)).toMatchObject({ unusedInGame: 2 })
  })

  it('counts equal solutions once: eligible records can exceed what a Timed run can really play', () => {
    const db = openGame()
    const draw = createPhraseDraw({ db, clock, random: seeded(5), catalog: catalogOf(dupes) })
    const classic = pool('classic', [it_()])
    expect(draw.eligibleCount(classic)).toBe(3)
    expect(draw.unusedCount('g1', classic)).toBe(2)
  })

  it('a Timed run never replays the same text under another id', () => {
    const db = openGame()
    const draw = createPhraseDraw({ db, clock, random: seeded(9), catalog: catalogOf(dupes) })
    const filter = { ...pool('classic', [it_()]), allowRepeat: true }
    const played = new Set<string>()
    const texts: string[] = []
    for (;;) {
      const next = draw.drawExcluding('g1', filter, played)
      if (!next) break
      played.add(next.id)
      texts.push(next.textKey)
    }
    expect(new Set(texts).size).toBe(texts.length)
    expect(texts.sort()).toEqual(['it:LUNA', 'it:SOLE'])
  })

  it('still knows a played phrase that was disabled or removed mid-game', () => {
    const db = openGame()
    const draw0 = createPhraseDraw({ db, clock, random: seeded(2), catalog: catalogOf([dupes[0]!, dupes[3]!]) })
    const chosen = draw0.draw('g1', { ...pool('classic', [it_()], { tags: ['dup'] }), allowRepeat: false })
    // The played round keeps its own copy of the text (rounds.phrase_text).
    seedRound(db, 'g1', { phrase: chosen.text })
    db.prepare("UPDATE rounds SET phrase_id = ?, phrase_language = 'it' WHERE game_id = 'g1'").run(chosen.id)
    // Mid-game the played solution leaves the catalog (its id is unknown now) and an equal text under a new id appears.
    const remaining = [phrase('twin', 'it', chosen.text.toLowerCase(), { catalog: 'personal', origin: 'personal', tags: ['dup'] }), phrase('c-new', 'it', 'Stella', { tags: ['dup'] })]
    const draw = createPhraseDraw({ db, clock, random: seeded(2), catalog: catalogOf(remaining) })
    expect(draw.availability('g1', pool('classic', [it_()], { tags: ['dup'] }))).toMatchObject({ eligible: 2, unusedInGame: 1 })
    expect(draw.draw('g1', { ...pool('classic', [it_()], { tags: ['dup'] }), allowRepeat: false }).id).toBe('c-new')
  })
})

describe('sources, categories and the language weighting', () => {
  it('accepts the same language with several difficulties and rejects a source with no admitted phrase', () => {
    const db = openGame()
    const catalog = catalogOf([phrase('a', 'it', 'Alfa'), phrase('b', 'it', 'Beta', { difficulty: 'media' }), phrase('c', 'it', 'Gamma', { difficulty: 'difficile' })])
    const draw = createPhraseDraw({ db, clock, random: seeded(1), catalog })
    const both = pool('classic', [it_('facile'), it_('media')])
    expect(draw.eligibleCount(both)).toBe(2)
    expect(code(() => draw.validateSources(both))).toBe('NO_ERROR')
    expect(code(() => draw.validateSources(pool('classic', [it_('facile'), it_('inesistente')])))).toBe('NO_PHRASES')
    expect(code(() => draw.draw('g1', { ...pool('junior', [it_()]), allowRepeat: false }))).toBe('NO_PHRASES')
    const ids = new Set<string>()
    for (let i = 0; i < 2; i++) ids.add(draw.draw('g1', { ...both, allowRepeat: false }).id)
    expect([...ids].sort()).toEqual(['a', 'b'])
    expect(code(() => draw.draw('g1', { ...both, allowRepeat: false }))).toBe('PHRASES_EXHAUSTED')
  })

  const sizes: Record<string, number> = { it: 520, en: 170, es: 100, fr: 105, de: 105 }
  const mixed = Object.entries(sizes).flatMap(([language, n]) => Array.from({ length: n }, (_, i) => phrase(`${language}-${i}`, language, `Frase ${language} numero ${i} qualsiasi`)))
  const pct = (counts: Map<string, number>, total: number) => Object.fromEntries([...counts.entries()].sort().map(([k, v]) => [k, Math.round((v / total) * 1000) / 10]))

  function share(languages: string[], draws: number): Record<string, number> {
    const db = openGame()
    const catalog = catalogOf(mixed)
    const draw = createPhraseDraw({ db, clock, random: seeded(20260101), catalog })
    const filter = { ...pool('classic', languages.map((language) => ({ language, difficulty: 'facile' }))), allowRepeat: false }
    const counts = new Map<string, number>()
    for (let i = 0; i < draws; i++) {
      db.prepare('DELETE FROM phrase_usage').run()
      const language = draw.draw('g1', filter).language
      counts.set(language, (counts.get(language) ?? 0) + 1)
    }
    return pct(counts, draws)
  }

  it('keeps the proportional weighting of the owner (five languages, mixed catalog sizes)', () => {
    const observed = share(['it', 'en', 'es', 'fr', 'de'], 8000)
    const total = Object.values(sizes).reduce((a, b) => a + b, 0)
    for (const [language, n] of Object.entries(sizes)) expect(observed[language]).toBeGreaterThan((n / total) * 100 - 2.5), expect(observed[language]).toBeLessThan((n / total) * 100 + 2.5)
    if (process.env.POOL_SHARES) console.log('SHARES five languages', JSON.stringify(observed), 'catalog', JSON.stringify(sizes))
  }, 60_000)

  it('keeps the proportional weighting with IT + EN only', () => {
    const observed = share(['it', 'en'], 8000)
    const expectedIt = (520 / 690) * 100
    expect(observed.it).toBeGreaterThan(expectedIt - 2.5)
    expect(observed.it).toBeLessThan(expectedIt + 2.5)
    if (process.env.POOL_SHARES) console.log('SHARES it+en', JSON.stringify(observed))
  }, 60_000)
})

describe('summary of the Host catalog', () => {
  it('summarizes each audience with the draw predicate and counts distinct solutions', () => {
    const phrases = [
      phrase('c1', 'it', 'Sole', { tags: ['cielo'] }),
      phrase('c-en', 'en', 'Sun', { difficulty: 'easy' }),
      phrase('j1', 'it', 'Sole', { audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'junior-it', tags: ['natura'] }),
      phrase('j2', 'it', 'Il cane corre', { audience: 'junior', ageBand: '12-14', catalog: 'junior-it', tags: ['animali'] }),
      phrase('p1', 'it', 'Casa mia', { catalog: 'personal', origin: 'personal' })
    ]
    const summary = summarizeCatalog(phrases, new Set(['it:SOLE']))
    expect(summary.audiences.classic).toMatchObject({ available: true, total: 3, unusedInGame: 2, ageBands: [] })
    expect(summary.audiences.classic.languages.map((l) => [l.language, l.total])).toEqual([['en', 1], ['it', 2]])
    expect(summary.audiences.junior).toMatchObject({ available: true, total: 2, unusedInGame: 1 })
    expect(summary.audiences.junior.ageBands).toEqual([{ ageBand: '6-8', total: 1, unusedInGame: 0 }, { ageBand: '12-14', total: 1, unusedInGame: 1 }])
    expect(summary.audiences.family).toMatchObject({ available: true, total: 1, ageBands: [{ ageBand: '6-8', total: 1, unusedInGame: 0 }] })
    expect(summary.audiences.custom).toMatchObject({ available: true, total: 1 })
    expect(summary.audiences.custom.ageBands).toEqual([])
    // The pre-audience `sources` are Classic only and honor the in-game text usage.
    expect(summary.sources.map((s) => [s.language, s.difficulty, s.total, s.unusedInGame])).toEqual([['en', 'easy', 1, 1], ['it', 'facile', 2, 1]])
    const none = summarizeCatalog([], new Set())
    expect(Object.values(none.audiences).every((a) => !a.available && a.total === 0)).toBe(true)
    expect(JSON.stringify(summary)).not.toMatch(/Casa mia|cane corre/)
  })
})
