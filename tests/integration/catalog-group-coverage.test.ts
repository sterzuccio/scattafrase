import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Coverage of the shipped catalogs by category and difficulty: every group
 * (category x difficulty) of the international Classic catalogs and of Family
 * keeps at least 20 solutions, and the frozen Junior category counts hold.
 * Read straight from the shipped files, independently from the loader.
 */

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(REPO, path), 'utf8')) as T
type Record = { id: string; tags: string[] }
const tally = (keys: string[]): { [key: string]: number } => {
  const out: { [key: string]: number } = {}
  for (const key of keys) out[key] = (out[key] ?? 0) + 1
  return out
}

describe('shipped catalogs: groups of at least 20 solutions', () => {
  const GROUPS = { en: 27, es: 18, fr: 18, de: 18 } as const
  it('81 international Classic groups (27 EN + 18 each ES, FR, DE), none under 20', () => {
    let total = 0
    for (const [language, expected] of Object.entries(GROUPS)) {
      const bundle = readJson<{ phrases: Array<{ difficulty: string; phrases: Record[] }> }>(`catalogs/classic/scattafrase-content.${language}.json`)
      const groups = tally(bundle.phrases.flatMap((file) => file.phrases.map((phrase) => `${file.difficulty}|${phrase.tags[0]}`)))
      expect(Object.keys(groups), language).toHaveLength(expected)
      expect(Math.min(...Object.values(groups)), language).toBeGreaterThanOrEqual(20)
      total += Object.keys(groups).length
    }
    expect(total).toBe(81)
  })

  it('Family: 45 groups (15 categories x 3 difficulties), each with at least 20 solutions; Junior category counts as frozen', () => {
    const family = new Set(readJson<string[]>('catalogs/junior/it/FAMILY.json'))
    const meta = readJson<Array<{ id: string; category: string; difficulty: string }>>('catalogs/junior/it/METADATA.json')
    expect(meta).toHaveLength(1500)
    expect(family.size).toBe(1301)
    const groups = tally(meta.filter((item) => family.has(item.id)).map((item) => `${item.category}|${item.difficulty}`))
    expect(Object.keys(groups)).toHaveLength(45)
    expect(Math.min(...Object.values(groups))).toBeGreaterThanOrEqual(20)
    expect(tally(meta.map((item) => item.category))).toEqual({
      'film-animati': 125, cartoni: 125, personaggi: 125, canzoni: 88, fiabe: 105, videogiochi: 98, giochi: 93, animali: 112,
      preistoria: 91, spazio: 85, cibo: 93, scuola: 94, sport: 95, magia: 91, avventure: 80
    })
  })
})
