import { createHash } from 'node:crypto'
import { z } from 'zod'
import { cleanText } from '../../../shared/content/editor.ts'

/**
 * Lineage of the official catalogs (`catalogs/LINEAGE.json`, the content contract).
 *
 * For every official id, the fingerprints of the versions shipped in the past
 * (never the text: only a truncated SHA-256 of a canonical serialization), and
 * the official ids retired by a later edition. The overlay loader uses it to
 * tell an untouched local copy of an older official version (the new official
 * version wins) from a real customization (the local version wins).
 *
 * Fingerprint: SHA-256 of `JSON.stringify([text, [hint texts], [tags sorted]])`
 * after `cleanText` (NFC, collapsed whitespace), first 32 hex digits. Hint ids,
 * the enabled flags and the notes are not part of it: they are compared
 * separately (an untouched copy has every flag enabled and no own notes).
 */

export const LINEAGE_FILE = 'LINEAGE.json'

const FINGERPRINT = /^[0-9a-f]{32}$/

export const LineageSchema = z.strictObject({
  format: z.literal('scattafrase-lineage'),
  version: z.literal(1),
  algorithm: z.string().max(200),
  /** Official id -> fingerprints of earlier shipped versions (the current version is not listed). */
  fingerprints: z.record(z.string().min(1).max(200), z.array(z.string().regex(FINGERPRINT)).max(50)),
  /** Official ids removed by a later edition. */
  retired: z.record(
    z.string().min(1).max(200),
    z.strictObject({
      catalog: z.string().max(40),
      replacement: z.string().max(200).nullable(),
      /** Fingerprints of the shipped versions of the retired id. */
      fingerprints: z.array(z.string().regex(FINGERPRINT)).max(50)
    })
  ),
  sources: z.array(z.string().max(300)).max(100)
})
export type Lineage = z.infer<typeof LineageSchema>

export function emptyLineage(): Lineage {
  return { format: 'scattafrase-lineage', version: 1, algorithm: LINEAGE_ALGORITHM, fingerprints: {}, retired: {}, sources: [] }
}

export const LINEAGE_ALGORITHM = 'sha256(JSON.stringify([cleanText(text), hints.map(cleanText), tags.map(cleanText).sort()])).hex[0:32]'

export type FingerprintInput = { text: string; tags: readonly string[]; hints: ReadonlyArray<{ text: string }> }

/** Fingerprint of the editorial content of a record (text, hint texts, tags). */
export function contentFingerprint(record: FingerprintInput): string {
  const canonical = JSON.stringify([cleanText(record.text), record.hints.map((hint) => cleanText(hint.text)), record.tags.map((tag) => cleanText(tag)).sort()])
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32)
}
