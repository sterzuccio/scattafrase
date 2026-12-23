import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { AGE_BANDS, PLAY_AUDIENCES, admits, textKey, type AgeBand, type PlayAudience, type PoolFilter } from '../../shared/content/catalog'
import type { HostAudienceSummary, HostCatalog } from '../../shared/game/contract'
import { canonicalAnswer, catalogText } from '../../shared/game/phrase'
import { createSeededRandom } from '../../shared/random'
import type { CatalogPhrase, PhraseCatalog } from '../../server/lib/content/phrases'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { summarizeCatalog } from '../../server/lib/game/audience-summary'
import { createPhraseDraw } from '../../server/lib/game/phrase-draw'
import { useTempDirs } from '../support/temp-dir'

/**
 * Game history and engine cost: counts, availability and the Host summary
 * read only the usage of the current game; a draw reads the global history of
 * its candidates only. Checked by rows read and query plans (never by time),
 * on a real migrated database with a long synthetic history.
 */

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

const clock = createManualClock(Date.UTC(2026, 11, 1))

function phrase(id: string, language: string, difficulty: string, text: string, extra: Partial<CatalogPhrase> = {}): CatalogPhrase {
  const normalized = catalogText(text, language)
  return {
    id, language, difficulty, text: normalized, tags: ['t'], hints: [], audience: 'classic', ageBand: null, familyEligible: false,
    catalog: `classic-${language}` as CatalogPhrase['catalog'], origin: 'official', textKey: textKey(language, canonicalAnswer(normalized, language)), ...extra
  }
}
const catalogOf = (phrases: CatalogPhrase[]): PhraseCatalog => {
  const index = new Map(phrases.map((p) => [p.id, p]))
  return { origin: 'data', phrases, issues: [], byId: (id) => index.get(id) }
}

/** 600 Italian + 400 English records. */
const PHRASES = [
  ...Array.from({ length: 600 }, (_, i) => phrase(`it-${i}`, 'it', i % 2 ? 'facile' : 'media', `Frase numero ${i}`)),
  ...Array.from({ length: 400 }, (_, i) => phrase(`en-${i}`, 'en', 'easy', `Phrase number ${i}`))
]

/** Database with `games` ended games of 10 used phrases each, plus the current game `g`. */
function database(games: number): SqliteDatabase {
  const db = openDatabase(join(temp.create(), 'history.sqlite'))
  open.push(db)
  applyMigrations(db, migrations)
  db.transaction(() => {
    const game = db.prepare("INSERT INTO games (id, status, created_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')")
    const usage = db.prepare('INSERT INTO phrase_usage (game_id, phrase_id, use_count, first_used_at, last_used_at) VALUES (?, ?, 1, NULL, NULL)')
    for (let g = 0; g < games; g += 1) {
      game.run(`old-${g}`, 'finished')
      for (let k = 0; k < 10; k += 1) usage.run(`old-${g}`, PHRASES[(g * 37 + k * 101) % PHRASES.length]!.id)
    }
    game.run('g', 'running')
  })()
  return db
}

/** Rows returned by the statements of `run` (better-sqlite3 statement methods wrapped for the call). */
function rowsRead(db: SqliteDatabase, run: () => void): { queries: number; rows: number } {
  const proto = Object.getPrototypeOf(db.prepare('SELECT 1')) as Record<string, (...args: unknown[]) => unknown>
  const saved = { all: proto.all!, get: proto.get! }
  const seen = { queries: 0, rows: 0 }
  proto.all = function (this: unknown, ...args: unknown[]) {
    seen.queries += 1
    const result = saved.all.apply(this, args) as unknown[]
    seen.rows += result.length
    return result
  }
  proto.get = function (this: unknown, ...args: unknown[]) {
    seen.queries += 1
    const result = saved.get.apply(this, args)
    if (result !== undefined) seen.rows += 1
    return result
  }
  try {
    run()
  } finally {
    proto.all = saved.all
    proto.get = saved.get
  }
  return seen
}

const FILTER: PoolFilter = { audience: 'classic', sources: [{ language: 'it', difficulty: 'facile' }], tags: [], ageBand: null }

describe('the cost of the game actions does not follow the history', () => {
  it('counts, availability and the summary keys read only this game; a draw reads its candidates only', () => {
    const measure = (games: number) => {
      const db = database(games)
      const draw = createPhraseDraw({ db, clock, random: createSeededRandom(5), catalog: catalogOf(PHRASES) })
      for (let i = 0; i < 5; i += 1) draw.draw('g', { ...FILTER, allowRepeat: false })
      return {
        availability: rowsRead(db, () => draw.availability('g', FILTER)),
        unused: rowsRead(db, () => draw.unusedCount('g', FILTER)),
        keys: rowsRead(db, () => draw.usedKeys('g')),
        draw: rowsRead(db, () => draw.draw('g', { ...FILTER, allowRepeat: false }))
      }
    }
    const fresh = measure(0)
    const long = measure(2_000)
    // Only the five phrases of this game, whatever the history (20,000 rows of other games).
    expect(long.availability).toEqual(fresh.availability)
    expect(long.unused).toEqual(fresh.unused)
    expect(long.keys).toEqual({ queries: 1, rows: 5 })
    // A draw: this game's rows plus at most one aggregated row per candidate (300 Italian "facile").
    expect(long.draw.rows).toBeLessThanOrEqual(5 + 300)
  })

  it('the queries use the primary key and the phrase index, never a scan of every game', () => {
    const db = database(50)
    const plan = (sql: string, ...args: unknown[]) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>).map((row) => row.detail).join(' | ')
    expect(plan('SELECT phrase_id AS phraseId, use_count AS game FROM phrase_usage WHERE game_id = ?', 'g')).toMatch(/SEARCH phrase_usage USING INDEX sqlite_autoindex_phrase_usage_1 \(game_id=\?\)/)
    const global = plan('SELECT phrase_id AS phraseId, SUM(use_count) AS global FROM phrase_usage WHERE phrase_id IN (SELECT value FROM json_each(?)) GROUP BY phrase_id', '["it-1"]')
    expect(global).toMatch(/SEARCH phrase_usage USING INDEX idx_phrase_usage_phrase \(phrase_id=\?\)/)
    expect(global).not.toMatch(/SCAN phrase_usage/)
  })

  it('anti-repetition and the global tie-break are unchanged: the least used phrase overall is drawn first', () => {
    const db = database(0)
    const few = [phrase('a', 'it', 'facile', 'Alfa'), phrase('b', 'it', 'facile', 'Beta'), phrase('c', 'it', 'facile', 'Gamma')]
    // Other games used "a" twice and "b" once: "c" first, then "b", then "a"; never twice in the game.
    db.prepare("INSERT INTO games (id, status, created_at) VALUES ('x', 'finished', '2026-01-01T00:00:00.000Z')").run()
    db.prepare("INSERT INTO phrase_usage (game_id, phrase_id, use_count) VALUES ('x', 'a', 2), ('x', 'b', 1)").run()
    const draw = createPhraseDraw({ db, clock, random: createSeededRandom(9), catalog: catalogOf(few) })
    const order = [1, 2, 3].map(() => draw.draw('g', { ...FILTER, allowRepeat: false }).id)
    expect(order).toEqual(['c', 'b', 'a'])
    expect(() => draw.draw('g', { ...FILTER, allowRepeat: false })).toThrow()
    // Same text under another id counts as played (textual key).
    const twin = [...few, phrase('a2', 'it', 'facile', 'alfa')]
    const again = createPhraseDraw({ db, clock, random: createSeededRandom(9), catalog: catalogOf(twin) })
    expect(again.unusedCount('g', FILTER)).toBe(0)
  })
})

/** The summary as computed before the per-catalog plan (reference). */
function referenceSummary(phrases: readonly CatalogPhrase[], used: ReadonlySet<string>): Pick<HostCatalog, 'sources' | 'audiences'> {
  type Group = { total: number; unused: Set<string> }
  const group = (): Group => ({ total: 0, unused: new Set() })
  const bump = (target: Group, p: CatalogPhrase) => {
    target.total += 1
    if (!used.has(p.textKey)) target.unused.add(p.textKey)
  }
  const getOrAdd = <K, V>(map: Map<K, V>, key: K, make: () => V): V => map.get(key) ?? map.set(key, make()).get(key)!
  const audiences = {} as Record<PlayAudience, HostAudienceSummary>
  for (const audience of PLAY_AUDIENCES) {
    const all = group()
    const languages = new Map<string, { total: number; difficulties: Map<string, Group> }>()
    const bands = new Map<AgeBand, Group>()
    const tags = new Map<string, Group>()
    for (const p of phrases) {
      if (!admits(p, { audience, sources: [{ language: p.language, difficulty: p.difficulty }], tags: [], ageBand: null })) continue
      bump(all, p)
      const language = getOrAdd(languages, p.language, () => ({ total: 0, difficulties: new Map<string, Group>() }))
      language.total += 1
      bump(getOrAdd(language.difficulties, p.difficulty, group), p)
      if (p.ageBand && (audience === 'junior' || audience === 'family')) bump(getOrAdd(bands, p.ageBand, group), p)
      for (const tag of new Set(p.tags)) bump(getOrAdd(tags, tag, group), p)
    }
    audiences[audience] = {
      available: all.total > 0,
      total: all.total,
      unusedInGame: all.unused.size,
      languages: [...languages.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([language, value]) => ({
        language,
        total: value.total,
        difficulties: [...value.difficulties.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([difficulty, g]) => ({ difficulty, total: g.total, unusedInGame: g.unused.size }))
      })),
      ageBands: (['6-8', '9-11', '12-14'] as AgeBand[]).filter((band) => bands.has(band)).map((band) => ({ ageBand: band, total: bands.get(band)!.total, unusedInGame: bands.get(band)!.unused.size })),
      tags: [...tags.entries()].sort(([a], [b]) => a.localeCompare(b, 'it')).map(([tag, g]) => ({ tag, total: g.total, unusedInGame: g.unused.size }))
    }
  }
  const sources = new Map<string, HostCatalog['sources'][number]>()
  for (const p of phrases) {
    if (p.audience !== 'classic') continue
    const key = `${p.language}/${p.difficulty}`
    const source = sources.get(key) ?? { language: p.language, difficulty: p.difficulty, total: 0, unusedInGame: 0, tags: [], countsByTag: Object.create(null) as HostCatalog['sources'][number]['countsByTag'] }
    const unused = !used.has(p.textKey)
    source.total += 1
    if (unused) source.unusedInGame += 1
    for (const tag of new Set(p.tags)) {
      const counts = (source.countsByTag[tag] ??= { total: 0, unusedInGame: 0 })
      counts.total += 1
      if (unused) counts.unusedInGame += 1
    }
    sources.set(key, source)
  }
  return {
    audiences,
    sources: [...sources.values()].map((s) => ({ ...s, tags: Object.keys(s.countsByTag).sort((a, b) => a.localeCompare(b, 'it')) })).sort((a, b) => a.language.localeCompare(b.language) || a.difficulty.localeCompare(b.difficulty))
  }
}

describe('Host catalog summary computed once per catalog version', () => {
  it('equals the per-record computation for random catalogs and played keys (same JSON)', () => {
    const random = createSeededRandom(17)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random.next() * list.length)]!
    for (let round = 0; round < 25; round += 1) {
      const phrases: CatalogPhrase[] = []
      for (let i = 0; i < 400; i += 1) {
        const language = pick(['it', 'en', 'de'])
        const junior = language === 'it' && random.next() < 0.3
        const personal = random.next() < 0.2
        phrases.push(
          phrase(`r${round}-${i}`, language, pick(['facile', 'media', 'easy']), `Testo ${Math.floor(random.next() * 250)}`, {
            tags: Array.from({ length: 1 + Math.floor(random.next() * 3) }, () => pick(['animali', 'cibo', 'sport', 'casa', 'animali'])),
            audience: junior ? 'junior' : 'classic',
            ageBand: junior ? pick(AGE_BANDS) : null,
            familyEligible: junior && random.next() < 0.5,
            catalog: personal ? 'personal' : junior ? 'junior-it' : (`classic-${language}` as CatalogPhrase['catalog']),
            origin: personal ? 'personal' : 'official'
          })
        )
      }
      for (const size of [0, 3, 40, 300]) {
        const used = new Set(Array.from({ length: size }, () => pick(phrases).textKey))
        expect(JSON.stringify(summarizeCatalog(phrases, used))).toBe(JSON.stringify(referenceSummary(phrases, used)))
      }
    }
  })

  it('a reloaded catalog (new list) or a list changed in place is never summarized from the old plan', () => {
    const phrases = [phrase('a', 'it', 'facile', 'Uno'), phrase('b', 'it', 'facile', 'Due')]
    expect(summarizeCatalog(phrases, new Set()).audiences.classic.total).toBe(2)
    const reloaded = [...phrases, phrase('c', 'it', 'facile', 'Tre')]
    expect(summarizeCatalog(reloaded, new Set()).audiences.classic.total).toBe(3)
    phrases.splice(0, 1)
    expect(summarizeCatalog(phrases, new Set()).audiences.classic.total).toBe(1)
  })
})
