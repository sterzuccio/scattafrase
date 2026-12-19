import { z } from 'zod'

export const catalogId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
export const SourceSchema = z.strictObject({ language: catalogId, difficulty: catalogId })
export type Source = z.infer<typeof SourceSchema>
export const extraSources = z.array(SourceSchema).max(15).optional()
export function sourcesOf(filter: Source & { additionalSources?: Source[] | undefined }): Source[] {
  return [{ language: filter.language, difficulty: filter.difficulty }, ...filter.additionalSources ?? []]
}

export function profile(language = 'it'): string {
  return language.split(/[-_]/)[0]!
}

/** Preserve the one-tile German sharp S before ordinary Unicode uppercasing. */
export function normalizeSpecial(text: string, language = 'it'): string {
  return profile(language) === 'de' ? text.replaceAll('ß', 'ẞ') : text
}

export function extraVowels(language?: string): string {
  switch (profile(language)) {
    case 'de': return 'ÄÖÜ'
    case 'fr': return 'ŒÆ'
    default: return ''
  }
}

export function extraConsonants(language?: string): string {
  switch (profile(language)) {
    case 'de': return 'ẞ'
    case 'es': return 'Ñ'
    default: return ''
  }
}
