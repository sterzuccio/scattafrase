import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { StoredPhrase } from '../../shared/content/editor'
import { CLASSIFICATION_FILE, OVERRIDES_FILE } from '../../server/lib/content/classification'
import { contentFingerprint } from '../../server/lib/content/lineage'
import { EDITOR_META_FILE, emptyEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness, encode, importFile, REAL_EXAMPLES_DIR, syntheticBundle, type Harness } from '../support/content-import'

/**
 * Migration matrix: data directories as earlier versions leave them, opened
 * by this version with the real catalogs. For every scenario: the first start
 * writes nothing, keeps every personal choice and gives the expected pool; a
 * second start is identical (idempotent). Complements content-migration.test.ts
 * and content-migration-rc2-handwritten.test.ts (detailed single scenarios).
 * Synthetic personal records; official records copied from the repository.
 * `SF_MIGRATION_MATRIX_OUT`: optional CSV path for the evidence.
 */

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const temp = useTempDirs()
const OUT = process.env.SF_MIGRATION_MATRIX_OUT
const TOTAL = 7300

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const writeJson = (root: string, path: string, value: unknown) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`)
}
const itFile = (difficulty: string) => readJson<StoredPhrase[]>(join(REPO, 'examples', 'phrases', 'it', `${difficulty}.json`))
type Group = { language: string; difficulty: string; phrases: StoredPhrase[] }
const classicGroups = (language: string) => readJson<{ phrases: Group[] }>(join(REPO, 'catalogs', 'classic', `scattafrase-content.${language}.json`)).phrases
const meta = (retired: string[] = [], managed = true) => JSON.parse(serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: managed, wheels: false }, retired: { phrases: retired, hints: [], wheels: [] } }))
const personal = (id: string, text: string): StoredPhrase => ({ id, text, tags: ['personale'], hints: [{ id: 'h1', text: 'Aiuto', enabled: true }], enabled: true, notes: null })
const wheel = { id: 'serata', name: 'Serata', segments: [{ id: 's1', type: 'money', value: 100 }, { id: 's2', type: 'money', value: 200 }] }

function digests(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true }).map(String)) {
    const path = join(dir, entry)
    if (statSync(path).isFile()) out[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return out
}

function state(h: Harness) {
  const phrases = h.live.phrases.phrases
  const view = h.editor.view()
  const count = (predicate: (phrase: (typeof phrases)[number]) => boolean) => phrases.filter(predicate).length
  return {
    playable: phrases.length,
    official: count((phrase) => phrase.origin === 'official'),
    modified: count((phrase) => phrase.origin === 'modified'),
    personal: count((phrase) => phrase.origin === 'personal'),
    classic: count((phrase) => phrase.audience === 'classic'),
    junior: count((phrase) => phrase.audience === 'junior'),
    family: count((phrase) => phrase.familyEligible),
    hidden: view.phrases.hidden.length,
    disabled: view.phrases.catalogs.filter((catalog) => !catalog.enabled).map((catalog) => catalog.id).sort().join('+') || '-',
    wheels: h.live.wheels.wheels.length,
    ids: createHash('sha256').update(phrases.map((phrase) => `${phrase.id}|${phrase.origin}|${phrase.audience}|${phrase.ageBand}|${phrase.familyEligible}|${phrase.text}|${phrase.hints.map((hint) => hint.text).join('/')}`).sort().join('\n')).digest('hex').slice(0, 16)
  }
}

type Scenario = { name: string; build: () => string; expect: (s: ReturnType<typeof state>, h: Harness) => void }

const facile = itFile('facile')
const media = itFile('media')
const difficile = itFile('difficile')
const en = classicGroups('en')
const de = classicGroups('de')

const SCENARIOS: Scenario[] = [
  {
    name: 'fresh',
    build: () => temp.create(),
    expect: (s) => expect(s).toMatchObject({ playable: TOTAL, official: TOTAL, personal: 0, classic: 5800, junior: 1500, family: 1301, hidden: 0, disabled: '-' })
  },
  {
    name: 'rc1 (editor copy of the Italian examples, no change)',
    build: () => {
      const dir = temp.create()
      writeJson(dir, 'phrases/it/facile.json', facile)
      writeJson(dir, 'phrases/it/media.json', media)
      writeJson(dir, 'phrases/it/difficile.json', difficile)
      writeJson(dir, EDITOR_META_FILE, meta())
      writeFileSync(join(dir, 'scattafrase.sqlite'), 'database of the earlier release (opaque)')
      return dir
    },
    expect: (s) => expect(s).toMatchObject({ playable: TOTAL, official: TOTAL, modified: 0, personal: 0, hidden: 0 })
  },
  {
    name: 'rc2 with editor (customized, deleted, personal, wheel, content backup)',
    build: () => {
      const dir = temp.create()
      writeJson(dir, 'phrases/it/facile.json', [{ ...facile[0]!, text: 'Testo cambiato dal gestore' }, ...facile.slice(2), personal('it-facile-900001', 'Frase creata nell editor')])
      writeJson(dir, 'phrases/it/media.json', media)
      writeJson(dir, 'phrases/it/difficile.json', difficile)
      writeJson(dir, EDITOR_META_FILE, meta([facile[1]!.id]))
      writeJson(dir, 'wheels/serata.json', wheel)
      writeJson(dir, 'backups/content/20261001T200000000Z-abcdef/manifest.json', { note: 'opaque' })
      return dir
    },
    expect: (s, h) => {
      expect(s).toMatchObject({ playable: TOTAL - 1 + 1, modified: 1, personal: 1, hidden: 1 })
      expect(h.live.phrases.byId(facile[0]!.id)?.text).toBe('TESTO CAMBIATO DAL GESTORE')
      expect(h.live.wheels.byId('serata')).toBeDefined()
    }
  },
  {
    name: 'rc2 with hand-written files (no editor metadata)',
    build: () => {
      const dir = temp.create()
      writeJson(dir, 'phrases/it/serata.json', [personal('mia-001', 'Prima frase a mano'), personal('mia-002', 'Seconda frase a mano')])
      writeJson(dir, 'phrases/en/party.json', [personal('mine-001', 'Handwritten phrase')])
      return dir
    },
    expect: (s) => expect(s).toMatchObject({ playable: TOTAL + 3, official: TOTAL, personal: 3, classic: 5800 + 3, hidden: 0, disabled: '-' })
  },
  {
    name: 'v1-r2 imported by hand (earlier version of a record, retired EN id)',
    build: () => {
      const dir = temp.create()
      const record = en[0]!.phrases[0]!
      const earlier = { ...record, hints: record.hints.map((hint, index) => (index === 0 ? { ...hint, text: `${hint.text} (precedente)` } : hint)) }
      // A retired id of the English catalog, kept by the user as a personal record.
      const retired = personal('sf-en-135da8287797a4', 'A retired English phrase')
      writeJson(dir, `phrases/en/${en[0]!.difficulty}.json`, [earlier, retired])
      return dir
    },
    expect: (s, h) => {
      expect(s.playable).toBe(TOTAL + 1)
      // The earlier version is not a customization: it is a copy the user never edited, or kept as written (never lost).
      expect(h.live.phrases.byId('sf-en-135da8287797a4')).toMatchObject({ catalog: 'personal' })
    }
  },
  {
    name: 'v1-r3 imported by hand (identical copies)',
    build: () => {
      const dir = temp.create()
      for (const group of de) writeJson(dir, `phrases/de/${group.difficulty}.json`, group.phrases)
      return dir
    },
    expect: (s) => expect(s).toMatchObject({ playable: TOTAL, official: TOTAL, modified: 0, personal: 0 })
  },
  {
    name: 'custom configuration (personal Junior record, customization with base, personal wheel)',
    build: () => {
      const dir = temp.create()
      const custom = { ...media[0]!, notes: 'nota del gestore' }
      writeJson(dir, 'phrases/it/media.json', [custom])
      writeJson(dir, 'phrases/it/famiglia.json', [personal('it-famiglia-000001', 'La torta di compleanno')])
      writeJson(dir, OVERRIDES_FILE, { format: 'scattafrase-overrides', version: 1, base: { [custom.id]: contentFingerprint(media[0]!) } })
      writeJson(dir, CLASSIFICATION_FILE, { format: 'scattafrase-classification', version: 1, phrases: { 'it-famiglia-000001': { audience: 'junior', ageBand: '6-8', familyEligible: true } }, disabledCatalogs: [] })
      writeJson(dir, EDITOR_META_FILE, meta([], false))
      writeJson(dir, 'wheels/serata.json', wheel)
      return dir
    },
    expect: (s, h) => {
      expect(s).toMatchObject({ playable: TOTAL + 1, modified: 1, personal: 1, junior: 1501, family: 1302 })
      expect(h.live.phrases.byId('it-famiglia-000001')).toMatchObject({ audience: 'junior', ageBand: '6-8', familyEligible: true })
    }
  },
  {
    name: 'disabled catalogs (Classic FR and Junior off)',
    build: () => {
      const dir = temp.create()
      writeJson(dir, CLASSIFICATION_FILE, { format: 'scattafrase-classification', version: 1, phrases: {}, disabledCatalogs: ['classic-fr', 'junior-it'] })
      return dir
    },
    expect: (s) => expect(s).toMatchObject({ playable: TOTAL - 600 - 1500, junior: 0, family: 0, disabled: 'classic-fr+junior-it' })
  },
  {
    name: 'after an editor backup and restore',
    build: () => {
      const dir = temp.create()
      writeJson(dir, 'phrases/it/serata.json', [personal('mia-001', 'Prima frase a mano')])
      const h = createHarness(dir, { examples: REAL_EXAMPLES_DIR })
      // A change (backed up first), then the restore of that backup: back to the state before the change.
      importFile(h, encode(syntheticBundle(3, { language: 'it', prefix: 'dopo' })))
      const backup = h.editor.listBackups().backups.at(-1)!
      h.editor.restoreBackup({ id: backup.id, revision: h.editor.view().revision }, ACTOR)
      return dir
    },
    expect: (s, h) => {
      expect(s).toMatchObject({ playable: TOTAL + 1, personal: 1 })
      expect(h.live.phrases.byId('dopo-000000')).toBeUndefined()
    }
  }
]

function record(row: Record<string, string | number>): void {
  if (!OUT) return
  if (!existsSync(OUT)) writeFileSync(OUT, `${Object.keys(row).join(',')}\n`)
  appendFileSync(OUT, `${Object.values(row).map((value) => String(value).replaceAll(',', ';')).join(',')}\n`)
}

describe('migration matrix: first start and second start', () => {
  for (const scenario of SCENARIOS) {
    it(scenario.name, { timeout: 60_000 }, () => {
      const dataDir = scenario.build()
      const before = digests(dataDir)
      const first = createHarness(dataDir, { examples: REAL_EXAMPLES_DIR })
      const one = state(first)
      expect(first.live.phrases.issues).toEqual([])
      scenario.expect(one, first)
      // Loading never writes.
      expect(digests(dataDir)).toEqual(before)
      const second = createHarness(dataDir, { examples: REAL_EXAMPLES_DIR })
      const two = state(second)
      expect(two).toEqual(one)
      expect(digests(dataDir)).toEqual(before)
      record({ scenario: scenario.name, ...one, filesWritten: 0, secondStart: 'identical', result: 'PASS' })
    })
  }
})
