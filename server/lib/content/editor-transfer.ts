import type { Clock } from '../../../shared/clock.ts'
import type { PersonalClassification } from '../../../shared/content/catalog.ts'
import {
  CONTENT_BUNDLE_FILE_NAME,
  type BackupListResponse,
  type EditorMutationResponse,
  type ImportCommitResponse,
  type ImportPreview
} from '../../../shared/content/editor.ts'
import { PhraseFileSchema, WheelSchema } from '../../../shared/schemas/content.ts'
import type { Logger } from '../logger.ts'
import type { FileChange } from './atomic.ts'
import { BACKUP_RETENTION, BackupMissingError, listBackups, listManagedFiles, loadBackup } from './backups.ts'
import { buildBundle, parseImportSource, type ContentBundle, type ParsedImport } from './bundle.ts'
import type { ChangeRecord, EditorActor, ExtraChanges, ImportCommitInput, ImportInput } from './editor-service.ts'
import { EditorError, isEditorError, safeErrorMessage } from './editor-errors.ts'
import { applyImportPlan, planImport, type ImportPlan } from './import-engine.ts'
import type { LiveCatalogs } from './live.ts'
import { EDITOR_META_FILE, EditorMetaSchema, emptyEditorMeta, retiredHintKey, serializeEditorMeta, type EditorMeta } from './meta.ts'
import { catalogText } from '../../../shared/game/phrase.ts'
import { openWorking, requireWritable, type Kind, type Snapshot, type Working } from './working.ts'

/**
 * Single-request import, export and restore of the content editor. Import
 * is all or nothing: the preview never writes, the commit re-validates
 * everything and applies one strategy to every id already present; a retired
 * id is never brought back; identical records are not rewritten. Restore puts
 * back a validated backup after backing up the current state; ids that
 * disappear with it are retired, so they are never reused for different
 * content. Large files use the chunked import (`editor-imports.ts`).
 */

type TransferDeps = {
  snapshot(): Snapshot
  commit(dataDir: string, changes: FileChange[], change: Omit<ChangeRecord, 'backupId'>, expectation: () => boolean, extra?: ExtraChanges): string
  write(working: Working, change: Omit<ChangeRecord, 'backupId'>, expectation: () => boolean, baseline: Snapshot, extra?: ExtraChanges): string
  response(extra?: { id?: string; warnings?: string[] }): EditorMutationResponse
  clock: Clock
  live: LiveCatalogs
  log: Logger
  maxPhrases: number
}

export function kindsOf(parsed: ParsedImport): Kind[] {
  const kinds: Kind[] = []
  if (parsed.phraseGroups.some((group) => group.phrases.length > 0) || (parsed.hidden?.length ?? 0) > 0) kinds.push('phrases')
  if (parsed.wheels.length > 0) kinds.push('wheels')
  return kinds
}

/** After the reload: what an applied import wrote is in force (or deliberately not drawn). */
export function importExpectation(live: LiveCatalogs, plan: ImportPlan, policy: 'keep' | 'replace', current: Snapshot, working: Working): () => boolean {
  const official = current.phrases.state.official
  return () =>
    plan.phrases.every((item) => {
      if (item.status === 'retired' || item.status === 'unchanged' || (item.status === 'changed' && policy === 'keep') || item.retiredOfficial) return true
      const loaded = live.phrases.byId(item.phrase.id)
      const record = official.byId.get(item.phrase.id)
      const enabledCatalog = record ? !working.classification.disabledCatalogs.includes(record.catalog) : true
      if (!item.phrase.enabled || !enabledCatalog) return loaded === undefined
      return loaded !== undefined && (loaded.text === catalogText(item.phrase.text, item.language) || loaded.text === record?.text)
    }) && (policy === 'keep' || plan.hide.every((id) => live.phrases.byId(id) === undefined)) && plan.wheels.every((item) => item.status === 'unchanged' || (item.status === 'changed' && policy === 'keep') || live.wheels.byId(item.wheel.id)?.sectors.length === item.wheel.segments.length)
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
  const limits = { phrases: deps.maxPhrases, hints: deps.maxPhrases * 4 }

  const preview = (current: Snapshot, input: ImportInput): { preview: ImportPreview; parsed: ParsedImport; plan: ImportPlan | null } => {
    const parsed = parseImportSource(input.source, input, limits)
    const result: ImportPreview = {
      valid: false,
      kind: parsed.kind,
      errors: [...parsed.errors],
      phrases: { total: 0, new: 0, existing: 0 },
      wheels: { total: 0, new: 0, existing: 0 },
      conflicts: [],
      revision: current.revision
    }
    if (parsed.unsupported) return { preview: result, parsed, plan: null }
    const kinds = kindsOf(parsed)
    if (kinds.length === 0 && result.errors.length === 0) result.errors.push({ path: '', message: 'Il file non contiene frasi né ruote.' })
    let working: Working | null = null
    try {
      working = openWorking(current, kinds)
    } catch (error) {
      if (!isEditorError(error)) throw error
      result.errors.push(...(error.issues ?? [{ path: '', message: error.message }]))
    }
    let plan: ImportPlan | null = null
    if (working) {
      plan = planImport(current, working, parsed, { retired: 'error' })
      result.errors.push(...plan.analysis.errors)
      for (const item of plan.phrases) {
        result.phrases.total += 1
        if (item.status === 'new') result.phrases.new += 1
        else if (item.status !== 'retired') {
          result.phrases.existing += 1
          result.conflicts.push({ kind: 'phrase', id: item.phrase.id })
        }
      }
      for (const item of plan.wheels) {
        result.wheels.total += 1
        if (item.status === 'new') result.wheels.new += 1
        else {
          result.wheels.existing += 1
          result.conflicts.push({ kind: 'wheel', id: item.wheel.id })
        }
      }
    }
    result.errors = result.errors.slice(0, 100)
    result.conflicts = result.conflicts.slice(0, 1_000)
    result.valid = result.errors.length === 0
    return { preview: result, parsed, plan }
  }

  /** Records shown by the editor, grouped by place; `localOnly`: customizations and personal content only. */
  const exportGroups = (current: Snapshot, localOnly: boolean) => {
    const groups = new Map<string, { language: string; difficulty: string; phrases: ContentBundle['phrases'][number]['phrases'] }>()
    const classification: Record<string, PersonalClassification> = {}
    for (const phrase of current.phrases.state.overlay.phrases) {
      if (phrase.duplicate || (localOnly && phrase.origin === 'official')) continue
      const key = `${phrase.language}/${phrase.difficulty}`
      const group = groups.get(key) ?? { language: phrase.language, difficulty: phrase.difficulty, phrases: [] }
      group.phrases.push(phrase.stored)
      groups.set(key, group)
      if (phrase.classification) classification[phrase.id] = phrase.classification
      // Shipped Junior/Family records: their audience travels with the file, so it survives an import where the official catalog is absent.
      else if (phrase.audience !== 'classic') classification[phrase.id] = { audience: phrase.audience, ageBand: phrase.ageBand, familyEligible: phrase.familyEligible }
    }
    const phrases = [...groups.values()].sort((a, b) => (a.language === b.language ? a.difficulty.localeCompare(b.difficulty) : a.language.localeCompare(b.language)))
    const hidden = localOnly ? [] : current.phrases.state.overlay.hidden.map((record) => record.id)
    return { phrases, classification, hidden }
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
      const plan = planImport(current, working, parsed, { retired: 'error' })
      const policy = input.strategy
      const result = applyImportPlan(working, plan, policy)
      // Historical response shape: an identical record counts as replaced (replace) or kept (keep).
      const applied: ImportCommitResponse['applied'] = {
        phrasesAdded: result.phrasesAdded,
        phrasesReplaced: result.phrasesReplaced + (policy === 'replace' ? result.phrasesUnchanged : 0),
        phrasesKept: result.phrasesKept + (policy === 'keep' ? result.phrasesUnchanged : 0),
        wheelsAdded: result.wheelsAdded,
        wheelsReplaced: result.wheelsReplaced + (policy === 'replace' ? plan.wheels.filter((item) => item.status === 'unchanged').length : 0),
        wheelsKept: result.wheelsKept - (policy === 'replace' ? plan.wheels.filter((item) => item.status === 'unchanged').length : 0)
      }
      deps.write(
        working,
        { operation: 'content:import', kind: 'content', itemId: null, actor, details: { strategy: policy, source: parsed.kind ?? 'unknown', ...applied } },
        importExpectation(live, plan, policy, current, working),
        current
      )
      return { ...deps.response(), applied }
    },

    /** One versioned bundle of the content shown by the editor (v1, or v2 with classified personal records). */
    exportBundle(options: { localOnly?: boolean } = {}): { fileName: string; body: string } {
      const current = snapshot()
      const { phrases, classification, hidden } = exportGroups(current, options.localOnly === true)
      const wheels = current.wheels.files.flatMap((file) => (file.wheel ? [file.wheel] : []))
      return { fileName: CONTENT_BUNDLE_FILE_NAME, body: `${JSON.stringify(buildBundle(phrases, wheels, deps.clock.now(), classification, hidden), null, 2)}\n` }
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
      const official = current.phrases.state.official
      const examples = idsOfFiles(current.examples.wheelFiles.flatMap((file) => (file.error === null ? [{ path: file.path, content: file.bytes }] : [])))
      for (const id of official.byId.keys()) examples.phrases.add(id)
      for (const record of official.records) for (const hint of record.stored.hints) examples.hints.add(retiredHintKey(record.id, hint.id))
      // Ids that disappear with the restore are retired; ids it brings back are the same records again.
      // Official ids are retired (hidden) only when the restored metadata says so.
      const retire = (kind: 'phrases' | 'hints' | 'wheels'): string[] => {
        const ids = new Set([...meta.retired[kind].filter((id) => kind !== 'phrases' || !official.byId.has(id)), ...restoredMeta.retired[kind]])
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
        () => !nextMeta.managed.wheels || live.wheels.origin === 'data'
      )
      return deps.response()
    }
  }
}
