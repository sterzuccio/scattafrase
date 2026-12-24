import { createHash } from 'node:crypto'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { categoryDisplayLabel, CLASSIC_CATEGORY_TAGS, isOfficialCategory, JUNIOR_CATEGORY_TAGS, officialCategoryLabels } from '../../shared/content/categories'
import type { EditorPhrase } from '../../shared/content/editor'
import { CLASSIFICATION_FILE, OVERRIDES_FILE } from '../../server/lib/content/classification'
import { EDITOR_META_FILE } from '../../server/lib/content/meta'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness, REAL_EXAMPLES_DIR, type Harness } from '../support/content-import'

/** Official/local overlay, editor operations on official records, catalog integrity. */

const temp = useTempDirs()
const REPO = fileURLToPath(new URL('../..', import.meta.url))

function entryOf(h: Harness, id: string): { revision: string; phrase: EditorPhrase; key: string } {
  for (const file of h.editor.view().phrases.files) {
    const phrase = file.phrases.find((item) => item.id === id)
    if (phrase) return { revision: file.revision, phrase, key: file.key }
  }
  throw new Error(`not in view: ${id}`)
}

const draftOf = (phrase: EditorPhrase) => ({ text: phrase.text, tags: [...phrase.tags], hints: phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })), enabled: phrase.enabled, notes: phrase.notes })

describe('official records in the editor', () => {
  it('editing writes an override (no examples copied); restore removes it; deleting hides it reversibly', () => {
    const dataDir = temp.create()
    const h = createHarness(dataDir, { examples: REAL_EXAMPLES_DIR })
    const target = h.live.phrases.phrases.find((phrase) => phrase.catalog === 'classic-es')!
    const before = entryOf(h, target.id)
    expect(before.phrase).toMatchObject({ origin: 'official', catalog: 'classic-es', hasLocalCopy: false, updateAvailable: false })
    h.editor.updatePhrase({ id: target.id, revision: before.revision, language: target.language, difficulty: target.difficulty, targetRevision: null, phrase: { ...draftOf(before.phrase), notes: 'nota locale' } }, ACTOR)
    const stored = JSON.parse(readFileSync(join(dataDir, 'phrases', target.language, `${target.difficulty}.json`), 'utf8')) as Array<{ id: string }>
    expect(stored.map((phrase) => phrase.id)).toEqual([target.id])
    expect(JSON.parse(readFileSync(join(dataDir, OVERRIDES_FILE), 'utf8')).base[target.id]).toMatch(/^[0-9a-f]{32}$/)
    expect(entryOf(h, target.id).phrase).toMatchObject({ origin: 'modified', hasLocalCopy: true, notes: 'nota locale' })
    expect(h.live.phrases.byId(target.id)?.origin).toBe('modified')

    h.editor.restoreOfficial({ id: target.id, revision: h.editor.view().revision }, ACTOR)
    expect(entryOf(h, target.id).phrase).toMatchObject({ origin: 'official', hasLocalCopy: false, notes: null })
    expect(existsSync(join(dataDir, 'phrases', target.language, `${target.difficulty}.json`))).toBe(false)

    const shown = entryOf(h, target.id)
    h.editor.deletePhrase({ id: target.id, revision: shown.revision }, ACTOR)
    expect(h.live.phrases.byId(target.id)).toBeUndefined()
    expect(h.editor.view().phrases.hidden.map((item) => item.id)).toContain(target.id)
    expect(JSON.parse(readFileSync(join(dataDir, EDITOR_META_FILE), 'utf8')).retired.phrases).toContain(target.id)
    h.editor.restoreOfficial({ id: target.id, revision: h.editor.view().revision }, ACTOR)
    expect(h.live.phrases.byId(target.id)?.origin).toBe('official')
    expect(h.live.phrases.phrases).toHaveLength(7300)
  })

  it('personal classification is stored in the sidecar and drives audience/family', () => {
    const dataDir = temp.create()
    const h = createHarness(dataDir, { examples: REAL_EXAMPLES_DIR })
    const created = h.editor.createPhrase({ language: 'it', difficulty: 'famiglia', revision: null, phrase: { text: 'La torta di compleanno', tags: ['feste'], hints: [{ id: null, text: 'Candeline', enabled: true }], enabled: true, notes: null }, classification: { audience: 'junior', ageBand: '6-8', familyEligible: true } }, ACTOR)
    const id = created.id!
    expect(h.live.phrases.byId(id)).toMatchObject({ audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'personal', origin: 'personal' })
    expect(JSON.parse(readFileSync(join(dataDir, CLASSIFICATION_FILE), 'utf8')).phrases[id]).toEqual({ audience: 'junior', ageBand: '6-8', familyEligible: true })
    h.editor.classifyPhrase({ id, revision: h.editor.view().revision, classification: { audience: 'classic', ageBand: null, familyEligible: false } }, ACTOR)
    expect(h.live.phrases.byId(id)).toMatchObject({ audience: 'classic', familyEligible: false })
    // Official records take their classification from the catalog.
    const official = h.live.phrases.phrases.find((phrase) => phrase.catalog === 'junior-it')!
    expect(() => h.editor.classifyPhrase({ id: official.id, revision: h.editor.view().revision, classification: { audience: 'classic', ageBand: null, familyEligible: false } }, ACTOR)).toThrow()
  })

  it('a disabled catalog is never drawn and comes back when enabled', () => {
    const h = createHarness(temp.create(), { examples: REAL_EXAMPLES_DIR })
    h.editor.toggleCatalog({ catalog: 'junior-it', enabled: false, revision: h.editor.view().revision }, ACTOR)
    expect(h.live.phrases.phrases.some((phrase) => phrase.audience === 'junior')).toBe(false)
    expect(h.live.phrases.officialCatalogs?.find((catalog) => catalog.id === 'junior-it')).toMatchObject({ enabled: false, status: 'ok' })
    h.editor.toggleCatalog({ catalog: 'junior-it', enabled: true, revision: h.editor.view().revision }, ACTOR)
    expect(h.live.phrases.phrases.filter((phrase) => phrase.audience === 'junior')).toHaveLength(1500)
  })

  it('filters of the editor view (catalog, audience, origin, text)', () => {
    const h = createHarness(temp.create(), { examples: REAL_EXAMPLES_DIR })
    const family = h.editor.view({ catalog: 'junior-it', audience: 'family' })
    expect(family.phrases.files.flatMap((file) => file.phrases)).toHaveLength(1301)
    expect(h.editor.view({ language: 'de' }).phrases.files.flatMap((file) => file.phrases)).toHaveLength(600)
    expect(h.editor.view({ origin: 'personal' }).phrases.files.flatMap((file) => file.phrases)).toHaveLength(0)
    expect(h.editor.view().phrases.counts).toMatchObject({ total: 7300, playable: 7300, official: 7300, junior: 1500 })
  })
})

describe('catalog integrity', () => {
  it('rejects the whole Junior catalog when METADATA is inconsistent, keeps the others', () => {
    const root = temp.create()
    cpSync(join(REPO, 'examples', 'phrases'), join(root, 'examples', 'phrases'), { recursive: true })
    cpSync(join(REPO, 'catalogs'), join(root, 'catalogs'), { recursive: true })
    const metadataPath = join(root, 'catalogs', 'junior', 'it', 'METADATA.json')
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'))
    // FAMILY.json no longer agrees with the record.
    metadata[0].familyEligible = !metadata[0].familyEligible
    writeFileSync(metadataPath, JSON.stringify(metadata))
    const h = createHarness(temp.create(), { examples: join(root, 'examples') })
    expect(h.live.phrases.officialCatalogs?.find((catalog) => catalog.id === 'junior-it')).toMatchObject({ status: 'rejected' })
    expect(h.live.phrases.phrases.filter((phrase) => phrase.catalog === 'junior-it')).toHaveLength(0)
    expect(h.live.phrases.phrases).toHaveLength(5800)
  })

  it('shipped digests match SHA256SUMS and the counts are exact', () => {
    const sums = readFileSync(join(REPO, 'catalogs', 'SHA256SUMS'), 'utf8').trim().split('\n')
    for (const line of sums) {
      const [digest, path] = line.split(/\s+/) as [string, string]
      expect(createHash('sha256').update(readFileSync(join(REPO, 'catalogs', path))).digest('hex'), path).toBe(digest)
    }
    const h = createHarness(temp.create(), { examples: REAL_EXAMPLES_DIR })
    const count = (catalog: string) => h.live.phrases.phrases.filter((phrase) => phrase.catalog === catalog)
    expect(count('classic-it')).toHaveLength(3000)
    expect(count('classic-en')).toHaveLength(1000)
    for (const catalog of ['classic-es', 'classic-fr', 'classic-de']) expect(count(catalog)).toHaveLength(600)
    expect(count('junior-it')).toHaveLength(1500)
    expect(h.live.phrases.phrases.reduce((sum, phrase) => sum + phrase.hints.length, 0)).toBe(29_200)
    expect(h.live.phrases.issues).toEqual([])
  })

  it('category registry: 30 Classic and 15 Junior tags, labels in five languages, fallback for unknown tags', () => {
    expect(CLASSIC_CATEGORY_TAGS).toHaveLength(30)
    expect(JUNIOR_CATEGORY_TAGS).toHaveLength(15)
    for (const tag of [...CLASSIC_CATEGORY_TAGS]) expect(Object.keys(officialCategoryLabels(tag, 'classic') ?? {}).sort()).toEqual(['de', 'en', 'es', 'fr', 'it'])
    expect(isOfficialCategory('sport', 'junior')).toBe(true)
    expect(categoryDisplayLabel('sport', 'it', 'junior')).toBe('Sport e divertimento')
    expect(categoryDisplayLabel('sport', 'it', 'classic')).toBe('Sport')
    expect(categoryDisplayLabel('foo-bar', 'en')).toBe('Foo bar')
  })
})
