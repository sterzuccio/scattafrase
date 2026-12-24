import registry from '../../catalogs/CATEGORIES.json' with { type: 'json' }
import { categoryLabel } from '../game/rules.ts'

/**
 * Category registry: UI labels, in the five interface languages, of
 * every official tag (Classic IT, international Classic, Junior). Pure module
 * shared by the server and the UI. Tags are free text for personal content: an
 * unknown tag falls back to `categoryLabel(tag)` (`modi-di-dire` -> `Modi di
 * dire`). A tag can exist in both audiences with different labels (`sport`):
 * the Junior label is used for Junior content, the Classic one otherwise.
 */

export const CATEGORY_UI_LANGUAGES = ['it', 'en', 'fr', 'es', 'de'] as const
export type CategoryUiLanguage = (typeof CATEGORY_UI_LANGUAGES)[number]
export type CategoryLabels = Record<CategoryUiLanguage, string>

type Registry = { format: string; version: number; uiLanguages: string[]; classic: Record<string, CategoryLabels>; junior: Record<string, CategoryLabels> }

const REGISTRY = registry as Registry

/** Official Classic tags (Classic IT and international catalogs). */
export const CLASSIC_CATEGORY_TAGS: readonly string[] = Object.keys(REGISTRY.classic)
/** Official Junior tags. */
export const JUNIOR_CATEGORY_TAGS: readonly string[] = Object.keys(REGISTRY.junior)

function uiLanguage(language: string): CategoryUiLanguage {
  const base = language.toLowerCase().split(/[-_]/)[0] ?? 'it'
  return (CATEGORY_UI_LANGUAGES as readonly string[]).includes(base) ? (base as CategoryUiLanguage) : 'it'
}

/** Registry labels of an official tag, or null for a tag outside the registry. */
export function officialCategoryLabels(tag: string, audience: 'classic' | 'junior' = 'classic'): CategoryLabels | null {
  const table = audience === 'junior' ? REGISTRY.junior : REGISTRY.classic
  if (Object.hasOwn(table, tag)) return table[tag] as CategoryLabels
  // A tag of the other audience still has a registered label (never a guess).
  const other = audience === 'junior' ? REGISTRY.classic : REGISTRY.junior
  return Object.hasOwn(other, tag) ? (other[tag] as CategoryLabels) : null
}

/** True when the tag is an official category of that audience. */
export function isOfficialCategory(tag: string, audience: 'classic' | 'junior'): boolean {
  return Object.hasOwn(audience === 'junior' ? REGISTRY.junior : REGISTRY.classic, tag)
}

/**
 * Label shown in the interface for a tag: registry label in the UI language
 * (`it`, `en`, `fr`, `es`, `de`; anything else falls back to Italian), else
 * the generic `categoryLabel(tag)`.
 */
export function categoryDisplayLabel(tag: string, language: string, audience: 'classic' | 'junior' = 'classic'): string {
  const labels = officialCategoryLabels(tag, audience)
  return labels ? labels[uiLanguage(language)] : categoryLabel(tag)
}
