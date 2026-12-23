import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { StoredPhrase } from '../../shared/content/editor'
import Database from 'better-sqlite3'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness } from '../support/content-import'

/**
 * Upgrade from an RC2 data directory with
 * hand-written phrase files (no editor metadata) gets the five official
 * Classic catalogs on the first 2.1 start. Personal records, customizations,
 * exclusions, ids, history and explicit preferences are preserved; the start
 * writes nothing and a second start gives the same result; a catalog the user
 * switches off stays off across later updates; Junior and Family are never
 * part of the Classic pool.
 */

const temp = useTempDirs()
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const CLASSIC_IDS = ['classic-it', 'classic-en', 'classic-es', 'classic-fr', 'classic-de']
const CLASSIC_TOTAL = 5800
// Every migration of the tree was already part of 2.0.0-rc.2 (0001..0012): this is an RC2 database schema.
const migrations = parseMigrations(readMigrationDirectory(join(REPO, 'database', 'migrations')))
const PLANS = JSON.stringify({ series: 'casa', plans: [{ mode: 'classic', rounds: 3 }] })

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const writeJson = (root: string, path: string, value: unknown) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`)
}
function digests(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true }).map(String)) {
    const path = join(dir, entry)
    if (statSync(path).isFile()) result[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return result
}
/** A shipped application tree (one per "version": the update installs a new copy). */
function release(): string {
  const root = temp.create()
  for (const part of [['examples', 'phrases'], ['examples', 'wheels'], ['catalogs']]) cpSync(join(REPO, ...part), join(root, ...part), { recursive: true })
  return join(root, 'examples')
}

function rc2HandWritten(): { dataDir: string; customized: StoredPhrase; excluded: StoredPhrase; personal: StoredPhrase[] } {
  const dataDir = temp.create()
  const facile = readJson<StoredPhrase[]>(join(REPO, 'examples', 'phrases', 'it', 'facile.json'))
  const customized = { ...facile[0]!, text: 'Testo scritto a mano dal gestore' }
  const excluded = { ...facile[1]!, enabled: false }
  const personal: StoredPhrase[] = [
    { id: 'casa-000001', text: 'La torta della nonna', tags: ['famiglia'], hints: [{ id: 'h1', text: 'Dolce', enabled: true }], enabled: true, notes: 'scritta a mano' },
    { id: 'casa-000002', text: 'Il gatto sul divano', tags: ['casa'], hints: [], enabled: true, notes: null }
  ]
  writeJson(dataDir, 'phrases/it/facile.json', [customized, excluded, ...personal])
  writeJson(dataDir, 'phrases/en/easy.json', [{ id: 'home-en-1', text: 'Sunday roast', tags: ['home'], hints: [], enabled: true, notes: null }])
  // A real RC2 database with history (a finished game) and the host's saved plans, not an opaque file.
  const db = openDatabase(join(dataDir, 'scattafrase.sqlite'))
  applyMigrations(db, migrations)
  db.prepare(`INSERT INTO games (id, status, created_at, ended_at, lobby_code) VALUES ('rc2-game', 'finished', '2026-12-01T20:00:00.000Z', '2026-12-01T21:00:00.000Z', NULL)`).run()
  db.prepare('INSERT INTO host_plans (game_id, revision, plans_json) VALUES (?, 1, ?)').run('rc2-game', PLANS)
  closeDatabase(db)
  return { dataDir, customized, excluded, personal }
}

describe('RC2 data directory with hand-written phrase files (upgrade to 2.1)', () => {
  it('first 2.1 start: the five Classic catalogs are on, every personal choice is kept, nothing is written; a second start is identical', () => {
    const { dataDir, customized, excluded, personal } = rc2HandWritten()
    const before = digests(dataDir)
    const runs = [release(), release()].map((examples) => {
      const h = createHarness(dataDir, { examples })
      expect(digests(dataDir)).toEqual(before)
      const phrases = h.live.phrases.phrases
      const classicOfficial = phrases.filter((phrase) => CLASSIC_IDS.includes(phrase.catalog) && phrase.origin === 'official')
      // All five catalogs present; the two hand-written copies of official ids replace their official versions.
      expect(new Set(classicOfficial.map((phrase) => phrase.catalog))).toEqual(new Set(CLASSIC_IDS))
      expect(classicOfficial.length).toBe(CLASSIC_TOTAL - 2)
      expect(h.live.phrases.byId(customized.id)).toMatchObject({ origin: 'modified', text: 'TESTO SCRITTO A MANO DAL GESTORE' })
      expect(h.live.phrases.byId(excluded.id)).toBeUndefined()
      for (const own of [...personal.map((phrase) => phrase.id), 'home-en-1']) expect(h.live.phrases.byId(own)).toMatchObject({ id: own, origin: 'personal', audience: 'classic' })
      // Junior and Family stay explicit selections: no personal or Classic record carries them.
      expect(phrases.filter((phrase) => phrase.origin === 'personal' && (phrase.audience !== 'classic' || phrase.familyEligible))).toEqual([])
      expect(phrases.filter((phrase) => phrase.audience === 'junior').every((phrase) => phrase.catalog === 'junior-it')).toBe(true)
      return phrases.map((phrase) => `${phrase.id}:${phrase.origin}:${phrase.catalog}:${phrase.text}`).sort()
    })
    expect(runs[1]).toEqual(runs[0])
    // History and plans are still readable after both starts (and the database file was never written: digests above).
    const db = new Database(join(dataDir, 'scattafrase.sqlite'), { readonly: true })
    try {
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(db.prepare("SELECT id, status, ended_at FROM games").all()).toEqual([{ id: 'rc2-game', status: 'finished', ended_at: '2026-12-01T21:00:00.000Z' }])
      expect(db.prepare('SELECT revision, plans_json FROM host_plans WHERE game_id = ?').get('rc2-game')).toEqual({ revision: 1, plans_json: PLANS })
    } finally {
      db.close()
    }
  })

  it('a Classic catalog switched off by the user stays off after later updates and restarts', () => {
    const { dataDir, personal } = rc2HandWritten()
    const first = createHarness(dataDir, { examples: release() })
    first.editor.toggleCatalog({ catalog: 'classic-fr', enabled: false, revision: first.editor.view().revision }, ACTOR)
    expect(first.live.phrases.phrases.some((phrase) => phrase.catalog === 'classic-fr')).toBe(false)
    const after = digests(dataDir)
    for (let update = 0; update < 2; update += 1) {
      const next = createHarness(dataDir, { examples: release() })
      expect(next.live.phrases.phrases.some((phrase) => phrase.catalog === 'classic-fr')).toBe(false)
      expect(next.live.phrases.phrases.filter((phrase) => phrase.catalog === 'classic-en').length).toBe(1000)
      expect(next.live.phrases.byId(personal[0]!.id)).toMatchObject({ origin: 'personal' })
      expect(digests(dataDir)).toEqual(after)
    }
  })
})
