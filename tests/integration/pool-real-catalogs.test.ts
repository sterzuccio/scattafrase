import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import type { PoolFilter } from '../../shared/content/catalog'
import type { RandomSource } from '../../shared/random'
import { loadPhraseCatalog } from '../../server/lib/content/phrases'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createPhraseDraw } from '../../server/lib/game/phrase-draw'
import { summarizeCatalog } from '../../server/lib/game/audience-summary'
import { LobbyError } from '../../server/lib/lobby/errors'
import { useTempDirs } from '../support/temp-dir'

/**
 * The shipped catalogs (Classic IT/EN/ES/FR/DE and Junior IT) through
 * the real loader and the real draw: totals per audience, isolation, the 67
 * Junior/Classic coincidences and the observed language shares.
 */

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})
const catalog = loadPhraseCatalog([{ origin: 'examples', dir: fileURLToPath(new URL('../../examples', import.meta.url)) }])
const codeOf = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    return error instanceof LobbyError ? error.code : 'OTHER'
  }
  return 'NO_ERROR'
}
const clock = createManualClock(Date.UTC(2026, 11, 1))

function freshDb(): SqliteDatabase {
  const db = openDatabase(join(temp.create(), 'real.sqlite'))
  open.push(db)
  applyMigrations(db, migrations)
  db.prepare("INSERT INTO games (id, status, created_at) VALUES ('g1', 'lobby', '2026-01-01T00:00:00.000Z')").run()
  return db
}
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
const allSources = (audience: PoolFilter['audience']): PoolFilter['sources'] => {
  const seen = new Map<string, { language: string; difficulty: string }>()
  for (const p of catalog.phrases) seen.set(`${p.language}/${p.difficulty}`, { language: p.language, difficulty: p.difficulty })
  return [...seen.values()].filter((source) => catalog.phrases.some((p) => p.language === source.language && p.difficulty === source.difficulty && (audience === 'classic' ? p.audience === 'classic' : p.audience === 'junior')))
}
const pool = (audience: PoolFilter['audience'], sources = allSources(audience), extra: Partial<PoolFilter> = {}): PoolFilter => ({ audience, sources, tags: [], ageBand: null, ...extra })
const classicLang = (languages: string[]) => allSources('classic').filter((source) => languages.includes(source.language))

describe('shipped catalogs: totals and isolation', () => {
  it('7.300 solutions: 5.800 Classic, 1.500 Junior, 1.301 Family, no Custom without personal content', () => {
    expect(catalog.issues).toEqual([])
    expect(catalog.phrases).toHaveLength(7300)
    const draw = createPhraseDraw({ db: freshDb(), clock, random: seeded(1), catalog })
    const counts = Object.fromEntries((['classic', 'junior', 'family', 'custom'] as const).map((audience) => [audience, draw.availability('g1', pool(audience, audience === 'custom' ? allSources('classic') : undefined)).eligible]))
    expect(counts).toEqual({ classic: 5800, junior: 1500, family: 1301, custom: 0 })
    const classicLanguages = Object.fromEntries(['it', 'en', 'es', 'fr', 'de'].map((language) => [language, draw.eligibleCount(pool('classic', classicLang([language])))]))
    expect(classicLanguages).toEqual({ it: 3000, en: 1000, es: 600, fr: 600, de: 600 })
    // The Host summary agrees with the draw predicate.
    const summary = summarizeCatalog(catalog.phrases, new Set())
    expect(summary.audiences.classic.total).toBe(5800)
    expect(summary.audiences.junior.total).toBe(1500)
    expect(summary.audiences.family.total).toBe(1301)
    expect(summary.audiences.custom).toMatchObject({ available: false, total: 0 })
    expect(summary.audiences.junior.ageBands.reduce((n, band) => n + band.total, 0)).toBe(1500)
    expect(summary.audiences.family.ageBands.reduce((n, band) => n + band.total, 0)).toBe(1301)
  })

  it('Junior and Family never draw Classic, Family never draws a non-Family record, Custom has nothing', () => {
    const db = freshDb()
    const draw = createPhraseDraw({ db, clock, random: seeded(7), catalog })
    for (const [audience, total] of [['junior', 1500], ['family', 1301]] as const) {
      db.prepare('DELETE FROM phrase_usage').run()
      const filter = { ...pool(audience), allowRepeat: false }
      const ids = new Set<string>()
      for (let i = 0; i < total; i++) {
        const drawn = draw.draw('g1', filter)
        expect(drawn.audience).toBe('junior')
        if (audience === 'family') expect(drawn.familyEligible).toBe(true)
        ids.add(drawn.id)
      }
      expect(ids.size).toBe(total)
      expect(codeOf(() => draw.draw('g1', filter))).toBe('PHRASES_EXHAUSTED')
    }
    expect(codeOf(() => draw.draw('g1', { ...pool('custom', allSources('classic')), allowRepeat: true }))).toBe('NO_PHRASES')
    // The pair it/facile exists in both audiences: each one counts only its own records.
    const facile = [{ language: 'it', difficulty: 'facile' }]
    expect([draw.eligibleCount(pool('classic', facile)), draw.eligibleCount(pool('junior', facile))]).toEqual([1050, 493])
  }, 120_000)

  it('the 67 Junior/Classic coincidences count as already played in the same game', () => {
    const db = freshDb()
    const draw = createPhraseDraw({ db, clock, random: seeded(11), catalog })
    const classicKeys = new Map(catalog.phrases.filter((p) => p.audience === 'classic').map((p) => [p.textKey, p]))
    const shared = catalog.phrases.filter((p) => p.audience === 'junior' && classicKeys.has(p.textKey))
    expect(shared).toHaveLength(67)
    const before = draw.availability('g1', pool('classic'))
    for (const junior of shared) db.prepare("INSERT INTO phrase_usage (game_id, phrase_id, use_count) VALUES ('g1', ?, 1)").run(junior.id)
    const after = draw.availability('g1', pool('classic'))
    expect(before.unusedInGame - after.unusedInGame).toBe(new Set(shared.map((p) => p.textKey)).size)
    // And a Classic draw never returns one of them.
    const blocked = new Set(shared.map((p) => p.textKey))
    for (let i = 0; i < 300; i++) expect(blocked.has(draw.draw('g1', { ...pool('classic'), allowRepeat: false }).textKey)).toBe(false)
  }, 120_000)

  it('keeps the proportional weighting on the real catalog (five languages and IT+EN)', () => {
    const measure = (languages: string[], draws: number) => {
      const db = freshDb()
      const draw = createPhraseDraw({ db, clock, random: seeded(42), catalog })
      const filter = { ...pool('classic', classicLang(languages)), allowRepeat: false }
      const counts: Record<string, number> = {}
      for (let i = 0; i < draws; i++) {
        db.prepare('DELETE FROM phrase_usage').run()
        const language = draw.draw('g1', filter).language
        counts[language] = (counts[language] ?? 0) + 1
      }
      return Object.fromEntries(Object.entries(counts).sort().map(([k, v]) => [k, Math.round((v / draws) * 1000) / 10]))
    }
    const five = measure(['it', 'en', 'es', 'fr', 'de'], 3000)
    const expected: Record<string, number> = { it: 51.7, en: 17.2, es: 10.3, fr: 10.3, de: 10.3 }
    for (const [language, share] of Object.entries(expected)) expect(Math.abs((five[language] ?? 0) - share), language).toBeLessThan(3)
    const two = measure(['it', 'en'], 3000)
    expect(Math.abs((two.it ?? 0) - 75)).toBeLessThan(3)
    if (process.env.POOL_SHARES) console.log('REAL SHARES five', JSON.stringify(five), 'it+en', JSON.stringify(two))
  }, 180_000)

  it('the Host summary of the whole catalog is cheap enough for every snapshot', () => {
    const started = performance.now()
    for (let i = 0; i < 10; i++) summarizeCatalog(catalog.phrases, new Set())
    expect((performance.now() - started) / 10).toBeLessThan(150)
  })

  it('availability answers a five-language selection fast enough for interactive use', () => {
    const draw = createPhraseDraw({ db: freshDb(), clock, random: seeded(3), catalog })
    const started = performance.now()
    for (let i = 0; i < 20; i++) draw.availability('g1', pool('classic'))
    expect((performance.now() - started) / 20).toBeLessThan(150)
  })
})

describe('audience x filter matrix on the shipped catalogs (expected computed from the record fields)', () => {
  type Rule = (p: (typeof catalog.phrases)[number]) => boolean
  const sel = (...pairs: Array<[string, string]>): PoolFilter['sources'] => pairs.map(([language, difficulty]) => ({ language, difficulty }))
  const rows: Array<{ audience: PoolFilter['audience']; label: string; filter: Partial<PoolFilter> & { sources: PoolFilter['sources'] }; expected: Rule }> = [
    { audience: 'classic', label: 'it/facile', filter: { sources: sel(['it', 'facile']) }, expected: (p) => p.audience === 'classic' && p.language === 'it' && p.difficulty === 'facile' },
    { audience: 'classic', label: 'it/facile+media+difficile', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']) }, expected: (p) => p.audience === 'classic' && p.language === 'it' },
    { audience: 'classic', label: 'en easy', filter: { sources: sel(['en', 'easy']) }, expected: (p) => p.audience === 'classic' && p.language === 'en' && p.difficulty === 'easy' },
    { audience: 'classic', label: 'IT+EN all difficulties', filter: { sources: classicLang(['it', 'en']) }, expected: (p) => p.audience === 'classic' && ['it', 'en'].includes(p.language) },
    { audience: 'classic', label: 'five languages all difficulties', filter: { sources: classicLang(['it', 'en', 'es', 'fr', 'de']) }, expected: (p) => p.audience === 'classic' },
    { audience: 'classic', label: 'de hard (no Junior)', filter: { sources: sel(['de', 'hard']) }, expected: (p) => p.audience === 'classic' && p.language === 'de' && p.difficulty === 'hard' },
    { audience: 'junior', label: 'it all difficulties', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']) }, expected: (p) => p.audience === 'junior' },
    { audience: 'junior', label: 'it/facile', filter: { sources: sel(['it', 'facile']) }, expected: (p) => p.audience === 'junior' && p.difficulty === 'facile' },
    { audience: 'junior', label: 'it all, ageBand 6-8', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']), ageBand: '6-8' }, expected: (p) => p.audience === 'junior' && p.ageBand === '6-8' },
    { audience: 'junior', label: 'it all, ageBand 9-11', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']), ageBand: '9-11' }, expected: (p) => p.audience === 'junior' && p.ageBand === '9-11' },
    { audience: 'junior', label: 'it all, ageBand 12-14', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']), ageBand: '12-14' }, expected: (p) => p.audience === 'junior' && p.ageBand === '12-14' },
    { audience: 'junior', label: 'en easy (no fallback to Classic)', filter: { sources: sel(['en', 'easy']) }, expected: () => false },
    { audience: 'family', label: 'it all difficulties', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']) }, expected: (p) => p.audience === 'junior' && p.familyEligible },
    { audience: 'family', label: 'it/facile', filter: { sources: sel(['it', 'facile']) }, expected: (p) => p.audience === 'junior' && p.familyEligible && p.difficulty === 'facile' },
    { audience: 'family', label: 'it all, ageBand 6-8', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']), ageBand: '6-8' }, expected: (p) => p.audience === 'junior' && p.familyEligible && p.ageBand === '6-8' },
    { audience: 'family', label: 'de easy (no fallback to Classic)', filter: { sources: sel(['de', 'easy']) }, expected: () => false },
    { audience: 'custom', label: 'it all difficulties (no personal content)', filter: { sources: sel(['it', 'facile'], ['it', 'media'], ['it', 'difficile']) }, expected: (p) => p.catalog === 'personal' },
    { audience: 'custom', label: 'five languages (no personal content)', filter: { sources: classicLang(['it', 'en', 'es', 'fr', 'de']) }, expected: (p) => p.catalog === 'personal' }
  ]

  it('every audience admits exactly its own records for every filter', () => {
    const draw = createPhraseDraw({ db: freshDb(), clock, random: seeded(5), catalog })
    const lines = ['source,audience,filter,expected_pool,observed_eligible,status']
    for (const row of rows) {
      const filter: PoolFilter = { audience: row.audience, sources: row.filter.sources, tags: row.filter.tags ?? [], ageBand: row.filter.ageBand ?? null }
      const inSources = (p: (typeof catalog.phrases)[number]) => filter.sources.some((s) => s.language === p.language && s.difficulty === p.difficulty)
      const expected = catalog.phrases.filter((p) => row.expected(p) && inSources(p)).length
      const observed = draw.availability('g1', filter).eligible
      lines.push(`real,${row.audience},"${row.label}",${expected},${observed},${observed === expected ? 'PASS' : 'FAIL'}`)
      expect(observed, `${row.audience} ${row.label}`).toBe(expected)
    }
    if (process.env.POOL_MATRIX_OUT_REAL) writeFileSync(process.env.POOL_MATRIX_OUT_REAL, lines.join('\n') + '\n')
  })
})
