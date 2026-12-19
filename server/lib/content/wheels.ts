import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { WheelSchema } from '../../../shared/schemas/content.ts'
import { toWheelSnapshot, type WheelSnapshot } from '../../../shared/game/wheel.ts'
import { formatIssuePath, type ContentIssue } from '../data/content-validation.ts'
import { resolveExistingWithin } from '../data/safe-path.ts'
// Runtime issues are logged: a JSON error is reported without quoting the file (it may contain a solution).
import { safeErrorMessage } from './editor-errors.ts'
import type { ContentOrigin } from './phrases.ts'

/**
 * Runtime wheel catalog. Same model as the phrase catalog: read
 * once at startup from `wheels/<id>.json` below the first content root that
 * provides at least one valid wheel (data directory, then the bundled
 * `examples/`). Invalid files are skipped and reported. The wheel used by a
 * round is snapshotted on the round (`rounds.wheel_json`), so later file
 * changes never alter a round in progress.
 */

export type WheelCatalog = {
  origin: ContentOrigin | 'none'
  /** Valid wheels; the default wheel (`standard` if present, else the first by id) comes first. */
  wheels: WheelSnapshot[]
  issues: ContentIssue[]
  byId(id: string): WheelSnapshot | undefined
}

/** Wheel ids are selectable by the Host (same bound as the round config content ids). */
const WHEEL_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const DEFAULT_WHEEL_ID = 'standard'

function readRoot(root: string, label: string): { wheels: WheelSnapshot[]; issues: ContentIssue[] } {
  const wheels: WheelSnapshot[] = []
  const issues: ContentIssue[] = []
  const dir = join(root, 'wheels')
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return { wheels, issues }
  } catch {
    return { wheels, issues }
  }
  let names: string[]
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && WHEEL_ID.test(entry.name.slice(0, -5)))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    issues.push({ file: `${label}/wheels`, path: '', message: `cannot read directory: ${error instanceof Error ? error.message : String(error)}` })
    return { wheels, issues }
  }
  const seen = new Set<string>()
  for (const name of names) {
    const relative = `wheels/${name}`
    const file = `${label}/${relative}`
    let json: unknown
    try {
      json = JSON.parse(readFileSync(resolveExistingWithin(root, relative), 'utf8'))
    } catch (error) {
      issues.push({ file, path: '', message: `cannot read JSON: ${safeErrorMessage(error)}` })
      continue
    }
    const parsed = WheelSchema.safeParse(json)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) issues.push({ file, path: formatIssuePath(issue.path), message: issue.message })
      continue
    }
    if (!WHEEL_ID.test(parsed.data.id)) {
      issues.push({ file, path: 'id', message: 'wheel ids use lowercase letters, digits, _ or - (max 64)' })
      continue
    }
    if (seen.has(parsed.data.id)) {
      issues.push({ file, path: 'id', message: `duplicate wheel id "${parsed.data.id}"` })
      continue
    }
    seen.add(parsed.data.id)
    wheels.push(toWheelSnapshot(parsed.data))
  }
  return { wheels, issues }
}

/** `pinned`: same rule as the phrase catalog. */
export function loadWheelCatalog(roots: ReadonlyArray<{ origin: ContentOrigin; dir: string }>, options: { pinned?: ContentOrigin } = {}): WheelCatalog {
  const issues: ContentIssue[] = []
  const pinned = roots.find((root) => root.origin === options.pinned)
  if (pinned) {
    const result = readRoot(pinned.dir, pinned.origin)
    return catalogOf(pinned.origin, result.wheels, result.issues)
  }
  for (const root of roots) {
    const result = readRoot(root.dir, root.origin)
    issues.push(...result.issues)
    if (result.wheels.length > 0) return catalogOf(root.origin, result.wheels, issues)
  }
  return catalogOf('none', [], issues)
}

function catalogOf(origin: WheelCatalog['origin'], wheels: WheelSnapshot[], issues: ContentIssue[]): WheelCatalog {
  const sorted = [...wheels].sort((a, b) => (a.id === DEFAULT_WHEEL_ID ? -1 : b.id === DEFAULT_WHEEL_ID ? 1 : a.id.localeCompare(b.id)))
  const index = new Map(sorted.map((wheel) => [wheel.id, wheel]))
  return { origin, wheels: sorted, issues, byId: (id) => index.get(id) }
}
