import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { CLASSIFICATION_FILE, ClassificationFileSchema, emptyClassification, type ClassificationFile } from '../../../shared/content/catalog.ts'
import { resolveWithin } from '../data/safe-path.ts'
import { EDITOR_META_DIR } from './meta.ts'

/**
 * Editor sidecars of the local layer (data directory, hidden `.editor/`),
 * written by the same atomic commit as the content files and part of every
 * content backup:
 *
 * - `classification.json` (`ClassificationFileSchema`): explicit audience of
 *   personal records and the official catalogs disabled locally. A personal
 *   record without an entry is Classic: never Junior or Family implicitly.
 * - `overrides.json`: for each local customization of an official record, the
 *   fingerprint of the official version it was made from. When the shipped
 *   official version changes, the editor reports "official update available"
 *   instead of overwriting the customization.
 */

export { CLASSIFICATION_FILE }
export const OVERRIDES_FILE = `${EDITOR_META_DIR}/overrides.json`

export const OverridesFileSchema = z.strictObject({
  format: z.literal('scattafrase-overrides'),
  version: z.literal(1),
  /** Official id -> fingerprint of the official version the customization started from. */
  base: z.record(z.string().min(1).max(200), z.string().regex(/^[0-9a-f]{32}$/))
})
export type OverridesFile = z.infer<typeof OverridesFileSchema>

export function emptyOverrides(): OverridesFile {
  return { format: 'scattafrase-overrides', version: 1, base: {} }
}

export type SidecarRead<T> = { ok: true; value: T; exists: boolean } | { ok: false; reason: string; value: T }

function readSidecar<T>(dataDir: string, file: string, schema: z.ZodType<T>, empty: () => T, label: string): SidecarRead<T> {
  let path: string
  try {
    path = resolveWithin(dataDir, file)
  } catch {
    return { ok: false, reason: `${label} path not allowed`, value: empty() }
  }
  if (!existsSync(path)) return { ok: true, value: empty(), exists: false }
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
    if (!parsed.success) return { ok: false, reason: `unexpected ${label} format`, value: empty() }
    return { ok: true, value: parsed.data, exists: true }
  } catch (error) {
    return { ok: false, reason: error instanceof SyntaxError ? `${label} is not valid JSON` : `${label} cannot be read (permissions or file type)`, value: empty() }
  }
}

/** Classification sidecar; an absent file is the empty classification (every personal record Classic, every catalog enabled). */
export function readClassification(dataDir: string): SidecarRead<ClassificationFile> {
  return readSidecar(dataDir, CLASSIFICATION_FILE, ClassificationFileSchema as z.ZodType<ClassificationFile>, emptyClassification, 'content classification')
}

export function readOverrides(dataDir: string): SidecarRead<OverridesFile> {
  return readSidecar(dataDir, OVERRIDES_FILE, OverridesFileSchema, emptyOverrides, 'official overrides')
}

/** Canonical bytes (sorted keys, trailing newline). */
export function serializeClassification(file: ClassificationFile): string {
  const phrases: ClassificationFile['phrases'] = {}
  for (const id of Object.keys(file.phrases).sort()) phrases[id] = file.phrases[id] as ClassificationFile['phrases'][string]
  return `${JSON.stringify({ format: file.format, version: file.version, phrases, disabledCatalogs: [...new Set(file.disabledCatalogs)].sort() }, null, 2)}\n`
}

export function serializeOverrides(file: OverridesFile): string {
  const base: Record<string, string> = {}
  for (const id of Object.keys(file.base).sort()) base[id] = file.base[id] as string
  return `${JSON.stringify({ format: file.format, version: file.version, base }, null, 2)}\n`
}

/** True when nothing needs to be stored (the file can be removed). */
export function isEmptyClassification(file: ClassificationFile): boolean {
  return Object.keys(file.phrases).length === 0 && file.disabledCatalogs.length === 0
}

export function isEmptyOverrides(file: OverridesFile): boolean {
  return Object.keys(file.base).length === 0
}
