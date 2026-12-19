import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ZodType } from 'zod'
import {
  GameDefinitionSchema,
  PhraseFileSchema,
  PresetSchema,
  WheelSchema,
  type GameDefinition,
  type Phrase,
  type Preset,
  type Wheel
} from '../../../shared/schemas/content.ts'
import { resolveExistingWithin } from './safe-path.ts'

export type ContentKind = 'phrases' | 'wheels' | 'games' | 'presets'

export type ContentIssue = { file: string; path: string; message: string }

export type ContentReport = {
  files: Array<{ file: string; kind: ContentKind }>
  issues: ContentIssue[]
}

const SEGMENT = '[a-z0-9][a-z0-9_-]*'
const LOCATIONS: Array<{ kind: ContentKind; pattern: RegExp }> = [
  { kind: 'phrases', pattern: new RegExp(`^phrases/${SEGMENT}/${SEGMENT}\\.json$`) },
  { kind: 'wheels', pattern: new RegExp(`^wheels/${SEGMENT}\\.json$`) },
  { kind: 'games', pattern: new RegExp(`^games/${SEGMENT}\\.json$`) },
  { kind: 'presets', pattern: new RegExp(`^presets/${SEGMENT}\\.json$`) }
]

const SCHEMAS: Record<ContentKind, ZodType> = {
  phrases: PhraseFileSchema,
  wheels: WheelSchema,
  games: GameDefinitionSchema,
  presets: PresetSchema
}

/** Content kind from a POSIX path relative to the content root (language/difficulty come from the path). */
export function classifyContentFile(relativePosixPath: string): ContentKind | null {
  return LOCATIONS.find((location) => location.pattern.test(relativePosixPath))?.kind ?? null
}

export function formatIssuePath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((out, part) => {
    if (typeof part === 'number') return `${out}[${part}]`
    return out ? `${out}.${String(part)}` : String(part)
  }, '')
}

export function formatContentIssue(issue: ContentIssue): string {
  return `${issue.file}: ${issue.path || '<root>'}: ${issue.message}`
}

/**
 * Validates every JSON content file below `rootDir`.
 * `label` prefixes reported file names (for example `examples`).
 */
export function validateContentDirectory(rootDir: string, label = '.'): ContentReport {
  const report: ContentReport = { files: [], issues: [] }
  if (!existsSync(rootDir)) {
    report.issues.push({ file: label, path: '', message: 'content directory does not exist' })
    return report
  }

  const parsed: { phrases: Array<{ file: string; data: Phrase[] }>; wheels: Wheel[]; games: GameDefinition[]; presets: Array<{ file: string; data: Preset }> } = {
    phrases: [],
    wheels: [],
    games: [],
    presets: []
  }
  const ids: Record<'wheels' | 'games' | 'presets', Map<string, string>> = { wheels: new Map(), games: new Map(), presets: new Map() }

  for (const relativePath of listJsonFiles(rootDir)) {
    const file = `${label}/${relativePath}`
    const kind = classifyContentFile(relativePath)
    if (!kind) {
      report.issues.push({
        file,
        path: '',
        message: 'unrecognized content location (expected phrases/<language>/<difficulty>.json, wheels/*.json, games/*.json or presets/*.json)'
      })
      continue
    }
    report.files.push({ file, kind })

    let json: unknown
    try {
      json = JSON.parse(readFileSync(resolveExistingWithin(rootDir, relativePath), 'utf8'))
    } catch (error) {
      report.issues.push({ file, path: '', message: `cannot read JSON: ${error instanceof Error ? error.message : String(error)}` })
      continue
    }

    const result = SCHEMAS[kind].safeParse(json)
    if (!result.success) {
      for (const issue of result.error.issues) report.issues.push({ file, path: formatIssuePath(issue.path), message: issue.message })
      continue
    }

    if (kind === 'phrases') parsed.phrases.push({ file, data: result.data as Phrase[] })
    else {
      const entity = result.data as { id: string }
      const owner = ids[kind].get(entity.id)
      if (owner) report.issues.push({ file, path: 'id', message: `duplicate ${kind} id "${entity.id}" (also in ${owner})` })
      ids[kind].set(entity.id, file)
      if (kind === 'presets') parsed.presets.push({ file, data: result.data as Preset })
    }
  }

  // Phrase ids are stable and global across every language/difficulty file.
  const phraseOwners = new Map<string, string>()
  for (const { file, data } of parsed.phrases) {
    data.forEach((phrase, index) => {
      const owner = phraseOwners.get(phrase.id)
      if (owner && owner !== file) report.issues.push({ file, path: `[${index}].id`, message: `phrase id "${phrase.id}" is also used in ${owner}` })
      phraseOwners.set(phrase.id, file)
    })
  }

  // Presets may only reference wheels that exist in the same content set.
  for (const { file, data } of parsed.presets) {
    data.rounds.forEach((round, index) => {
      if (round.wheel !== null && !ids.wheels.has(round.wheel)) {
        report.issues.push({ file, path: `rounds[${index}].wheel`, message: `unknown wheel "${round.wheel}"` })
      }
    })
  }

  return report
}

/** Top-level directories of a content root that hold no content: editor backups. */
const NON_CONTENT_DIRS = new Set(['backups'])

function listJsonFiles(rootDir: string, prefix = ''): string[] {
  const files: string[] = []
  const entries = readdirSync(join(rootDir, prefix), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    // Dot entries (editor metadata, journal, temporary files) are never content.
    if (entry.name.startsWith('.')) continue
    if (prefix === '' && entry.isDirectory() && NON_CONTENT_DIRS.has(entry.name)) continue
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...listJsonFiles(rootDir, relativePath))
    else if (entry.name.endsWith('.json')) files.push(relativePath)
  }
  return files
}
