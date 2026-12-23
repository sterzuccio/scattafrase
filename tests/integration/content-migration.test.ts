import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import type { StoredPhrase } from '../../shared/content/editor'
import { contentFingerprint, LineageSchema, type Lineage } from '../../server/lib/content/lineage'
import { EDITOR_META_FILE, emptyEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness, type Harness } from '../support/content-import'

/**
 * Content migrations: existing data directories of earlier
 * versions, loaded by the layered catalogs. Fixtures are built in the test
 * from the public catalogs in the repository (modified copies) with a
 * test-local lineage; nothing comes from the private change register.
 * `INT_B_MIGRATION_MATRIX`: optional CSV path where every row is appended.
 */

const temp = useTempDirs()
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const OUT = process.env.INT_B_MIGRATION_MATRIX
const TOTAL = 7300

function record(row: Record<string, string | number | boolean>): void {
  if (!OUT) return
  if (!existsSync(OUT)) writeFileSync(OUT, `${Object.keys(row).join(',')}\n`)
  appendFileSync(OUT, `${Object.values(row).map((value) => String(value).replaceAll(',', ';')).join(',')}\n`)
}

type Group = { language: string; difficulty: string; phrases: StoredPhrase[] }
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const writeJson = (root: string, path: string, value: unknown) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`)
}

/** Every file of a directory with its digest (nothing may change while loading). */
function digests(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true }).map(String)) {
    const path = join(dir, entry)
    if (statSync(path).isFile()) result[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return result
}

/** Official tree copy (examples + catalogs) with an optional test-local lineage. */
function officialTree(edit?: (lineage: Lineage) => void): string {
  const root = temp.create()
  cpSync(join(REPO, 'examples', 'phrases'), join(root, 'examples', 'phrases'), { recursive: true })
  cpSync(join(REPO, 'examples', 'wheels'), join(root, 'examples', 'wheels'), { recursive: true })
  cpSync(join(REPO, 'catalogs'), join(root, 'catalogs'), { recursive: true })
  if (edit) {
    const lineage = LineageSchema.parse(readJson(join(root, 'catalogs', 'LINEAGE.json')))
    edit(lineage)
    writeFileSync(join(root, 'catalogs', 'LINEAGE.json'), `${JSON.stringify(lineage, null, 2)}\n`)
  }
  return join(root, 'examples')
}

const itFile = (difficulty: string) => readJson<StoredPhrase[]>(join(REPO, 'examples', 'phrases', 'it', `${difficulty}.json`))
const classic = (language: string) => readJson<{ phrases: Group[] }>(join(REPO, 'catalogs', 'classic', `scattafrase-content.${language}.json`)).phrases
const playable = (h: Harness) => h.live.phrases.phrases.length
/** Measured counts of a scenario (playable records by origin, hidden and retired-official records in the editor). */
function measure(h: Harness, dataDir: string, before: Record<string, string>): Record<string, number> {
  const phrases = h.live.phrases.phrases
  const view = h.editor.view()
  const shown = view.phrases.files.flatMap((file) => file.phrases)
  const after = digests(dataDir)
  const changed = new Set([...Object.keys(before), ...Object.keys(after)].filter((path) => before[path] !== after[path]))
  return {
    playable: phrases.length,
    official: phrases.filter((phrase) => phrase.origin === 'official').length,
    modified: phrases.filter((phrase) => phrase.origin === 'modified').length,
    personal: phrases.filter((phrase) => phrase.origin === 'personal').length,
    hiddenOfficial: view.phrases.hidden.length,
    retiredOfficial: shown.filter((phrase) => phrase.retiredOfficial).length,
    notPlayableShown: shown.filter((phrase) => !phrase.playable).length,
    filesChanged: changed.size
  }
}
const originOf = (h: Harness, id: string) => h.live.phrases.byId(id)?.origin
/** A different version of a record: same text, other hints (an earlier edition). */
const earlier = (phrase: StoredPhrase, mark: string): StoredPhrase => ({ ...phrase, hints: phrase.hints.map((hint, index) => (index === 0 ? { ...hint, text: `${hint.text} (${mark})` } : hint)) })

let lineage: Lineage
beforeAll(() => {
  lineage = LineageSchema.parse(readJson(join(REPO, 'catalogs', 'LINEAGE.json')))
})

describe('content migrations', () => {
  it('fresh installation: 7,300 playable records, nothing written', () => {
    const dataDir = temp.create()
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples: officialTree() })
    expect(playable(h)).toBe(TOTAL)
    expect(h.live.phrases.origin).toBe('examples')
    expect(readdirSync(dataDir)).toEqual([])
    record({ scenario: 'fresh', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('RC2-like (editor bootstrap copied the IT files): untouched copies become official; customized, disabled, deleted and personal records are preserved', () => {
    const dataDir = temp.create()
    const facile = itFile('facile')
    const media = itFile('media')
    const difficile = itFile('difficile')
    const customized = { ...facile[0]!, text: 'Testo personalizzato dal gestore' }
    const disabled = { ...facile[1]!, enabled: false }
    const deleted = facile[2]!
    const personal: StoredPhrase = { id: 'it-facile-900001', text: 'Frase creata a mano', tags: ['personale'], hints: [{ id: 'h1', text: 'Aiuto', enabled: true }], enabled: true, notes: null }
    writeJson(dataDir, 'phrases/it/facile.json', [customized, disabled, ...facile.slice(3), personal])
    writeJson(dataDir, 'phrases/it/media.json', media)
    writeJson(dataDir, 'phrases/it/difficile.json', difficile)
    writeJson(dataDir, EDITOR_META_FILE, JSON.parse(serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: true, wheels: false }, retired: { phrases: [deleted.id], hints: [], wheels: [] } })))
    writeJson(dataDir, 'wheels/serata.json', { id: 'serata', name: 'Serata', segments: [{ id: 's1', type: 'money', value: 100 }] })
    mkdirSync(join(dataDir, 'backups', 'content', '20260101T000000Z-x'), { recursive: true })
    writeFileSync(join(dataDir, 'backups', 'content', '20260101T000000Z-x', 'manifest.json'), '{}')
    writeFileSync(join(dataDir, 'scattafrase.sqlite'), 'history + plans (opaque)')
    const before = digests(dataDir)

    const h = createHarness(dataDir, { examples: officialTree() })
    expect(digests(dataDir)).toEqual(before)
    expect(originOf(h, customized.id)).toBe('modified')
    expect(h.live.phrases.byId(customized.id)?.text).toBe('TESTO PERSONALIZZATO DAL GESTORE')
    expect(h.live.phrases.byId(disabled.id)).toBeUndefined()
    expect(h.live.phrases.byId(deleted.id)).toBeUndefined()
    expect(h.live.phrases.byId(personal.id)).toMatchObject({ origin: 'personal', catalog: 'personal', audience: 'classic' })
    expect(originOf(h, facile[3]!.id)).toBe('official')
    expect(originOf(h, media[0]!.id)).toBe('official')
    expect(playable(h)).toBe(TOTAL - 2 + 1)
    const view = h.editor.view()
    expect(view.phrases.hidden.map((item) => item.id)).toContain(deleted.id)
    expect(h.live.wheels.byId('serata')).toBeDefined()
    record({ scenario: 'rc2-like', ...measure(h, dataDir, before), result: 'PASS' })

    // The first edit writes only the edited place, the sidecars and a backup: wheels, history and old backups untouched.
    const entry = view.phrases.files.flatMap((file) => file.phrases.map((phrase) => ({ file, phrase }))).find((item) => item.phrase.id === personal.id)!
    h.editor.updatePhrase({ id: personal.id, revision: entry.file.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: { text: 'Frase creata a mano due', tags: ['personale'], hints: [{ id: 'h1', text: 'Aiuto', enabled: true }], enabled: true, notes: null } }, ACTOR)
    const after = digests(dataDir)
    for (const path of ['wheels/serata.json', 'scattafrase.sqlite', 'backups/content/20260101T000000Z-x/manifest.json', 'phrases/it/media.json', 'phrases/it/difficile.json']) expect(after[path], path).toBe(before[path])
    expect(playable(h)).toBe(TOTAL - 1)
    record({ scenario: 'rc2-like-after-first-edit', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('2.1-A/2.1-B-like: a copy of an earlier shipped version follows the update; a customization of it keeps the user text with updateAvailable', () => {
    const dataDir = temp.create()
    const media = itFile('media')
    const old = earlier(media[0]!, 'edizione precedente')
    const oldCustomized = { ...earlier(media[1]!, 'edizione precedente'), text: 'Versione cambiata dal gestore' }
    const examples = officialTree((value) => {
      value.fingerprints[old.id] = [...(value.fingerprints[old.id] ?? []), contentFingerprint(old)]
      value.fingerprints[media[1]!.id] = [...(value.fingerprints[media[1]!.id] ?? []), contentFingerprint(earlier(media[1]!, 'edizione precedente'))]
    })
    writeJson(dataDir, 'phrases/it/media.json', [old, oldCustomized, ...media.slice(2)])
    writeJson(dataDir, EDITOR_META_FILE, JSON.parse(serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: true, wheels: false } })))
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples })
    expect(digests(dataDir)).toEqual(before)
    expect(originOf(h, old.id)).toBe('official')
    expect(h.live.phrases.byId(old.id)?.hints.map((hint) => hint.text)).toEqual(media[0]!.hints.map((hint) => hint.text))
    expect(originOf(h, oldCustomized.id)).toBe('modified')
    const entry = h.editor.view().phrases.files.flatMap((file) => file.phrases).find((phrase) => phrase.id === oldCustomized.id)
    expect(entry).toMatchObject({ origin: 'modified' })
    expect(playable(h)).toBe(TOTAL)
    record({ scenario: '2.1-A/2.1-B-like', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('V1-R2 EN/ES/FR/DE imported by hand: earlier versions follow V1-R3, the three retired EN ids are never drawn, customizations stay', () => {
    const dataDir = temp.create()
    const retiredIds = Object.entries(lineage.retired).filter(([, entry]) => entry.catalog === 'classic-en').map(([id]) => id)
    expect(retiredIds.sort()).toEqual(['sf-en-135da8287797a4', 'sf-en-50d0f8a388e0ad', 'sf-en-ec598cd8f2e7cd'])
    const retiredRecords: StoredPhrase[] = retiredIds.map((id, index) => ({ id, text: `Retired english phrase ${'abc'[index]}`, tags: ['idioms'], hints: [{ id: 'h1', text: 'Old hint', enabled: true }], enabled: true, notes: null }))
    const changedIds: string[] = []
    const examples = officialTree((value) => {
      for (const [index, id] of retiredIds.entries()) value.retired[id]!.fingerprints.push(contentFingerprint(retiredRecords[index]!))
      for (const language of ['en', 'es', 'fr', 'de']) {
        for (const group of classic(language)) {
          for (const phrase of group.phrases.slice(0, 5)) {
            value.fingerprints[phrase.id] = [...(value.fingerprints[phrase.id] ?? []), contentFingerprint(earlier(phrase, 'R2'))]
            changedIds.push(phrase.id)
          }
        }
      }
    })
    let customizedId = ''
    for (const language of ['en', 'es', 'fr', 'de']) {
      for (const group of classic(language)) {
        const phrases = group.phrases.map((phrase, index) => (index < 5 ? earlier(phrase, 'R2') : phrase))
        if (language === 'en' && group.difficulty === 'easy') {
          phrases.push(...retiredRecords)
          customizedId = phrases[6]!.id
          phrases[6] = { ...phrases[6]!, notes: 'mia nota' }
        }
        writeJson(dataDir, `phrases/${group.language}/${group.difficulty}.json`, phrases)
      }
    }
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples })
    expect(digests(dataDir)).toEqual(before)
    for (const id of changedIds) expect(originOf(h, id), id).toBe('official')
    for (const [index, id] of retiredIds.entries()) {
      expect(h.live.phrases.byId(id)).toBeUndefined()
      expect(h.live.phrases.byId(lineage.retired[id]!.replacement!)).toMatchObject({ origin: 'official', catalog: 'classic-en' })
      const shown = h.editor.view().phrases.files.flatMap((file) => file.phrases).find((phrase) => phrase.id === id)
      expect(shown, retiredRecords[index]!.text).toMatchObject({ retiredOfficial: true, playable: false })
    }
    expect(originOf(h, customizedId)).toBe('modified')
    expect(playable(h)).toBe(TOTAL)
    record({ scenario: 'v1-r2-manual-import', ...measure(h, dataDir, before), result: 'PASS' })

    // "Keep as personal": the retired record becomes a playable personal phrase.
    h.editor.keepAsPersonal({ id: retiredIds[0]!, revision: h.editor.view().revision }, ACTOR)
    expect(h.live.phrases.byId(retiredIds[0]!)).toMatchObject({ origin: 'personal', catalog: 'personal' })
    expect(playable(h)).toBe(TOTAL + 1)
    record({ scenario: 'v1-r2-retired-keep-personal', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('V1-R3 imported by hand (identical copies): official records, nothing written', () => {
    const dataDir = temp.create()
    for (const language of ['en', 'es', 'fr', 'de']) for (const group of classic(language)) writeJson(dataDir, `phrases/${group.language}/${group.difficulty}.json`, group.phrases)
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples: officialTree() })
    expect(digests(dataDir)).toEqual(before)
    expect(h.live.phrases.phrases.filter((phrase) => phrase.origin !== 'official')).toEqual([])
    expect(playable(h)).toBe(TOTAL)
    record({ scenario: 'v1-r3-manual-import', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('a disabled official catalog stays disabled; a deleted official record stays hidden after an edition update', () => {
    const dataDir = temp.create()
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples: officialTree() })
    h.editor.toggleCatalog({ catalog: 'classic-de', enabled: false, revision: h.editor.view().revision }, ACTOR)
    const target = h.live.phrases.phrases.find((phrase) => phrase.catalog === 'classic-fr')!
    const entry = h.editor.view().phrases.files.flatMap((file) => file.phrases.map((phrase) => ({ file, phrase }))).find((item) => item.phrase.id === target.id)!
    h.editor.deletePhrase({ id: target.id, revision: entry.file.revision }, ACTOR)
    // Edition update: a new lineage (new official tree) with the same data directory.
    const updated = createHarness(dataDir, { examples: officialTree((value) => void value) })
    expect(updated.live.phrases.phrases.some((phrase) => phrase.catalog === 'classic-de')).toBe(false)
    expect(updated.live.phrases.byId(target.id)).toBeUndefined()
    expect(playable(updated)).toBe(TOTAL - 600 - 1)
    record({ scenario: 'disabled-catalog+deleted-official', ...measure(updated, dataDir, before), result: 'PASS' })
  })

  it('Junior legacy ids: R2 additions kept in R3, official Junior records (no migration)', () => {
    const dataDir = temp.create()
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples: officialTree() })
    const manifest = readJson<{ identifiers: { legacyAlerts: Array<{ id: string }> } }>(join(REPO, 'catalogs', 'CATALOG_MANIFEST.json'))
    for (const { id } of manifest.identifiers.legacyAlerts) {
      expect(h.live.phrases.byId(id), id).toMatchObject({ origin: 'official', catalog: 'junior-it', audience: 'junior' })
      expect(lineage.retired[id]).toBeUndefined()
    }
    expect(h.live.phrases.phrases.filter((phrase) => phrase.catalog === 'junior-it')).toHaveLength(1500)
    expect(h.live.phrases.phrases.filter((phrase) => phrase.familyEligible)).toHaveLength(1301)
    record({ scenario: 'junior-legacy-ids', ...measure(h, dataDir, before), result: 'PASS' })
  })

  it('legacy unclassified personal records are Classic, never Junior or Family implicitly', () => {
    const dataDir = temp.create()
    writeJson(dataDir, 'phrases/it/bambini.json', [{ id: 'mio-1', text: 'Il gatto dorme', tags: ['animali'], hints: [], enabled: true, notes: null }])
    const before = digests(dataDir)
    const h = createHarness(dataDir, { examples: officialTree() })
    expect(h.live.phrases.byId('mio-1')).toMatchObject({ audience: 'classic', familyEligible: false, ageBand: null, catalog: 'personal' })
    record({ scenario: 'legacy-personal-unclassified', ...measure(h, dataDir, before), result: 'PASS' })
  })
})
