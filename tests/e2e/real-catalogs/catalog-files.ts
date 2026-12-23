import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * The shipped official catalogs, read from the repository files by the TEST (no debug endpoint in the product):
 * the reference every real-catalog flow compares the drawn phrase against.
 */
export type OfficialPhrase = {
  id: string
  text: string
  language: string
  difficulty: string
  tags: string[]
  catalog: 'classic-it' | 'classic-en' | 'classic-es' | 'classic-fr' | 'classic-de' | 'junior-it'
  audience: 'classic' | 'junior'
  ageBand: string | null
  familyEligible: boolean
  hints: number
}

const root = resolve(import.meta.dirname, '..', '..', '..')
const json = (...parts: string[]) => JSON.parse(readFileSync(join(root, ...parts), 'utf8')) as unknown

type RawPhrase = { id: string; text: string; tags: string[]; hints: unknown[]; enabled?: boolean }

export const CLASSIC_LANGUAGES = ['it', 'en', 'es', 'fr', 'de'] as const
export type ClassicLanguage = (typeof CLASSIC_LANGUAGES)[number]
export const IT_DIFFICULTIES = ['facile', 'media', 'difficile'] as const

/** Comparison key: the solution as the Host shows it (case and spacing normalised). */
// The game keeps the German sharp S as one tile (ẞ, shared/game/languages.ts); plain uppercasing would turn it into SS.
export const norm = (text: string): string => text.normalize('NFC').replaceAll('ß', 'ẞ').replace(/\s+/g, ' ').trim().toLocaleUpperCase()

let cache: OfficialPhrase[] | null = null
export function officialPhrases(): OfficialPhrase[] {
  if (cache) return cache
  const out: OfficialPhrase[] = []
  for (const difficulty of IT_DIFFICULTIES) {
    for (const p of json('examples', 'phrases', 'it', `${difficulty}.json`) as RawPhrase[]) {
      if (p.enabled === false) continue
      out.push({ id: p.id, text: p.text, language: 'it', difficulty, tags: p.tags, catalog: 'classic-it', audience: 'classic', ageBand: null, familyEligible: false, hints: p.hints.length })
    }
  }
  for (const language of ['en', 'es', 'fr', 'de'] as const) {
    const file = json('catalogs', 'classic', `scattafrase-content.${language}.json`) as { phrases: Array<{ language: string; difficulty: string; phrases: RawPhrase[] }> }
    for (const group of file.phrases) {
      for (const p of group.phrases) {
        if (p.enabled === false) continue
        out.push({ id: p.id, text: p.text, language: group.language, difficulty: group.difficulty, tags: p.tags, catalog: `classic-${language}`, audience: 'classic', ageBand: null, familyEligible: false, hints: p.hints.length })
      }
    }
  }
  const meta = new Map((json('catalogs', 'junior', 'it', 'METADATA.json') as Array<{ id: string; ageBand: string; familyEligible: boolean }>).map((m) => [m.id, m]))
  const family = new Set(json('catalogs', 'junior', 'it', 'FAMILY.json') as string[])
  for (const difficulty of IT_DIFFICULTIES) {
    for (const p of json('catalogs', 'junior', 'it', `${difficulty}.json`) as RawPhrase[]) {
      if (p.enabled === false) continue
      const m = meta.get(p.id)
      out.push({ id: p.id, text: p.text, language: 'it', difficulty, tags: p.tags, catalog: 'junior-it', audience: 'junior', ageBand: m?.ageBand ?? null, familyEligible: family.has(p.id), hints: p.hints.length })
    }
  }
  cache = out
  return out
}

/** Difficulties offered by a Classic language (read from the files, not assumed). */
export function classicDifficulties(language: string): string[] {
  return [...new Set(officialPhrases().filter((p) => p.audience === 'classic' && p.language === language).map((p) => p.difficulty))]
}

export function totals(): { phrases: number; hints: number; byCatalog: Record<string, number> } {
  const all = officialPhrases()
  const byCatalog: Record<string, number> = {}
  for (const p of all) byCatalog[p.catalog] = (byCatalog[p.catalog] ?? 0) + 1
  return { phrases: all.length, hints: all.reduce((n, p) => n + p.hints, 0), byCatalog }
}
