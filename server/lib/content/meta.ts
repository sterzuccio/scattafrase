import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { resolveWithin } from '../data/safe-path.ts'

/**
 * Editor metadata, stored with the content in the data directory
 * (`.editor/meta.json`, hidden: neither the catalogs nor `npm run verify`
 * read it as content) and written by the same atomic commit as the content
 * files, so it is part of every content backup.
 *
 * - `managed`: the data directory is the editable source of that kind (the
 *   bundled examples were copied once); the catalog then never falls
 *   back to `examples/`.
 * - `retired`: ids removed by the editor (deleted, or dropped by a restore),
 *   never generated or imported again. Hint ids are
 *   `<phraseId>#<hintId>`.
 */

export const EDITOR_META_DIR = '.editor'
export const EDITOR_META_FILE = `${EDITOR_META_DIR}/meta.json`

export const EditorMetaSchema = z.strictObject({
  format: z.literal('scattafrase-editor-meta'),
  version: z.literal(1),
  managed: z.strictObject({ phrases: z.boolean(), wheels: z.boolean() }),
  retired: z.strictObject({
    phrases: z.array(z.string().min(1).max(200)),
    hints: z.array(z.string().min(1).max(400)),
    wheels: z.array(z.string().min(1).max(200))
  })
})

export type EditorMeta = z.infer<typeof EditorMetaSchema>

export function emptyEditorMeta(): EditorMeta {
  return { format: 'scattafrase-editor-meta', version: 1, managed: { phrases: false, wheels: false }, retired: { phrases: [], hints: [], wheels: [] } }
}

export type MetaRead = { ok: true; meta: EditorMeta; exists: boolean } | { ok: false; reason: string }

/** Reads the metadata of a data directory; an absent file is the empty metadata. */
export function readEditorMeta(dataDir: string): MetaRead {
  let path: string
  // Reasons are shown in the editor and logged: never an absolute path nor a quote of the file.
  try {
    path = resolveWithin(dataDir, EDITOR_META_FILE)
  } catch {
    return { ok: false, reason: 'editor metadata path not allowed' }
  }
  if (!existsSync(path)) return { ok: true, meta: emptyEditorMeta(), exists: false }
  try {
    const parsed = EditorMetaSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
    if (!parsed.success) return { ok: false, reason: 'unexpected editor metadata format' }
    return { ok: true, meta: parsed.data, exists: true }
  } catch (error) {
    return { ok: false, reason: error instanceof SyntaxError ? 'editor metadata is not valid JSON' : 'editor metadata cannot be read (permissions or file type)' }
  }
}

/** Canonical bytes of the metadata file (sorted retired ids, trailing newline). */
export function serializeEditorMeta(meta: EditorMeta): string {
  const sorted: EditorMeta = {
    ...meta,
    retired: {
      phrases: [...new Set(meta.retired.phrases)].sort(),
      hints: [...new Set(meta.retired.hints)].sort(),
      wheels: [...new Set(meta.retired.wheels)].sort()
    }
  }
  return `${JSON.stringify(sorted, null, 2)}\n`
}

export function retiredHintKey(phraseId: string, hintId: string): string {
  return `${phraseId}#${hintId}`
}
