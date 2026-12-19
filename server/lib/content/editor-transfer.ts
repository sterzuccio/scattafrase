import type { Clock } from '../../../shared/clock.ts'
import {
  CONTENT_BUNDLE_FILE_NAME,
  type BackupListResponse,
  type EditorMutationResponse,
  type FieldIssue,
  type ImportCommitResponse,
  type ImportPreview,
  type StoredPhrase
} from '../../../shared/content/editor.ts'
import { catalogText } from '../../../shared/game/phrase.ts'
import { PhraseFileSchema, WheelSchema } from '../../../shared/schemas/content.ts'
import type { Logger } from '../logger.ts'
import type { FileChange } from './atomic.ts'
import { BACKUP_RETENTION, BackupMissingError, listBackups, listManagedFiles, loadBackup } from './backups.ts'
import { buildBundle, parseImportSource, type ParsedImport } from './bundle.ts'
import type { ChangeRecord, EditorActor, ImportCommitInput, ImportInput } from './editor-service.ts'
import { EditorError, isEditorError, safeErrorMessage } from './editor-errors.ts'
import type { LiveCatalogs } from './live.ts'
import { EDITOR_META_FILE, EditorMetaSchema, emptyEditorMeta, retiredHintKey, serializeEditorMeta, type EditorMeta } from './meta.ts'
import { findPhrase, openWorking, phraseFileOf, requireWritable, wheelPathFor, type Kind, type Snapshot, type Working } from './working.ts'

/**
 * Import, export and restore of the content
 * editor. Import is all or nothing: the preview never writes, the commit
 * re-validates everything and applies one strategy to every id already
 * present; a retired id is never brought back. Restore puts back a validated
 * backup after backing up the current state; ids that disappear with it are
 * retired, so they are never reused for different content.
 */

type TransferDeps = {
  snapshot(): Snapshot
  commit(dataDir: string, changes: FileChange[], change: Omit<ChangeRecord, 'backupId'>, expectation: () => boolean): string
  write(working: Working, change: Omit<ChangeRecord, 'backupId'>, expectation: () => boolean, baseline: Snapshot): void
  response(extra?: { id?: string; warnings?: string[] }): EditorMutationResponse
  clock: Clock
  live: LiveCatalogs
  log: Logger
}

type Applied = ImportCommitResponse['applied']

/** Retired ids and unwritable targets of an import, against the working copy. */
function importProblems(working: Working, parsed: ParsedImport): FieldIssue[] {
  const problems: FieldIssue[] = []
  const retiredPhrases = new Set(working.meta.retired.phrases)
  const retiredHints = new Set(working.meta.retired.hints)
  const retiredWheels = new Set(working.meta.retired.wheels)
  parsed.phraseGroups.forEach((group, groupIndex) => {
    try {
      phraseFileOf(working, group.language, group.difficulty)
    } catch (error) {
      if (!isEditorError(error)) throw error
      problems.push({ path: `phrases[${groupIndex}]`, message: `Il file ${group.language}/${group.difficulty} della directory dati non è leggibile.` })
    }
    group.phrases.forEach((phrase, index) => {
      if (retiredPhrases.has(phrase.id)) problems.push({ path: `phrases[${groupIndex}][${index}].id`, message: `Identificativo "${phrase.id}" ritirato: non si può riportare in vita.` })
      for (const hint of phrase.hints) {
        if (retiredHints.has(retiredHintKey(phrase.id, hint.id))) problems.push({ path: `phrases[${groupIndex}][${index}].hints`, message: `Suggerimento "${hint.id}" di "${phrase.id}" ritirato: non si può riportare in vita.` })
      }
    })
  })
  parsed.wheels.forEach((wheel, index) => {
    if (retiredWheels.has(wheel.id)) problems.push({ path: `wheels[${index}].id`, message: `Ruota "${wheel.id}" ritirata: non si può riportare in vita.` })
    else if (!working.wheels.has(wheel.id)) {
      try {
        wheelPathFor(working, wheel.id)
      } catch (error) {
        if (!isEditorError(error)) throw error
        problems.push({ path: `wheels[${index}].id`, message: `Il file della ruota "${wheel.id}" nella directory dati non è leggibile.` })
      }
    }
  })
  return problems
}

function kindsOf(parsed: ParsedImport): Kind[] {
  const kinds: Kind[] = []
  if (parsed.phraseGroups.some((group) => group.phrases.length > 0)) kinds.push('phrases')
  if (parsed.wheels.length > 0) kinds.push('wheels')
  return kinds
}

/** Applies a validated import to the working copy with one strategy for every existing id. */
function applyImport(working: Working, parsed: ParsedImport, strategy: 'replace' | 'keep'): Applied {
  const applied: Applied = { phrasesAdded: 0, phrasesReplaced: 0, phrasesKept: 0, wheelsAdded: 0, wheelsReplaced: 0, wheelsKept: 0 }
  for (const group of parsed.phraseGroups) {
    if (group.phrases.length === 0) continue
    const target = phraseFileOf(working, group.language, group.difficulty)
    for (const phrase of group.phrases) {
      const location = findPhrase(working, phrase.id)
      if (!location) {
        target.phrases.push(phrase)
        target.touched = true
        applied.phrasesAdded += 1
        continue
      }
      if (strategy === 'keep') {
        applied.phrasesKept += 1
        continue
      }
      const original = location.file.phrases[location.index] as StoredPhrase
      const kept = new Set(phrase.hints.map((hint) => hint.id))
      for (const hint of original.hints) if (!kept.has(hint.id)) working.meta.retired.hints.push(retiredHintKey(phrase.id, hint.id))
      working.metaTouched = true
      if (location.file === target) {
        target.phrases[location.index] = phrase
      } else {
        location.file.phrases.splice(location.index, 1)
        location.file.touched = true
        target.phrases.push(phrase)
      }
      target.touched = true
      applied.phrasesReplaced += 1
    }
  }
  for (const wheel of parsed.wheels) {
    const entry = working.wheels.get(wheel.id)
    if (entry) {
      if (strategy === 'keep') {
        applied.wheelsKept += 1
        continue
      }
      entry.wheel = wheel
      entry.touched = true
      entry.copyBytes = null
      applied.wheelsReplaced += 1
    } else {
      working.wheels.set(wheel.id, { id: wheel.id, path: wheelPathFor(working, wheel.id), wheel, copyBytes: null, revision: null, existsInData: false, touched: true })
      applied.wheelsAdded += 1
    }
  }
  return applied
}

function idsOfFiles(files: ReadonlyArray<{ path: string; content: string }>): { phrases: Set<string>; hints: Set<string>; wheels: Set<string> } {
  const ids = { phrases: new Set<string>(), hints: new Set<string>(), wheels: new Set<string>() }
  for (const file of files) {
    let json: unknown
    try {
      json = JSON.parse(file.content)
    } catch {
      // An unreadable file has no ids the catalogs use.
      continue
    }
    if (file.path.startsWith('phrases/')) {
      const parsed = PhraseFileSchema.safeParse(json)
      for (const phrase of parsed.success ? parsed.data : []) {
        ids.phrases.add(phrase.id)
        for (const hint of phrase.hints) ids.hints.add(retiredHintKey(phrase.id, hint.id))
      }
    } else if (file.path.startsWith('wheels/')) {
      const parsed = WheelSchema.safeParse(json)
      if (parsed.success) ids.wheels.add(parsed.data.id)
    }
  }
  return ids
}

export function createTransferOperations(deps: TransferDeps) {
  const { snapshot, live } = deps

  const preview = (current: Snapshot, input: ImportInput): { preview: ImportPreview; parsed: ParsedImport } => {
    const parsed = parseImportSource(input.source, input)
    const result: ImportPreview = {
      valid: false,
      kind: parsed.kind,
      errors: [...parsed.errors],
      phrases: { total: 0, new: 0, existing: 0 },
      wheels: { total: 0, new: 0, existing: 0 },
      conflicts: [],
      revision: current.revision
    }
    if (parsed.unsupported) return { preview: result, parsed }
    const kinds = kindsOf(parsed)
    if (kinds.length === 0 && result.errors.length === 0) result.errors.push({ path: '', message: 'Il file non contiene frasi né ruote.' })
    let working: Working | null = null
    try {
      working = openWorking(current, kinds)
    } catch (error) {
      if (!isEditorError(error)) throw error
      result.errors.push(...(error.issues ?? [{ path: '', message: error.message }]))
    }
    if (working) {
      result.errors.push(...importProblems(working, parsed))
      for (const group of parsed.phraseGroups) {
        for (const phrase of group.phrases) {
          result.phrases.total += 1
          if (findPhrase(working, phrase.id)) {
            result.phrases.existing += 1
            result.conflicts.push({ kind: 'phrase', id: phrase.id })
          } else result.phrases.new += 1
        }
      }
      for (const wheel of parsed.wheels) {
        result.wheels.total += 1
        if (working.wheels.has(wheel.id)) {
          result.wheels.existing += 1
          result.conflicts.push({ kind: 'wheel', id: wheel.id })
        } else result.wheels.new += 1
      }
    }
    result.errors = result.errors.slice(0, 100)
    result.valid = result.errors.length === 0
    return { preview: result, parsed }
  }

  return {
    /** Import preview: validation report and conflicts; never writes anything. */
    previewImport(input: ImportInput): ImportPreview {
      return preview(snapshot(), input).preview
    },

    commitImport(input: ImportCommitInput, actor: EditorActor): ImportCommitResponse {
      const current = snapshot()
      requireWritable(current)
      if (current.revision !== input.revision) throw new EditorError('STALE_REVISION')
      const { preview: report, parsed } = preview(current, input)
      if (parsed.unsupported) throw new EditorError('IMPORT_UNSUPPORTED', { issues: report.errors })
      if (!report.valid) throw new EditorError('IMPORT_INVALID', { issues: report.errors })
      const working = openWorking(current, kindsOf(parsed))
      const applied = applyImport(working, parsed, input.strategy)
      const imported = parsed.phraseGroups.flatMap((group) => group.phrases.map((phrase) => ({ phrase, language: group.language, difficulty: group.difficulty })))
      const strategyKept = new Set(input.strategy === 'keep' ? report.conflicts.map((conflict) => `${conflict.kind}:${conflict.id}`) : [])
      deps.write(
        working,
        { operation: 'content:import', kind: 'content', itemId: null, actor, details: { strategy: input.strategy, source: parsed.kind ?? 'unknown', ...applied } },
        () =>
          imported.every(({ phrase, language, difficulty }) => {
            if (strategyKept.has(`phrase:${phrase.id}`)) return true
            const loaded = live.phrases.byId(phrase.id)
            return phrase.enabled ? loaded?.language === language && loaded.difficulty === difficulty && loaded.text === catalogText(phrase.text, language) : loaded === undefined
          }) && parsed.wheels.every((wheel) => strategyKept.has(`wheel:${wheel.id}`) || live.wheels.byId(wheel.id)?.sectors.length === wheel.segments.length),
        current
      )
      return { ...deps.response(), applied }
    },

    /** One versioned bundle of the content the game uses today. */
    exportBundle(): { fileName: string; body: string } {
      const current = snapshot()
      const phrases = current.phrases.files.flatMap((file) => (file.phrases ? [{ language: file.language, difficulty: file.difficulty, phrases: file.phrases }] : []))
      const wheels = current.wheels.files.flatMap((file) => (file.wheel ? [file.wheel] : []))
      return { fileName: CONTENT_BUNDLE_FILE_NAME, body: `${JSON.stringify(buildBundle(phrases, wheels, deps.clock.now()), null, 2)}\n` }
    },

    listBackups(): BackupListResponse {
      const current = snapshot()
      return { backups: current.dataDir ? listBackups(current.dataDir) : [], retention: BACKUP_RETENTION }
    },

    restoreBackup(input: { id: string; revision: string }, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      const { dataDir, meta } = requireWritable(current)
      if (current.revision !== input.revision) throw new EditorError('STALE_REVISION')
      let backup
      try {
        backup = loadBackup(dataDir, input.id)
      } catch (error) {
        if (error instanceof BackupMissingError) throw new EditorError('BACKUP_NOT_FOUND')
        deps.log.warn('content backup refused', { backup: input.id, error: safeErrorMessage(error) })
        throw new EditorError('BACKUP_INVALID')
      }
      const metaFile = backup.files.find((file) => file.path === EDITOR_META_FILE)
      const restoredMeta: EditorMeta = metaFile ? EditorMetaSchema.parse(JSON.parse(metaFile.content)) : emptyEditorMeta()
      const restored = idsOfFiles(backup.files)
      const present = idsOfFiles(listManagedFiles(dataDir))
      const examples = idsOfFiles(
        [...current.examples.phraseFiles, ...current.examples.wheelFiles].flatMap((file) => (file.error === null ? [{ path: file.path, content: file.bytes }] : []))
      )
      // Ids that disappear with the restore are retired; ids it brings back are the same records again.
      const retire = (kind: 'phrases' | 'hints' | 'wheels'): string[] => {
        const ids = new Set([...meta.retired[kind], ...restoredMeta.retired[kind]])
        for (const id of present[kind]) if (!restored[kind].has(id) && !examples[kind].has(id)) ids.add(id)
        for (const id of restored[kind]) ids.delete(id)
        return [...ids]
      }
      const nextMeta: EditorMeta = { ...restoredMeta, retired: { phrases: retire('phrases'), hints: retire('hints'), wheels: retire('wheels') } }
      const keep = new Set(backup.files.map((file) => file.path))
      const changes: FileChange[] = [
        ...backup.files.filter((file) => file.path !== EDITOR_META_FILE).map((file) => ({ path: file.path, content: file.content })),
        { path: EDITOR_META_FILE, content: serializeEditorMeta(nextMeta) },
        ...listManagedFiles(dataDir)
          .filter((file) => !keep.has(file.path) && file.path !== EDITOR_META_FILE)
          .map((file) => ({ path: file.path, content: null }))
      ]
      deps.commit(
        dataDir,
        changes,
        { operation: 'content:restore', kind: 'content', itemId: input.id, actor, details: { files: backup.files.length } },
        () => (!nextMeta.managed.phrases || live.phrases.origin === 'data') && (!nextMeta.managed.wheels || live.wheels.origin === 'data')
      )
      return deps.response()
    }
  }
}
