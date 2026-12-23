import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock } from '../../../shared/clock.ts'
import { classificationFitsLanguage, type OfficialCatalogId, type PersonalClassification } from '../../../shared/content/catalog.ts'
import { JUNIOR_LANGUAGE_MESSAGE } from './junior-language.ts'
import {
  CONTENT_SEGMENT_PATTERN,
  EDITOR_LIMITS,
  validatePhraseDraft,
  validateWheelDraft,
  type EditorChangesResponse,
  type EditorContentView,
  type EditorMutationResponse,
  type EditorViewDelta,
  type EditorQuery,
  type FieldIssue,
  type ImportStrategy,
  type PhraseDraft,
  type StoredPhrase,
  type WheelDraft
} from '../../../shared/content/editor.ts'
import { diffEditorIndex, indexEditorView, type EditorViewIndex } from '../../../shared/content/editor-delta.ts'
import { catalogText } from '../../../shared/game/phrase.ts'
import type { Logger } from '../logger.ts'
import { ContentWriteError, commitFiles, type CommitHooks, type FileChange } from './atomic.ts'
import { createBackup, listManagedFiles, loadBackup, pruneBackups } from './backups.ts'
import { EditorError, safeErrorMessage } from './editor-errors.ts'
import type { LiveCatalogs } from './live.ts'
import { retiredHintKey } from './meta.ts'
import { createTransferOperations } from './editor-transfer.ts'
import { detectMemoryLimit, importCapacity } from './import-capacity.ts'
import { createImportOperations } from './editor-imports.ts'
import type { ImportStoreHooks } from './import-sessions.ts'
import { contentFingerprint } from './lineage.ts'
import { buildEditorView } from './view.ts'
import { DEFAULT_WHEEL_ID } from './wheels.ts'
import {
  collectChanges,
  duplicatePhraseIds,
  findPhrase,
  locationRevision,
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
 *
 * official records are never copied. Editing one writes a local
 * customization (an override with the same id), deleting one hides it, and
 * "restore official" removes both. Personal records carry an optional
 * classification (audience, age band, Family) in `.editor/classification.json`,
 * written by the same atomic commit.
 */

export type EditorActor = 'local' | 'session'

export type ChangeOperation =
  | 'phrase:create'
  | 'phrase:update'
  | 'phrase:delete'
  | 'phrase:restore'
  | 'phrase:classify'
  | 'catalog:toggle'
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
  /** Before the content backup of a write (failure injection: backup failure). */
  beforeBackup?(): void
  /** Runs after the files are replaced, before the reload (failure injection). */
  afterCommit?(): void
  /** Returning false forces a verification failure. */
  verify?(): boolean
  /** Chunked import staging writes (failure injection: disk full). */
  imports?: ImportStoreHooks
}

export type ContentEditorOptions = {
  live: LiveCatalogs
  clock: Clock
  logger: Logger
  /** Ids already used by games (SQLite history): never generated again. */
  history?: () => { phrases: ReadonlySet<string>; hints: ReadonlySet<string> }
  recordChange?: (change: ChangeRecord) => void
  hooks?: EditorTestHooks
  /** Phrases per import (default 20,000, at most 50,000). */
  importMaxPhrases?: number
  /** Memory limit used to check the import maximum (default: container limit or machine memory). */
  importMemoryBytes?: number
}

export type PhraseCreateInput = { language: string; difficulty: string; revision: string | null; phrase: PhraseDraft; classification?: PersonalClassification | undefined }
export type PhraseUpdateInput = { id: string; revision: string; language: string; difficulty: string; targetRevision: string | null; phrase: PhraseDraft; classification?: PersonalClassification | undefined }
export type ItemDeleteInput = { id: string; revision: string }
export type ContentRevisionInput = { id: string; revision: string }
export type ClassifyInput = { id: string; revision: string; classification: PersonalClassification }
export type CatalogToggleInput = { catalog: OfficialCatalogId; enabled: boolean; revision: string }
export type WheelCreateInput = { id: string; wheel: WheelDraft }
export type WheelUpdateInput = { id: string; revision: string; wheel: WheelDraft }
export type ImportInput = { source: unknown; language?: string | undefined; difficulty?: string | undefined }
export type ImportCommitInput = ImportInput & { strategy: ImportStrategy; revision: string }

export type ContentEditor = ReturnType<typeof createContentEditor>

type Expectation = () => boolean
/** Extra files of the same atomic commit, built once the backup id is known. */
export type ExtraChanges = (backupId: string) => FileChange[]

const validationError = (issues: FieldIssue[]) => new EditorError('VALIDATION_FAILED', { issues })

/** Configured import maximum: default 20,000, never above the hard cap of 50,000. */
export function importMaxPhrases(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) return EDITOR_LIMITS.importPhrasesMax
  return Math.min(value, EDITOR_LIMITS.importPhrasesHardMax)
}

export function createContentEditor(options: ContentEditorOptions) {
  const { live, clock, logger, hooks } = options
  const log = logger.child('content-editor')
  const listeners = new Set<() => void>()
  const history = () => options.history?.() ?? { phrases: new Set<string>(), hints: new Set<string>() }
  // Import capacity (server/lib/content/import-capacity.ts): the configured maximum, lowered when the memory cannot sustain it.
  const capacity = importCapacity(importMaxPhrases(options.importMaxPhrases), options.importMemoryBytes ?? detectMemoryLimit())
  const maxPhrases = capacity.phrases
  if (capacity.limitedByMemory) log.warn('import maximum lowered to fit the memory', { configured: capacity.configured, accepted: capacity.phrases, fileBytes: capacity.fileBytes })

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
  const commit = (dataDir: string, base: FileChange[], change: Omit<ChangeRecord, 'backupId'>, expectation: Expectation, extra?: ExtraChanges): string => {
    let backupId: string
    try {
      hooks?.beforeBackup?.()
      backupId = createBackup(dataDir, change.operation, clock.now())
    } catch (error) {
      log.error('content backup failed: nothing written', { error: messageOf(error) })
      throw new EditorError('WRITE_FAILED', { cause: error })
    }
    const changes = extra ? [...base, ...extra(backupId)] : base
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

  /** Commits a working copy: never introduces a phrase id repeated across files. Returns the backup id. */
  const write = (working: Working, change: Omit<ChangeRecord, 'backupId'>, expectation: Expectation, baseline: Snapshot, extra?: ExtraChanges): string => {
    const existing = duplicatePhraseIds(baseline.data.phraseFiles)
    const introduced = [...duplicatePhraseIds(working.phrases.values())].filter((id) => !existing.has(id))
    if (introduced.length > 0) throw validationError(introduced.slice(0, 50).map((id) => ({ path: 'id', message: `Identificativo "${id}" già usato in un altro file.` })))
    const changes = collectChanges(working)
    return commit(working.dataDir, changes, change, () => (working.meta.managed.wheels ? live.wheels.origin === 'data' : true) && expectation(), extra)
  }

  // Incremental answers: a compact index of the last whole view sent is kept
  // (never the records) and every mutation answers with the changes from it.
  // Its version is this process (official catalogs are read once per start)
  // plus the content revision, so a page applies changes only to the very
  // state it holds.
  const instance = randomBytes(6).toString('hex')
  let lastSent: EditorViewIndex | null = null

  const buildFull = (): EditorContentView => {
    const current = snapshot()
    return buildEditorView(current, { importMaxPhrases: maxPhrases, importFileBytes: capacity.fileBytes, version: `${instance}.${current.revision}` })
  }

  const fullView = (): EditorContentView => {
    const built = buildFull()
    lastSent = indexEditorView(built)
    return built
  }

  /** The whole view, or a filtered one (`content/query`: never a base for changes). */
  const view = (query?: EditorQuery): EditorContentView => {
    if (!query || Object.values(query).every((value) => value === undefined)) return fullView()
    const current = snapshot()
    return buildEditorView(current, { importMaxPhrases: maxPhrases, importFileBytes: capacity.fileBytes, version: `${instance}.${current.revision}.filtered`, query })
  }

  /** Changes from the last view sent to the current state (empty base when none was sent: the page reloads). */
  const delta = (): EditorViewDelta => {
    const after = buildFull()
    const result = diffEditorIndex(lastSent ?? { version: '', hidden: [], places: new Map() }, after)
    lastSent = result.index
    // Nothing sent before (e.g. after a restart): an empty change set the page cannot apply, so it reloads.
    if (result.delta.base === '') return { ...result.delta, phrases: { ...result.delta.phrases, removed: [], patches: [], inserts: [] } }
    return result.delta
  }

  /** `content/changes`: the changes since `since` when it is the last view sent, else the whole view. */
  const changes = (since: string): EditorChangesResponse => {
    if (lastSent && lastSent.version === since) return { delta: delta() }
    return { content: fullView() }
  }

  const response = (extra: { id?: string; warnings?: string[] } = {}): EditorMutationResponse => {
    const result: EditorMutationResponse = { delta: delta() }
    if (extra.id !== undefined) result.id = extra.id
    if (extra.warnings && extra.warnings.length > 0) result.warnings = extra.warnings
    return result
  }

  /** Ids never generated: local and official ids, retired ones (editor and editions) and the game history. */
  const takenPhraseIds = (working: Working, current: Snapshot): Set<string> => {
    const taken = new Set<string>(working.meta.retired.phrases)
    for (const file of working.phrases.values()) for (const phrase of file.phrases) taken.add(phrase.id)
    const official = current.phrases.state.official
    for (const id of official.byId.keys()) taken.add(id)
    for (const id of official.quarantined) taken.add(id)
    for (const id of Object.keys(official.lineage.retired)) taken.add(id)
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

  const duplicateTextWarnings = (current: Snapshot, id: string, language: string, text: string): string[] => {
    const normalized = catalogText(text, language)
    const twin = current.phrases.state.overlay.phrases.find((phrase) => phrase.id !== id && phrase.language === language && phrase.text === normalized)
    return twin ? [`Esiste già una frase con lo stesso testo (${twin.id}).`] : []
  }

  const setClassification = (working: Working, id: string, classification: PersonalClassification | undefined): void => {
    if (classification === undefined) return
    working.classification.phrases[id] = classification
    working.classificationTouched = true
  }

  /** Junior/Family content language (`AUDIENCE_CONTENT_LANGUAGES`): an explicit refusal, never a silent change of language or audience. */
  const requireLanguageFit = (classification: PersonalClassification | undefined, language: string): void => {
    if (classification && !classificationFitsLanguage(classification, language)) throw validationError([{ path: 'classification.audience', message: JUNIOR_LANGUAGE_MESSAGE }])
  }

  const dropClassification = (working: Working, id: string): void => {
    if (!Object.hasOwn(working.classification.phrases, id)) return
    delete working.classification.phrases[id]
    working.classificationTouched = true
  }

  /**
   * After the reload: the record is drawn with its text when it should be, and
   * not drawn otherwise. `officialText`: an untouched copy shows the official version.
   */
  const expectPhrase = (id: string, record: StoredPhrase | null, language: string, difficulty: string, playable: boolean, officialText: string | null = null): Expectation => () => {
    const loaded = live.phrases.byId(id)
    if (!record || !playable) return loaded === undefined
    return loaded !== undefined && loaded.language === language && loaded.difficulty === difficulty && (loaded.text === catalogText(record.text, language) || loaded.text === officialText)
  }

  /** Whether a local record will be drawn after the write. */
  const willPlay = (current: Snapshot, working: Working, id: string, record: StoredPhrase): boolean => {
    if (!record.enabled) return false
    const official = current.phrases.state.official
    const officialRecord = official.byId.get(id)
    if (officialRecord) return !working.classification.disabledCatalogs.includes(officialRecord.catalog)
    if (official.quarantined.has(id)) return false
    const retired = official.lineage.retired[id]
    if (retired && !Object.hasOwn(working.classification.phrases, id) && retired.fingerprints.includes(contentFingerprint(record))) return false
    return true
  }

  const locate = (current: Snapshot, id: string) => {
    const resolved = current.phrases.state.overlay.byId.get(id)
    if (!resolved) throw new EditorError('NOT_FOUND')
    return resolved
  }

  const requireContentRevision = (current: Snapshot, revision: string): void => {
    if (current.revision !== revision) throw new EditorError('STALE_REVISION')
  }

  const editor = {
    view,
    changes,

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
      if (locationRevision(current, key) !== input.revision) throw new EditorError('STALE_REVISION')
      const working = openWorking(current, ['phrases'])
      const file = phraseFileOf(working, input.language, input.difficulty)
      requireLanguageFit(input.classification, input.language)
      const id = nextPhraseId(input.language, input.difficulty, takenPhraseIds(working, current))
      const hintIds = takenHintIds(working, id, [])
      const hints = draft.value.hints.map((hint) => {
        const hintId = nextNumberedId('h', hintIds)
        hintIds.add(hintId)
        return { id: hintId, text: hint.text, enabled: hint.enabled }
      })
      const record: StoredPhrase = { id, text: draft.value.text, tags: draft.value.tags, hints, enabled: draft.value.enabled, notes: draft.value.notes }
      const warnings = duplicateTextWarnings(current, id, input.language, record.text)
      file.phrases.push(record)
      file.touched = true
      setClassification(working, id, input.classification)
      write(
        working,
        { operation: 'phrase:create', kind: 'phrase', itemId: id, actor, details: { language: input.language, difficulty: input.difficulty, hints: hints.length, enabled: record.enabled, audience: input.classification?.audience ?? 'classic' } },
        expectPhrase(id, record, input.language, input.difficulty, record.enabled),
        current
      )
      return response({ id, warnings })
    },

    updatePhrase(input: PhraseUpdateInput, actor: EditorActor): EditorMutationResponse {
      checkSegments(input.language, input.difficulty)
      const draft = validatePhraseDraft(input.phrase, input.language)
      if (!draft.ok) throw validationError(draft.issues)
      const current = snapshot()
      const resolved = locate(current, input.id)
      const sourceKey = `${resolved.language}/${resolved.difficulty}`
      if (locationRevision(current, sourceKey) !== input.revision) throw new EditorError('STALE_REVISION')
      const targetKey = `${input.language}/${input.difficulty}`
      const moving = targetKey !== sourceKey
      if (moving && locationRevision(current, targetKey) !== input.targetRevision) throw new EditorError('STALE_REVISION')
      const official = resolved.official
      if (official && input.classification !== undefined) throw validationError([{ path: 'classification', message: 'La classificazione dei contenuti ufficiali viene dal catalogo.' }])
      const working = openWorking(current, ['phrases'])
      // A language change of Junior content is refused while it is classified Junior (the stored classification counts too).
      if (!official) requireLanguageFit(input.classification ?? (input.language !== resolved.language ? working.classification.phrases[input.id] : undefined), input.language)
      // A customized official record keeps its catalog audience: a Junior record cannot leave the Junior languages either.
      else if (input.language !== resolved.language) requireLanguageFit({ audience: official.audience, ageBand: null, familyEligible: false }, input.language)
      const location = findPhrase(working, input.id)
      const original = location ? (location.file.phrases[location.index] as StoredPhrase) : resolved.stored
      const originalHintIds = new Set(original.hints.map((hint) => hint.id))
      const unknown = draft.value.hints.findIndex((hint) => hint.id !== null && !originalHintIds.has(hint.id))
      if (unknown >= 0) throw validationError([{ path: `hints[${unknown}].id`, message: 'Suggerimento sconosciuto: ricarica.' }])
      const kept = new Set(draft.value.hints.flatMap((hint) => (hint.id === null ? [] : [hint.id])))
      const removed = [...originalHintIds].filter((hintId) => !kept.has(hintId))
      const hintIds = takenHintIds(working, input.id, official ? [...originalHintIds, ...official.stored.hints.map((hint) => hint.id)] : originalHintIds)
      const hints = draft.value.hints.map((hint) => {
        if (hint.id !== null) return { id: hint.id, text: hint.text, enabled: hint.enabled }
        const hintId = nextNumberedId('h', hintIds)
        hintIds.add(hintId)
        return { id: hintId, text: hint.text, enabled: hint.enabled }
      })
      // Hint ids of an official record belong to the catalog: "restore official" brings them back.
      if (removed.length > 0 && !official) {
        working.meta.retired.hints.push(...removed.map((hintId) => retiredHintKey(input.id, hintId)))
        working.metaTouched = true
      }
      const record: StoredPhrase = { id: input.id, text: draft.value.text, tags: draft.value.tags, hints, enabled: draft.value.enabled, notes: draft.value.notes }
      if (location && !moving) {
        location.file.phrases[location.index] = record
        location.file.touched = true
      } else {
        if (location) {
          location.file.phrases.splice(location.index, 1)
          location.file.touched = true
        }
        const target = phraseFileOf(working, input.language, input.difficulty)
        target.phrases.push(record)
        target.touched = true
      }
      if (official) {
        working.overrides.base[input.id] = official.fingerprint
        working.overridesTouched = true
      } else setClassification(working, input.id, input.classification)
      const warnings = duplicateTextWarnings(current, input.id, input.language, record.text)
      write(
        working,
        { operation: 'phrase:update', kind: 'phrase', itemId: input.id, actor, details: { language: input.language, difficulty: input.difficulty, moved: moving, hints: hints.length, hintsRemoved: removed.length, enabled: record.enabled, official: official !== null } },
        expectPhrase(input.id, record, input.language, input.difficulty, willPlay(current, working, input.id, record), official?.text ?? null),
        current
      )
      return response({ id: input.id, warnings })
    },

    deletePhrase(input: ItemDeleteInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      const resolved = locate(current, input.id)
      if (locationRevision(current, `${resolved.language}/${resolved.difficulty}`) !== input.revision) throw new EditorError('STALE_REVISION')
      const working = openWorking(current, ['phrases'])
      const location = findPhrase(working, input.id)
      let removed: StoredPhrase | undefined
      if (location) {
        ;[removed] = location.file.phrases.splice(location.index, 1)
        location.file.touched = true
      }
      // An official record is hidden (restorable); personal content is retired with its hints, as before.
      working.meta.retired.phrases.push(input.id)
      if (resolved.official) {
        if (Object.hasOwn(working.overrides.base, input.id)) {
          delete working.overrides.base[input.id]
          working.overridesTouched = true
        }
      } else {
        working.meta.retired.hints.push(...(removed?.hints ?? []).map((hint) => retiredHintKey(input.id, hint.id)))
        dropClassification(working, input.id)
      }
      working.metaTouched = true
      write(
        working,
        { operation: 'phrase:delete', kind: 'phrase', itemId: input.id, actor, details: { language: resolved.language, difficulty: resolved.difficulty, official: resolved.official !== null } },
        () => live.phrases.byId(input.id) === undefined,
        current
      )
      return response()
    },

    /** Removes the local customization and the hidden state of an official record. */
    restoreOfficial(input: ContentRevisionInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      requireContentRevision(current, input.revision)
      const official = current.phrases.state.official.byId.get(input.id)
      if (!official) throw new EditorError(current.phrases.state.overlay.byId.has(input.id) ? 'NOT_OFFICIAL' : 'NOT_FOUND')
      const working = openWorking(current, ['phrases'])
      const location = findPhrase(working, input.id)
      const hidden = working.meta.retired.phrases.includes(input.id)
      if (!location && !hidden && !Object.hasOwn(working.overrides.base, input.id)) return response()
      if (location) {
        location.file.phrases.splice(location.index, 1)
        location.file.touched = true
      }
      if (hidden) {
        working.meta.retired.phrases = working.meta.retired.phrases.filter((id) => id !== input.id)
        working.metaTouched = true
      }
      if (Object.hasOwn(working.overrides.base, input.id)) {
        delete working.overrides.base[input.id]
        working.overridesTouched = true
      }
      const playable = official.stored.enabled && !working.classification.disabledCatalogs.includes(official.catalog)
      write(
        working,
        { operation: 'phrase:restore', kind: 'phrase', itemId: input.id, actor, details: { catalog: official.catalog, hadCopy: location !== null, wasHidden: hidden } },
        expectPhrase(input.id, official.stored, official.language, official.difficulty, playable),
        current
      )
      return response({ id: input.id })
    },

    /** Explicit audience of a personal record (never inferred from language or difficulty). */
    classifyPhrase(input: ClassifyInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      requireContentRevision(current, input.revision)
      const resolved = locate(current, input.id)
      if (resolved.official) throw validationError([{ path: 'classification', message: 'La classificazione dei contenuti ufficiali viene dal catalogo.' }])
      if (resolved.state !== 'personal') throw validationError([{ path: 'id', message: 'Classificabile solo un contenuto personale.' }])
      requireLanguageFit(input.classification, resolved.language)
      const working = openWorking(current, ['phrases'])
      setClassification(working, input.id, input.classification)
      write(
        working,
        { operation: 'phrase:classify', kind: 'phrase', itemId: input.id, actor, details: { audience: input.classification.audience, ageBand: input.classification.ageBand ?? 'none', family: input.classification.familyEligible } },
        () => {
          const loaded = live.phrases.byId(input.id)
          return resolved.playable ? loaded?.audience === input.classification.audience && loaded.familyEligible === input.classification.familyEligible : loaded === undefined
        },
        current
      )
      return response({ id: input.id })
    },

    /** A local copy of an id retired by an edition becomes personal (Classic) content. */
    keepAsPersonal(input: ContentRevisionInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      requireContentRevision(current, input.revision)
      const resolved = locate(current, input.id)
      if (resolved.state !== 'retired-official') throw validationError([{ path: 'id', message: 'Solo una copia di un contenuto ufficiale ritirato.' }])
      const working = openWorking(current, ['phrases'])
      setClassification(working, input.id, { audience: 'classic', ageBand: null, familyEligible: false })
      write(
        working,
        { operation: 'phrase:classify', kind: 'phrase', itemId: input.id, actor, details: { keptPersonal: true } },
        expectPhrase(input.id, resolved.stored, resolved.language, resolved.difficulty, resolved.stored.enabled && resolved.problem === null),
        current
      )
      return response({ id: input.id })
    },

    toggleCatalog(input: CatalogToggleInput, actor: EditorActor): EditorMutationResponse {
      const current = snapshot()
      requireContentRevision(current, input.revision)
      const working = openWorking(current, ['phrases'])
      const disabled = new Set(working.classification.disabledCatalogs)
      if (disabled.has(input.catalog) === !input.enabled) return response()
      if (input.enabled) disabled.delete(input.catalog)
      else disabled.add(input.catalog)
      working.classification.disabledCatalogs = [...disabled].sort() as OfficialCatalogId[]
      working.classificationTouched = true
      write(
        working,
        { operation: 'catalog:toggle', kind: 'content', itemId: input.catalog, actor, details: { enabled: input.enabled } },
        () => live.phrases.officialCatalogs?.find((catalog) => catalog.id === input.catalog)?.enabled === input.enabled && (input.enabled || !live.phrases.phrases.some((phrase) => phrase.catalog === input.catalog)),
        current
      )
      return response()
    },

    ...wheelOperations(),
    ...transferOperations(),
    ...importOperations()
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
    return createTransferOperations({ snapshot, commit, write, response, clock, live, log, maxPhrases })
  }

  function importOperations() {
    return createImportOperations({ snapshot, write, clock, live, log, maxPhrases, fileBytes: capacity.fileBytes, hooks: hooks?.imports })
  }

  return editor
}

function messageOf(error: unknown): string {
  return safeErrorMessage(error)
}
