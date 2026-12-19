import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock } from '../../../shared/clock.ts'
import {
  CONTENT_SEGMENT_PATTERN,
  validatePhraseDraft,
  validateWheelDraft,
  type EditorContentView,
  type EditorMutationResponse,
  type FieldIssue,
  type ImportStrategy,
  type PhraseDraft,
  type StoredPhrase,
  type WheelDraft
} from '../../../shared/content/editor.ts'
import { catalogText } from '../../../shared/game/phrase.ts'
import type { Logger } from '../logger.ts'
import { ContentWriteError, commitFiles, type CommitHooks, type FileChange } from './atomic.ts'
import { createBackup, listManagedFiles, loadBackup, pruneBackups } from './backups.ts'
import { EditorError, safeErrorMessage } from './editor-errors.ts'
import type { LiveCatalogs } from './live.ts'
import { retiredHintKey } from './meta.ts'
import { createTransferOperations } from './editor-transfer.ts'
import { buildEditorView } from './view.ts'
import { DEFAULT_WHEEL_ID } from './wheels.ts'
import {
  collectChanges,
  duplicatePhraseIds,
  findPhrase,
  nextNumberedId,
  nextPhraseId,
  openWorking,
  phraseFileOf,
  takeSnapshot,
  INTERRUPTED_WRITE_MESSAGE,
  wheelPathFor,
  type Snapshot,
  type Working
} from './working.ts'

/**
 * Content editor service ("Editor dei
 * contenuti"). Every write follows the same pipeline:
 * validate → prepare → backup → atomic replacement → reload → verify.
 * A failed commit changes nothing; a failed reload or verification restores
 * the backup just taken (fail closed). Operations are synchronous once the
 * request body is parsed, so writes are serialized in the process.
 */

export type EditorActor = 'local' | 'session'

export type ChangeOperation =
  | 'phrase:create'
  | 'phrase:update'
  | 'phrase:delete'
  | 'wheel:create'
  | 'wheel:update'
  | 'wheel:delete'
  | 'content:import'
  | 'content:restore'

/** Metadata-only change record: never phrase, solution or hint text. */
export type ChangeRecord = {
  operation: ChangeOperation
  kind: 'phrase' | 'wheel' | 'content'
  itemId: string | null
  backupId: string
  actor: EditorActor
  details: Record<string, string | number | boolean>
}

export type EditorTestHooks = {
  commit?: CommitHooks
  /** Runs after the files are replaced, before the reload (failure injection). */
  afterCommit?(): void
  /** Returning false forces a verification failure. */
  verify?(): boolean
}

export type ContentEditorOptions = {
  live: LiveCatalogs
  clock: Clock
  logger: Logger
  /** Ids already used by games (SQLite history): never generated again. */
  history?: () => { phrases: ReadonlySet<string>; hints: ReadonlySet<string> }
  recordChange?: (change: ChangeRecord) => void
  hooks?: EditorTestHooks
}

export type PhraseCreateInput = { language: string; difficulty: string; revision: string | null; phrase: PhraseDraft }
export type PhraseUpdateInput = { id: string; revision: string; language: string; difficulty: string; targetRevision: string | null; phrase: PhraseDraft }
export type ItemDeleteInput = { id: string; revision: string }
export type WheelCreateInput = { id: string; wheel: WheelDraft }
export type WheelUpdateInput = { id: string; revision: string; wheel: WheelDraft }
export type ImportInput = { source: unknown; language?: string | undefined; difficulty?: string | undefined }
export type ImportCommitInput = ImportInput & { strategy: ImportStrategy; revision: string }

export type ContentEditor = ReturnType<typeof createContentEditor>

type Expectation = () => boolean

const validationError = (issues: FieldIssue[]) => new EditorError('VALIDATION_FAILED', { issues })

export function createContentEditor(options: ContentEditorOptions) {
  const { live, clock, logger, hooks } = options
  const log = logger.child('content-editor')
  const listeners = new Set<() => void>()
  const history = () => options.history?.() ?? { phrases: new Set<string>(), hints: new Set<string>() }

  const snapshot = (): Snapshot => takeSnapshot(live.roots)

  /** Bytes on disk equal what was written (or the file is gone). */
  const onDisk = (dataDir: string, changes: readonly FileChange[]): boolean =>
    changes.every((change) => {
      const path = join(dataDir, change.path)
      if (change.content === null) return !existsSync(path)
      return existsSync(path) && readFileSync(path, 'utf8') === change.content
    })

  /** Puts back exactly the managed content of a backup (no new backup), then reloads. */
  const rollback = (dataDir: string, backupId: string): void => {
    const backup = loadBackup(dataDir, backupId)
    const keep = new Set(backup.files.map((file) => file.path))
    const changes: FileChange[] = [
      ...backup.files.map((file) => ({ path: file.path, content: file.content })),
      ...listManagedFiles(dataDir)
        .filter((file) => !keep.has(file.path))
        .map((file) => ({ path: file.path, content: null }))
    ]
    commitFiles(dataDir, changes)
    live.reload()
  }

  /** backup → atomic commit → reload → verify; returns the backup id. */
  const commit = (dataDir: string, changes: FileChange[], change: Omit<ChangeRecord, 'backupId'>, expectation: Expectation): string => {
    let backupId: string
    try {
      backupId = createBackup(dataDir, change.operation, clock.now())
    } catch (error) {
      log.error('content backup failed: nothing written', { error: messageOf(error) })
      throw new EditorError('WRITE_FAILED', { cause: error })
    }
    try {
      commitFiles(dataDir, changes, hooks?.commit)
    } catch (error) {
      const pending = error instanceof ContentWriteError && error.pending
      log.error('content write failed', { error: messageOf(error), pending })
      // Pending journal: the files are half replaced and the commit completes forward at the next start.
      // The running catalogs are left as they were (no reload of a mixed state) and the editor refuses writes until then.
      if (pending) throw new EditorError('WRITE_FAILED', { message: INTERRUPTED_WRITE_MESSAGE, cause: error })
      throw new EditorError('WRITE_FAILED', { cause: error })
    }
    try {
      hooks?.afterCommit?.()
      live.reload()
      if (!onDisk(dataDir, changes) || !expectation() || hooks?.verify?.() === false) throw new Error('catalog verification failed')
    } catch (error) {
      log.error('content verification failed: restoring the previous content', { error: messageOf(error), backup: backupId })
      try {
        rollback(dataDir, backupId)
      } catch (rollbackError) {
        log.error('content rollback failed', { error: messageOf(rollbackError), backup: backupId })
        // A rollback left pending completes at the next start: never load its half-applied files now, and say so.
        if (rollbackError instanceof ContentWriteError && rollbackError.pending) throw new EditorError('WRITE_FAILED', { message: INTERRUPTED_WRITE_MESSAGE, cause: rollbackError })
        live.reload()
      }
      throw new EditorError('WRITE_FAILED', { cause: error })
    }
    try {
      pruneBackups(dataDir)
    } catch (error) {
      log.warn('old content backups not removed', { error: messageOf(error) })
    }
    try {
      options.recordChange?.({ ...change, backupId })
    } catch (error) {
      log.error('content change log not written', { error: messageOf(error), operation: change.operation })
    }
    log.info('content changed', { operation: change.operation, kind: change.kind, id: change.itemId, backup: backupId })
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        log.warn('content change listener failed', { error: messageOf(error) })
      }
    }
    return backupId
  }

  /** Commits a working copy: never introduces a phrase id repeated across files. */
  const write = (working: Working, change: Omit<ChangeRecord, 'backupId'>, expectation: Expectation, baseline: Snapshot): void => {
    const existing = duplicatePhraseIds(baseline.data.phraseFiles)
    const introduced = [...duplicatePhraseIds(working.phrases.values())].filter((id) => !existing.has(id))
    if (introduced.length > 0) throw validationError(introduced.map((id) => ({ path: 'id', message: `Identificativo "${id}" già usato in un altro file.` })))
    const changes = collectChanges(working)
    commit(working.dataDir, changes, change, () => (working.meta.managed.phrases ? live.phrases.origin === 'data' : true) && (working.meta.managed.wheels ? live.wheels.origin === 'data' : true) && expectation())
  }

  const response = (extra: { id?: string; warnings?: string[] } = {}): EditorMutationResponse => {
    const result: EditorMutationResponse = { content: buildEditorView(snapshot()) }
    if (extra.id !== undefined) result.id = extra.id
    if (extra.warnings && extra.warnings.length > 0) result.warnings = extra.warnings
    return result
  }

  const takenPhraseIds = (working: Working, current: Snapshot): Set<string> => {
    const taken = new Set<string>(working.meta.retired.phrases)
    for (const file of working.phrases.values()) for (const phrase of file.phrases) taken.add(phrase.id)
    for (const file of current.examples.phraseFiles) for (const phrase of file.phrases ?? []) taken.add(phrase.id)
    for (const id of history().phrases) taken.add(id)
    return taken
  }

  const takenHintIds = (working: Working, phraseId: string, existing: Iterable<string>): Set<string> => {
    const taken = new Set<string>(existing)
    const prefix = `${phraseId}#`
    for (const key of working.meta.retired.hints) if (key.startsWith(prefix)) taken.add(key.slice(prefix.length))
    for (const key of history().hints) if (key.startsWith(prefix)) taken.add(key.slice(prefix.length))
    return taken
  }

  const checkSegments = (language: string, difficulty: string): void => {
    const issues: FieldIssue[] = []
    if (!CONTENT_SEGMENT_PATTERN.test(language)) issues.push({ path: 'language', message: 'Lingua: minuscole, cifre, _ o - (al massimo 64, inizia con lettera o cifra).' })
    if (!CONTENT_SEGMENT_PATTERN.test(difficulty)) issues.push({ path: 'difficulty', message: 'Difficoltà: minuscole, cifre, _ o - (al massimo 64, inizia con lettera o cifra).' })
    if (issues.length > 0) throw validationError(issues)
  }

  const viewFileRevision = (current: Snapshot, key: string): string | null => current.phrases.files.find((file) => file.key === key)?.revision ?? null

  const duplicateTextWarnings = (working: Working, id: string, language: string, text: string): string[] => {
    const normalized = catalogText(text, language)
    for (const file of working.phrases.values()) {
      if (file.language !== language) continue
      const twin = file.phrases.find((phrase) => phrase.id !== id && catalogText(phrase.text, language) === normalized)
      if (twin) return [`Esiste già una frase con lo stesso testo (${twin.id}).`]
    }
    return []
  }

  const expectPhrase = (id: string, record: StoredPhrase | null, language: string, difficulty: string): Expectation => () => {
    const loaded = live.phrases.byId(id)
    if (!record || !record.enabled) return loaded === undefined
    return loaded !== undefined && loaded.language === language && loaded.difficulty === difficulty && loaded.text === catalogText(record.text, language)
  }

  const editor = {
    view(): EditorContentView {
      return buildEditorView(snapshot())
    },

    onChange(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    createPhrase(input: PhraseCreateInput, actor: EditorActor): EditorMutationResponse {
      checkSegments(input.language, input.difficulty)
      const draft = validatePhraseDraft(input.phrase, input.language)
      if (!draft.ok) throw validationError(draft.issues)
      if (draft.value.hints.some((hint) => hint.id !== null)) throw validationError([{ path: 'hints', message: 'Un suggerimento nuovo non ha ancora un identificativo.' }])
      const current = snapshot()
      const key = `${input.language}/${input.difficulty}`
      if (viewFileRevision(current, key) !== input.revision) throw new EditorError('STALE_REVISION')
      const working = openWorking(current, ['phrases'])
      const file = phraseFileOf(working, input.language, input.difficulty)
      const id = nextPhraseId(input.language, input.difficulty, takenPhraseIds(working, current))
      const hintIds = takenHintIds(working, id, [])
      const hints = draft.value.hints.map((hint) => {
        const hintId = nextNumberedId('h', hintIds)
        hintIds.add(hintId)
        return { id: hintId, text: hint.text, enabled: hint.enabled }
      })
      const record: StoredPhrase = { id, text: draft.value.text, tags: draft.value.tags, hints, enabled: draft.value.enabled, notes: draft.value.notes }
      const warnings = duplicateTextWarnings(working, id, input.language, record.text)
      file.phrases.push(record)
      file.touched = true
      write(working, { operation: 'phrase:create', kind: 'phrase', itemId: id, actor, details: { language: input.language, difficulty: input.difficulty, hints: hints.length, enabled: record.enabled } }, expectPhrase(id, record, input.language, input.difficulty), current)
      return response({ id, warnings })
    },

    updatePhrase(input: PhraseUpdateInput, actor: EditorActor): EditorMutationResponse {
      checkSegments(input.language, input.difficulty)
      const draft = validatePhraseDraft(input.phrase, input.language)
      if (!draft.ok) throw validationError(draft.issues)
      const current = snapshot()
      const source = current.phrases.files.find((file) => file.phrases?.some((phrase) => phrase.id === input.id))
      if (!source) throw new EditorError('NOT_FOUND')
      if (source.revision !== input.revision) throw new EditorError('STALE_REVISION')
      const targetKey = `${input.language}/${input.difficulty}`
      const moving = targetKey !== source.key
      if (moving && viewFileRevision(current, targetKey) !== input.targetRevision) throw new EditorError('STALE_REVISION')
      const working = openWorking(current, ['phrases'])
      const location = findPhrase(working, input.id)
      if (!location) throw new EditorError('NOT_FOUND')
      const original = location.file.phrases[location.index] as StoredPhrase
      const originalHintIds = new Set(original.hints.map((hint) => hint.id))
      const unknown = draft.value.hints.findIndex((hint) => hint.id !== null && !originalHintIds.has(hint.id))
      if (unknown >= 0) throw validationError([{ path: `hints[${unknown}].id`, message: 'Suggerimento sconosciuto: ricarica.' }])
      const kept = new Set(draft.value.hints.flatMap((hint) => (hint.id === null ? [] : [hint.id])))
      const removed = [...originalHintIds].filter((hintId) => !kept.has(hintId))
      const hintIds = takenHintIds(working, input.id, originalHintIds)
      const hints = draft.value.hints.map((hint) => {
        if (hint.id !== null) return { id: hint.id, text: hint.text, enabled: hint.enabled }
        const hintId = nextNumberedId('h', hintIds)
        hintIds.add(hintId)
        return { id: hintId, text: hint.text, enabled: hint.enabled }
      })
      if (removed.length > 0) {
        working.meta.retired.hints.push(...removed.map((hintId) => retiredHintKey(input.id, hintId)))
        working.metaTouched = true
      }
      const record: StoredPhrase = { id: input.id, text: draft.value.text, tags: draft.value.tags, hints, enabled: draft.value.enabled, notes: draft.value.notes }
      if (moving) {
        const target = phraseFileOf(working, input.language, input.difficulty)
        location.file.phrases.splice(location.index, 1)
        location.file.touched = true
        target.phrases.push(record)
        target.touched = true
      } else {
        location.file.phrases[location.index] = record
        location.file.touched = true
      }
      const warnings = duplicateTextWarnings(working, input.id, input.language, record.text)
      write(
        working,
        { operation: 'phrase:update', kind: 'phrase', itemId: input.id, actor, details: { language: input.language, difficulty: input.difficulty, moved: moving, hints: hints.length, hintsRemoved: removed.length, enabled: record.enabled } },
        expectPhrase(input.id, record, input.language, input.difficulty),
        current
      )
      return response({ id: input.id, warnings })
    },

    deletePhrase(input: ItemDeleteInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      const source = current.phrases.files.find((file) => file.phrases?.some((phrase) => phrase.id === input.id))
      if (!source) throw new EditorError('NOT_FOUND')
      if (source.revision !== input.revision) throw new EditorError('STALE_REVISION')
      const working = openWorking(current, ['phrases'])
      const location = findPhrase(working, input.id)
      if (!location) throw new EditorError('NOT_FOUND')
      const [removed] = location.file.phrases.splice(location.index, 1)
      location.file.touched = true
      working.meta.retired.phrases.push(input.id)
      working.meta.retired.hints.push(...(removed?.hints ?? []).map((hint) => retiredHintKey(input.id, hint.id)))
      working.metaTouched = true
      write(working, { operation: 'phrase:delete', kind: 'phrase', itemId: input.id, actor, details: { language: location.file.language, difficulty: location.file.difficulty } }, () => live.phrases.byId(input.id) === undefined, current)
      return response()
    },

    ...wheelOperations(),
    ...transferOperations()
  }

  function wheelOperations() {
    return {
      createWheel(input: WheelCreateInput, actor: EditorActor): EditorMutationResponse {
        const issues: FieldIssue[] = []
        if (!CONTENT_SEGMENT_PATTERN.test(input.id)) issues.push({ path: 'id', message: 'Identificativo: minuscole, cifre, _ o - (al massimo 64, inizia con lettera o cifra).' })
        const draft = validateWheelDraft(input.wheel)
        if (!draft.ok) issues.push(...draft.issues)
        if (issues.length > 0 || !draft.ok) throw validationError(issues)
        if (draft.value.segments.some((segment) => segment.id !== null)) throw validationError([{ path: 'segments', message: 'Un settore nuovo non ha ancora un identificativo.' }])
        const current = snapshot()
        const working = openWorking(current, ['wheels'])
        if (working.wheels.has(input.id) || current.wheels.files.some((file) => file.id === input.id)) throw new EditorError('ID_TAKEN')
        if (working.meta.retired.wheels.includes(input.id)) throw new EditorError('ID_RETIRED')
        const path = wheelPathFor(working, input.id)
        const segmentIds = new Set<string>()
        const segments = draft.value.segments.map((segment) => {
          const id = nextNumberedId('s', segmentIds)
          segmentIds.add(id)
          return segment.value === null ? { id, type: segment.type } : { id, type: segment.type, value: segment.value }
        })
        working.wheels.set(input.id, { id: input.id, path, wheel: { id: input.id, name: draft.value.name, segments }, copyBytes: null, revision: null, existsInData: false, touched: true })
        write(working, { operation: 'wheel:create', kind: 'wheel', itemId: input.id, actor, details: { segments: segments.length } }, () => live.wheels.byId(input.id)?.sectors.length === segments.length, current)
        return response({ id: input.id })
      },

      updateWheel(input: WheelUpdateInput, actor: EditorActor): EditorMutationResponse {
        const draft = validateWheelDraft(input.wheel)
        if (!draft.ok) throw validationError(draft.issues)
        const current = snapshot()
        const file = current.wheels.files.find((item) => item.wheel && item.id === input.id)
        if (!file) throw new EditorError('NOT_FOUND')
        if (file.revision !== input.revision) throw new EditorError('STALE_REVISION')
        const working = openWorking(current, ['wheels'])
        const entry = working.wheels.get(input.id)
        if (!entry) throw new EditorError('NOT_FOUND')
        const known = new Set(entry.wheel.segments.map((segment) => segment.id))
        const unknown = draft.value.segments.findIndex((segment) => segment.id !== null && !known.has(segment.id))
        if (unknown >= 0) throw validationError([{ path: `segments[${unknown}].id`, message: 'Settore sconosciuto: ricarica.' }])
        const segmentIds = new Set<string>([...known])
        const segments = draft.value.segments.map((segment) => {
          let id = segment.id
          if (id === null) {
            id = nextNumberedId('s', segmentIds)
            segmentIds.add(id)
          }
          return segment.value === null ? { id, type: segment.type } : { id, type: segment.type, value: segment.value }
        })
        entry.wheel = { id: input.id, name: draft.value.name, segments }
        entry.touched = true
        entry.copyBytes = null
        write(working, { operation: 'wheel:update', kind: 'wheel', itemId: input.id, actor, details: { segments: segments.length } }, () => {
          const loaded = live.wheels.byId(input.id)
          return loaded !== undefined && loaded.name === draft.value.name && loaded.sectors.length === segments.length
        }, current)
        return response({ id: input.id })
      },

      deleteWheel(input: ItemDeleteInput, actor: EditorActor): EditorMutationResponse {
        const current = snapshot()
        const file = current.wheels.files.find((item) => item.wheel && item.id === input.id)
        if (!file) throw new EditorError('NOT_FOUND')
        if (input.id === DEFAULT_WHEEL_ID) throw new EditorError('PROTECTED_WHEEL', { message: 'La ruota standard non si può eliminare.' })
        if (current.wheels.files.filter((item) => item.wheel).length <= 1) throw new EditorError('PROTECTED_WHEEL', { message: "È l'ultima ruota utilizzabile: non si può eliminare." })
        if (file.revision !== input.revision) throw new EditorError('STALE_REVISION')
        const working = openWorking(current, ['wheels'])
        const entry = working.wheels.get(input.id)
        if (!entry) throw new EditorError('NOT_FOUND')
        working.wheels.delete(input.id)
        working.deletedPaths.add(entry.path)
        working.meta.retired.wheels.push(input.id)
        working.metaTouched = true
        write(working, { operation: 'wheel:delete', kind: 'wheel', itemId: input.id, actor, details: {} }, () => live.wheels.byId(input.id) === undefined && live.wheels.wheels.length > 0, current)
        return response()
      }
    }
  }

  function transferOperations() {
    return createTransferOperations({
      snapshot,
      commit,
      write,
      response,
      clock,
      live,
      log
    })
  }

  return editor
}

function messageOf(error: unknown): string {
  return safeErrorMessage(error)
}
