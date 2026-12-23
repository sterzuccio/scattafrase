import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { useTempDirs } from '../support/temp-dir'
import { createHarness, REAL_EXAMPLES_DIR } from '../support/content-import'

/**
 * Integrity of the shipped catalogs, pinned: any change of a count, a digest,
 * an id or a classification makes this test fail (the catalogs are frozen;
 * a new edition updates these numbers on purpose). Complements
 * content-overlay.test.ts (SHA256SUMS self-consistency) and
 * pool-real-catalogs.test.ts (draws, isolation, coincidences in a game).
 */

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const temp = useTempDirs()
const sha = (path: string) => createHash('sha256').update(readFileSync(join(REPO, path))).digest('hex')

/** Digests of the files of the shipped edition (nine data files, the checksum list, the Classic IT files). */
const PINNED: Record<string, string> = {
  'catalogs/classic/scattafrase-content.en.json': '5e86d1ca9f4bb67ba3b2dd6da2f3b0f7aa7b14034f8162f44adbb75baf5f31be',
  'catalogs/classic/scattafrase-content.es.json': 'ae07b6652a2ed54fece18f33fb02879939c019b940d8ef69903d5fa5254478ac',
  'catalogs/classic/scattafrase-content.fr.json': '6c316fe2280f0844922487401e0cd5f0b0a9273e100bfa5ac183b115a86ed2ee',
  'catalogs/classic/scattafrase-content.de.json': '8173b5c8d9dbf31a9aebd96bd28c1971181f69924631ff9c844a0747fe4c93ee',
  'catalogs/junior/it/facile.json': '52ad3430063733a383330c68ec061d7761cae0823118f063f5de511483c7e615',
  'catalogs/junior/it/media.json': '557fbde903f7988a8f046b74d2a6f7514c064aab25b9c59146e5325f38ae3fbf',
  'catalogs/junior/it/difficile.json': 'a2640a5968343223d481d21f0d284b782dcf86d4fe02128105d767be5f20202a',
  'catalogs/junior/it/METADATA.json': '5637c4d22d8505f3d3637f771798ffac0b754b39c1b688f1c4c634cd695c111e',
  'catalogs/junior/it/FAMILY.json': 'f3a02694c3d3171573c33f6fafb8c39427584f2611db51d121991aa2602597ce',
  'catalogs/SHA256SUMS': '8cd45bdcbcc8314ef19e3cbb235f0403d27d892078f07d827b1442f73ac503a1',
  // Classic IT: byte-identical to the previous release.
  'examples/phrases/it/facile.json': '1e805efb6efd41bc73336f7aedfcb8b70cc3cfdac0ac128bb2566a13ffba8454',
  'examples/phrases/it/media.json': '82bab7a563e236c65a000800575e6b4db472fc8d7e207ddfc98832111ac45872',
  'examples/phrases/it/difficile.json': 'b4dc5f3e2f39a434dc105a72bc46a9d02719326509164409528f0c22a6fdd8b2'
}

const tally = <T>(items: readonly T[], key: (item: T) => string) => {
  const counts: Record<string, number> = {}
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1
  return counts
}

describe('shipped catalogs: pinned integrity', () => {
  const dataDir = temp.create()
  const h = createHarness(dataDir, { examples: REAL_EXAMPLES_DIR })
  const phrases = h.live.phrases.phrases

  it('digests of the edition files, the checksum list and Classic IT', () => {
    expect(Object.fromEntries(Object.keys(PINNED).map((path) => [path, sha(path)]))).toEqual(PINNED)
  })

  it('counts per catalog, hints, ids', () => {
    expect(h.live.phrases.issues).toEqual([])
    expect(tally(phrases, (phrase) => phrase.catalog)).toEqual({ 'classic-it': 3000, 'classic-en': 1000, 'classic-es': 600, 'classic-fr': 600, 'classic-de': 600, 'junior-it': 1500 })
    const classic = phrases.filter((phrase) => phrase.audience === 'classic')
    expect(classic).toHaveLength(5800)
    expect(classic.reduce((sum, phrase) => sum + phrase.hints.length, 0)).toBe(23_200)
    expect(phrases).toHaveLength(7300)
    expect(phrases.reduce((sum, phrase) => sum + phrase.hints.length, 0)).toBe(29_200)
    expect(phrases.every((phrase) => phrase.hints.length === 4)).toBe(true)
    expect(new Set(phrases.map((phrase) => phrase.id)).size).toBe(7300)
    expect(phrases.every((phrase) => phrase.origin === 'official')).toBe(true)
  })

  it('Junior: 1,500 Italian records, 6,000 hints, age bands, difficulties, Family 1,301 eligible and 199 excluded', () => {
    const junior = phrases.filter((phrase) => phrase.audience === 'junior')
    expect(junior).toHaveLength(1500)
    expect(junior.reduce((sum, phrase) => sum + phrase.hints.length, 0)).toBe(6000)
    expect(tally(junior, (phrase) => phrase.language)).toEqual({ it: 1500 })
    expect(tally(junior, (phrase) => String(phrase.ageBand))).toEqual({ '6-8': 493, '9-11': 652, '12-14': 355 })
    expect(tally(junior, (phrase) => phrase.difficulty)).toEqual({ facile: 493, media: 605, difficile: 402 })
    expect(tally(junior, (phrase) => (phrase.familyEligible ? 'eligible' : 'excluded'))).toEqual({ eligible: 1301, excluded: 199 })
    // Classic records never carry an age band or Family eligibility.
    expect(phrases.filter((phrase) => phrase.audience === 'classic' && (phrase.ageBand !== null || phrase.familyEligible))).toEqual([])
  })

  it('Family is a list of Junior ids, never a second copy of the records', () => {
    const family: unknown = JSON.parse(readFileSync(join(REPO, 'catalogs/junior/it/FAMILY.json'), 'utf8'))
    expect(Array.isArray(family) && family.every((id) => typeof id === 'string')).toBe(true)
    const ids = family as string[]
    expect(new Set(ids).size).toBe(1301)
    const juniorIds = new Set(phrases.filter((phrase) => phrase.audience === 'junior').map((phrase) => phrase.id))
    expect(ids.every((id) => juniorIds.has(id))).toBe(true)
    expect(new Set(phrases.filter((phrase) => phrase.familyEligible).map((phrase) => phrase.id))).toEqual(new Set(ids))
    // The only record files of Junior are the three difficulty files (1,500 records in all).
    const files = readdirSync(join(REPO, 'catalogs/junior/it')).sort()
    expect(files).toEqual(['FAMILY.json', 'METADATA.json', 'difficile.json', 'facile.json', 'media.json'])
    const records = ['facile', 'media', 'difficile'].reduce((sum, name) => sum + (JSON.parse(readFileSync(join(REPO, `catalogs/junior/it/${name}.json`), 'utf8')) as unknown[]).length, 0)
    expect(records).toBe(1500)
  })

  it('the 67 Junior/Classic textual coincidences share their anti-repetition key (never twice in one game)', () => {
    const classicKeys = new Set(phrases.filter((phrase) => phrase.audience === 'classic').map((phrase) => phrase.textKey))
    const shared = phrases.filter((phrase) => phrase.audience === 'junior' && classicKeys.has(phrase.textKey))
    expect(shared).toHaveLength(67)
    // All Italian: the key includes the language.
    expect(tally(shared, (phrase) => phrase.language)).toEqual({ it: 67 })
  })

  it('lineage of replaced and retired records', () => {
    const lineage = JSON.parse(readFileSync(join(REPO, 'catalogs/LINEAGE.json'), 'utf8')) as { fingerprints: Record<string, string[]>; retired: Record<string, { catalog: string; replacement: string | null }> }
    expect(Object.keys(lineage.fingerprints)).toHaveLength(243)
    expect(Object.keys(lineage.retired)).toHaveLength(44)
    const replaced = Object.entries(lineage.retired).filter(([, entry]) => entry.replacement !== null)
    expect(Object.fromEntries(replaced.map(([id, entry]) => [id, entry.replacement]))).toEqual({
      'sf-en-135da8287797a4': 'sf-en-2d2a6364b62c3a',
      'sf-en-50d0f8a388e0ad': 'sf-en-f93a9952833c25',
      'sf-en-ec598cd8f2e7cd': 'sf-en-944e94a554afec'
    })
    expect(tally(Object.values(lineage.retired), (entry) => entry.catalog)).toEqual({ 'classic-it': 41, 'classic-en': 3 })
    // A retired id is never a current record; every replacement is.
    const ids = new Set(phrases.map((phrase) => phrase.id))
    expect(Object.keys(lineage.retired).filter((id) => ids.has(id))).toEqual([])
    expect(replaced.every(([, entry]) => ids.has(entry.replacement as string))).toBe(true)
  })

  it('nothing is copied into the data directory (loading, editor view)', () => {
    h.editor.view()
    expect(existsSync(join(dataDir, 'phrases'))).toBe(false)
    expect(existsSync(join(dataDir, 'wheels'))).toBe(false)
    expect(existsSync(join(dataDir, 'backups'))).toBe(false)
  })
})
