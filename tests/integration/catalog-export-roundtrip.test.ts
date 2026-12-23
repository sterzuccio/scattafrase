import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EditorContentView, EditorPhrase } from '../../shared/content/editor'
import { createHarness, importFile, encode, REAL_EXAMPLES_DIR, LEGACY_EXAMPLES_DIR, ACTOR, type Harness } from '../support/content-import'

/**
 * Full export / re-import cycle of the editor with the real catalogs (7,300
 * shipped solutions): the editor exports every record it shows, the file is
 * imported into an isolated data directory, exported again and imported once
 * more. The semantic content (ids, text, language, difficulty, tags, hints,
 * audience, age band, Family flag, origin) must be the same after each step,
 * together with the three historical Junior ids, personal records,
 * customizations, classifications, hidden official records and content backups.
 * Each property is its own test so a loss is reported precisely.
 * Synthetic personal data only. The dedicated 20.000-record import limits are
 * covered by content-import*.test.ts.
 */

const HISTORICAL = ['sf-jr-883e7d1201c2a1', 'sf-jr-ac7d64edc7bce1', 'sf-jr-0a605d63cbd96b'] as const // Il punto di controllo, Un alieno verde, La nave dei pirati
const dirs: string[] = []
const dataDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'scattafrase-roundtrip-'))
  dirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Semantic = Record<string, unknown>
const phrasesOf = (view: EditorContentView): EditorPhrase[] => view.phrases.files.flatMap((file) => file.phrases.map((phrase) => ({ ...phrase, language: file.language, difficulty: file.difficulty }) as EditorPhrase & { language: string; difficulty: string }))
const fileRevision = (view: EditorContentView, key: string) => view.phrases.files.find((file) => file.key === key)?.revision ?? null
const semantic = (h: Harness): Record<string, Semantic> => {
  const out: Record<string, Semantic> = {}
  for (const phrase of phrasesOf(h.editor.view()) as Array<EditorPhrase & { language: string; difficulty: string }>) {
    out[phrase.id] = {
      language: phrase.language,
      difficulty: phrase.difficulty,
      text: phrase.text,
      tags: [...phrase.tags].sort(),
      hints: phrase.hints.map((hint) => `${hint.id}|${hint.text}|${hint.enabled}`),
      enabled: phrase.enabled,
      notes: phrase.notes,
      origin: phrase.origin,
      catalog: phrase.catalog,
      audience: phrase.audience,
      ageBand: phrase.ageBand,
      familyEligible: phrase.familyEligible
    }
  }
  return out
}
const hiddenIds = (h: Harness) => h.editor.view().phrases.hidden.map((item) => item.id).sort()
const exported = (h: Harness) => h.editor.exportBundle()
const importBundle = (h: Harness, body: string, policy: 'keep' | 'replace' = 'replace') => importFile(h, Buffer.from(body), policy)
/** Differences between two states; `except`: ids deliberately left out (the hidden record has its own test). */
const diff = (a: Record<string, Semantic>, b: Record<string, Semantic>, except: string[] = []): string[] => {
  const out: string[] = []
  const skip = new Set(except)
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (skip.has(id)) continue
    if (!a[id]) out.push(`${id}: only after`)
    else if (!b[id]) out.push(`${id}: missing after`)
    else for (const key of Object.keys(a[id]!)) if (JSON.stringify(a[id]![key]) !== JSON.stringify(b[id]![key])) out.push(`${id}.${key}: ${JSON.stringify(a[id]![key])} -> ${JSON.stringify(b[id]![key])}`)
  }
  return out
}

/** The installation of a user: personalizations on top of the real official catalogs. */
function userInstallation(): { h: Harness; ids: { personalClassic: string; personalJunior: string; personalJuniorNoFamily: string } } {
  const h = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
  const create = (language: string, difficulty: string, text: string, classification?: { audience: 'junior'; ageBand: '6-8' | '9-11' | '12-14'; familyEligible: boolean }) => {
    const view = h.editor.view()
    return h.editor.createPhrase({ language, difficulty, revision: fileRevision(view, `${language}/${difficulty}`), phrase: { text, tags: ['personale'], hints: [{ id: null, text: 'Primo aiuto.', enabled: true }, { id: null, text: 'Secondo aiuto.', enabled: true }], enabled: true, notes: 'nota mia' }, ...(classification ? { classification } : {}) }, ACTOR).id as string
  }
  const personalClassic = create('it', 'facile', 'La torta della nonna')
  const personalJunior = create('it', 'media', 'Il drago gentile del lago', { audience: 'junior', ageBand: '9-11', familyEligible: true })
  const personalJuniorNoFamily = create('it', 'difficile', 'Il tesoro nascosto nella grotta', { audience: 'junior', ageBand: '6-8', familyEligible: false })
  // A customization of an official Junior record (one of the three historical ids) and of a Classic one.
  for (const id of [HISTORICAL[1], 'it-easy-000001']) {
    const view = h.editor.view()
    const found = (phrasesOf(view) as Array<EditorPhrase & { language: string; difficulty: string }>).find((phrase) => phrase.id === id)!
    h.editor.updatePhrase({ id, revision: view.phrases.files.find((file) => file.phrases.some((phrase) => phrase.id === id))!.revision, language: found.language, difficulty: found.difficulty, targetRevision: null, phrase: { text: found.text, tags: [...found.tags], hints: found.hints.map((hint) => ({ ...hint })), enabled: found.enabled, notes: 'personalizzata dal gestore' } }, ACTOR)
  }
  // A hidden official record.
  const view = h.editor.view()
  const target = phrasesOf(view).find((phrase) => phrase.origin === 'official' && phrase.catalog === 'classic-en')!
  h.editor.deletePhrase({ id: target.id, revision: view.phrases.files.find((file) => file.phrases.some((phrase) => phrase.id === target.id))!.revision }, ACTOR)
  return { h, ids: { personalClassic, personalJunior, personalJuniorNoFamily } }
}

const REAL = { timeout: 120_000 }

describe('full export of the 7.300 shipped solutions and re-import in an isolated data directory', () => {
  let a: Harness
  let ids: ReturnType<typeof userInstallation>['ids']
  let first: { fileName: string; body: string }
  let b: Harness
  let second: { fileName: string; body: string }
  let c: Harness
  beforeAll(() => {
    ;({ h: a, ids } = userInstallation())
    first = exported(a)
    b = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    importBundle(b, first.body)
    second = exported(b)
    c = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    importBundle(c, second.body)
  }, 300_000)

  it('the editor shows 7.300 shipped solutions plus the 3 personal ones and exports all of them, with unique ids', REAL, () => {
    const bundle = JSON.parse(first.body) as { hidden?: { phrases: string[] }; version: number; phrases: Array<{ language: string; difficulty: string; phrases: Array<{ id: string }> }>; classification?: { phrases: Record<string, unknown> } }
    const all = bundle.phrases.flatMap((group) => group.phrases.map((phrase) => phrase.id))
    // 7.300 shipped minus the hidden one, plus the three personal records.
    expect(all).toHaveLength(7300 - 1 + 3)
    expect(new Set(all).size).toBe(all.length)
    expect(all).toEqual(expect.arrayContaining([...HISTORICAL, ids.personalClassic, ids.personalJunior, ids.personalJuniorNoFamily]))
    expect(bundle.version).toBe(2)
    // The audience of the shipped Junior records travels with the file, together with the personal classifications.
    const classified = Object.keys(bundle.classification?.phrases ?? {})
    expect(classified).toHaveLength(1500 + 2)
    expect(classified).toEqual(expect.arrayContaining([ids.personalJunior, ids.personalJuniorNoFamily, ...HISTORICAL]))
    expect(bundle.hidden?.phrases).toEqual(hiddenIds(a))
  })

  it('first re-import: the semantic content (including Junior/Family classification, bands and difficulty) is identical', REAL, () => {
    expect(diff(semantic(a), semantic(b), hiddenIds(a))).toEqual([])
  })

  it('shipped classification counts survive the cycle (Classic 5.800, Junior 1.500, Family 1.301 minus the hidden/plus the personal ones)', REAL, () => {
    const hidden = new Set(hiddenIds(a))
    const count = (h: Harness) => {
      const phrases = semantic(h)
      const values = Object.entries(phrases).filter(([id]) => !hidden.has(id)).map(([, record]) => record)
      return {
        total: values.length,
        junior: values.filter((p) => p.audience === 'junior').length,
        family: values.filter((p) => p.familyEligible === true).length,
        bands: ['6-8', '9-11', '12-14'].map((band) => values.filter((p) => p.audience === 'junior' && p.ageBand === band).length)
      }
    }
    expect(count(b)).toEqual(count(a))
    expect(count(c)).toEqual(count(a))
    // 1.500 official Junior + 2 personal Junior; 1.301 official Family + 1 personal Family; bands 493/652/355 + personal.
    expect(count(a)).toMatchObject({ total: 7300 + 3 - 1, junior: 1502, family: 1302, bands: [493 + 1, 652 + 1, 355] })
  })

  it('the second export is byte-identical to the first (apart from the export date) and the second re-import changes nothing', REAL, () => {
    const strip = (body: string) => body.replace(/"exportedAt": "[^"]+"/, '"exportedAt": "-"')
    // Same content after the first and the second import: the hidden record aside (its own test), the two files differ in nothing.
    const hidden = new Set(hiddenIds(a))
    const without = (body: string) => {
      const bundle = JSON.parse(body) as { phrases: Array<{ phrases: Array<{ id: string }> }> }
      for (const group of bundle.phrases) group.phrases = group.phrases.filter((phrase) => !hidden.has(phrase.id))
      return JSON.stringify(bundle)
    }
    expect(without(strip(second.body))).toBe(without(strip(first.body)))
    expect(diff(semantic(b), semantic(c))).toEqual([])
    expect(diff(semantic(a), semantic(c), hiddenIds(a))).toEqual([])
  })

  it('the three historical Junior ids stay official Junior records with their hints, and the customized one keeps its note', REAL, () => {
    for (const h of [a, b, c]) {
      const state = semantic(h)
      for (const id of HISTORICAL) expect(state[id], id).toMatchObject({ catalog: 'junior-it', audience: 'junior', language: 'it' })
      expect((state[HISTORICAL[1]]!.hints as string[]).length).toBe(4)
      expect(state[HISTORICAL[1]]).toMatchObject({ origin: 'modified', notes: 'personalizzata dal gestore' })
      expect(state[HISTORICAL[0]]).toMatchObject({ origin: 'official' })
      expect(state[HISTORICAL[2]]).toMatchObject({ origin: 'official' })
    }
  })

  it('personal records and their explicit classification are preserved (Classic stays Classic, Junior bands and Family flag survive)', REAL, () => {
    for (const h of [b, c]) {
      const state = semantic(h)
      expect(state[ids.personalClassic]).toMatchObject({ origin: 'personal', audience: 'classic', ageBand: null, familyEligible: false, notes: 'nota mia' })
      expect(state[ids.personalJunior]).toMatchObject({ origin: 'personal', audience: 'junior', ageBand: '9-11', familyEligible: true })
      expect(state[ids.personalJuniorNoFamily]).toMatchObject({ origin: 'personal', audience: 'junior', ageBand: '6-8', familyEligible: false })
    }
  })

  it('a record customized before the export is customized afterwards (official Classic record with a note)', REAL, () => {
    for (const h of [b, c]) expect(semantic(h)['it-easy-000001']).toMatchObject({ origin: 'modified', notes: 'personalizzata dal gestore' })
  })

  it('exclusions: the official record hidden before the export is still hidden after the cycle (not silently restored)', REAL, () => {
    // Defect candidate if it fails: the bundle only lists visible records, so an import cannot say "this one is hidden".
    expect(hiddenIds(a)).toHaveLength(1)
    expect(hiddenIds(b)).toEqual(hiddenIds(a))
    expect(hiddenIds(c)).toEqual(hiddenIds(a))
  })

  it('the cycle does not copy the official catalogs into the data directory (only customizations and personal records are written)', REAL, () => {
    for (const h of [b, c]) {
      const files = h.editor.view().phrases.files
      const official = files.flatMap((file) => file.phrases).filter((phrase) => phrase.origin === 'official').length
      // 7.300 minus the two customized official ones (and any hidden one) are still the shipped records.
      expect(official).toBe(7300 - 2 - hiddenIds(h).length)
      expect(h.editor.view().phrases.origin).toBe('data')
    }
  })

  it('content backups are taken by the re-imports and a restore returns the state before the import', REAL, () => {
    const before = semantic(c)
    const extra = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    const empty = semantic(extra)
    importBundle(extra, second.body)
    const backups = extra.editor.listBackups().backups
    expect(backups.length).toBeGreaterThanOrEqual(1)
    expect(backups.every((backup) => backup.valid)).toBe(true)
    const restored = extra.editor.restoreBackup({ id: backups[0]!.id, revision: extra.editor.view().revision }, ACTOR)
    expect(restored).toBeDefined()
    expect(diff(empty, semantic(extra))).toEqual([])
    expect(before).toBeDefined()
  })
})

describe('the export of an installation without the official layer (older or catalog-less data directory)', () => {
  it('Junior and Family classification of the exported shipped records is not lost when the file is read where the official catalogs are absent', REAL, () => {
    // Minimal reproduction: export the shipped Junior records from a complete installation and import the file in a directory whose
    // official layer has no Junior catalog. The records become personal; without a classification entry they would be Classic.
    const complete = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    const body = exported(complete).body
    const bare = createHarness(dataDir(), { examples: LEGACY_EXAMPLES_DIR })
    importBundle(bare, body)
    const state = semantic(bare)
    const shipped = semantic(complete)
    const lost = Object.entries(shipped).filter(([id, record]) => record.audience === 'junior' && state[id]?.audience !== 'junior')
    expect({ junior: 1500, lostClassification: lost.length }).toEqual({ junior: 1500, lostClassification: 0 })
  })
})

describe('compatibility of the bundle with earlier files', () => {
  const personal = (id: string, text: string) => ({ id, text, tags: ['personale'], hints: [{ id: 'h1', text: 'Aiuto.', enabled: true }], enabled: true, notes: null })
  const v1 = { format: 'scattafrase-content', version: 1, exportedAt: '2026-10-01T00:00:00.000Z', phrases: [{ language: 'it', difficulty: 'facile', phrases: [personal('legacy-1', 'Frase di un file precedente')] }], wheels: [] }

  it('a file written by an earlier version (v1, no classification, no exclusions) imports as before: personal, Classic, nothing hidden', REAL, () => {
    const h = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    importBundle(h, JSON.stringify(v1))
    expect(semantic(h)['legacy-1']).toMatchObject({ origin: 'personal', audience: 'classic', ageBand: null, familyEligible: false })
    expect(hiddenIds(h)).toEqual([])
    // The same file twice changes nothing.
    const before = semantic(h)
    importBundle(h, JSON.stringify(v1))
    expect(diff(before, semantic(h))).toEqual([])
  })

  it('a v2 file whose exclusions are unknown here ignores them with a warning; "keep" never hides', REAL, () => {
    const h = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    const target = Object.keys(semantic(h)).find((id) => id.startsWith('sf-en-'))!
    const file = { ...v1, version: 2, hidden: { phrases: [target, 'does-not-exist'] } }
    importBundle(h, JSON.stringify(file), 'keep')
    expect(hiddenIds(h)).toEqual([])
    importBundle(h, JSON.stringify(file), 'replace')
    expect(hiddenIds(h)).toEqual([target])
  })

  it('exclusions need a v2 file and cannot contradict the records of the same file', REAL, () => {
    const h = createHarness(dataDir(), { examples: REAL_EXAMPLES_DIR })
    const target = Object.keys(semantic(h)).find((id) => id.startsWith('sf-en-'))!
    const view = h.editor.view()
    expect(h.editor.previewImport({ source: { ...v1, hidden: { phrases: [target] } } }).valid).toBe(false)
    const clash = { ...v1, version: 2, phrases: [{ language: 'en', difficulty: 'easy', phrases: [personal(target, 'Same id')] }], hidden: { phrases: [target] } }
    expect(h.editor.previewImport({ source: clash }).valid).toBe(false)
    expect(view.revision).toBe(h.editor.view().revision)
  })
})
