import type { Clock } from '../../../shared/clock.ts'
import type { ImportCommitResult, ImportPartInput, ImportPolicy, ImportStartInput, ImportStatusResponse, ImportSessionView } from '../../../shared/content/editor.ts'
import { CONTENT_SEGMENT_PATTERN, EDITOR_LIMITS, type FieldIssue } from '../../../shared/content/editor.ts'
import type { Logger } from '../logger.ts'
import { journalPending } from './atomic.ts'
import { BUNDLE_GROUPS_MAX, parseImportSource } from './bundle.ts'
import type { ChangeRecord, EditorActor, ExtraChanges } from './editor-service.ts'
import { EditorError, isEditorError, safeErrorMessage } from './editor-errors.ts'
import { applyImportPlan, planImport } from './import-engine.ts'
import { PreflightError } from './import-preflight.ts'
import { createImportStore, importStatePath, serializeImportState, viewOf, type ImportStateFile, type ImportStoreHooks } from './import-sessions.ts'
import type { LiveCatalogs } from './live.ts'
import { importExpectation, kindsOf } from './editor-transfer.ts'
import { openWorking, requireWritable, type Snapshot, type Working } from './working.ts'

/**
 * Chunked import: start → parts → finish (global preview) → one
 * confirmed commit, idempotent per import id. The commit takes a backup,
 * applies everything with one atomic journal commit (the committed import
 * state is part of it), reloads, verifies and rolls back on any error.
 */

type ImportDeps = {
  snapshot(): Snapshot
  write(working: Working, change: Omit<ChangeRecord, 'backupId'>, expectation: () => boolean, baseline: Snapshot, extra?: ExtraChanges): string
  clock: Clock
  live: LiveCatalogs
  log: Logger
  maxPhrases: number
  /** Largest file accepted (import capacity of this server). */
  fileBytes?: number
  hooks?: ImportStoreHooks | undefined
}

export function createImportOperations(deps: ImportDeps) {
  const limits = { phrases: deps.maxPhrases, hints: deps.maxPhrases * EDITOR_LIMITS.importHintsPerPhrase }
  const store = createImportStore({ hooks: deps.hooks, limits: { ...limits, wheels: EDITOR_LIMITS.importWheelsMax, groups: BUNDLE_GROUPS_MAX } })

  const dataDirOf = (): string => {
    const dir = deps.snapshot().dataDir
    if (!dir) throw new EditorError('CONTENT_UNAVAILABLE')
    return dir
  }

  const load = (dataDir: string, importId: string): ImportStateFile => {
    const state = store.readState(dataDir, importId)
    if (!state || state.expiresAt <= deps.clock.now()) throw new EditorError('IMPORT_NOT_FOUND')
    return state
  }

  const cleanupQuietly = (dataDir: string, startup: boolean): void => {
    try {
      const removed = store.cleanup(dataDir, deps.clock.now(), startup)
      if (removed > 0) deps.log.info('import staging cleaned', { removed, startup })
    } catch (error) {
      deps.log.warn('import staging not cleaned', { error: safeErrorMessage(error) })
    }
  }

  // Startup: unfinished imports of a previous run are removed (committed ones stay until they expire).
  const initial = deps.live.roots.find((root) => root.origin === 'data')?.dir
  if (initial) cleanupQuietly(initial, true)

  /** JSON of the staged file; the text is a temporary of this call only (released as soon as it is parsed). */
  const parseStaged = (text: string): { json: unknown } | { error: FieldIssue } => {
    try {
      return { json: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) }
    } catch {
      return { error: { path: '', message: 'JSON non valido: il file è danneggiato o non è un export di ScattaFrase.' } }
    }
  }

  /** Reads, parses and plans the staged file against the current content (never writes content). */
  const analyze = (dataDir: string, state: ImportStateFile) => {
    const read = store.readText(dataDir, state)
    if ('error' in read) return { current: deps.snapshot(), parsed: null, working: null, plan: null, errors: [read.error], unsupported: false, unreadable: true }
    const source = parseStaged(read.text)
    // The text is no longer referenced from here on.
    ;(read as { text: string | null }).text = null
    const current = deps.snapshot()
    if ('error' in source) return { current, parsed: null, working: null, plan: null, errors: [source.error], unsupported: false, unreadable: false }
    const parsed = parseImportSource(source.json, { language: state.language ?? undefined, difficulty: state.difficulty ?? undefined }, limits, { consume: true })
    ;(source as { json: unknown }).json = null
    if (parsed.unsupported) return { current, parsed, working: null, plan: null, errors: parsed.errors, unsupported: true, unreadable: false }
    const errors = [...parsed.errors]
    const kinds = kindsOf(parsed)
    if (kinds.length === 0 && errors.length === 0) errors.push({ path: '', message: 'Il file non contiene frasi né ruote.' })
    let working: Working | null = null
    try {
      working = openWorking(current, kinds)
    } catch (error) {
      if (!isEditorError(error)) throw error
      errors.push(...(error.issues ?? [{ path: '', message: error.message }]))
    }
    const plan = working ? planImport(current, working, parsed, { retired: 'skip' }) : null
    if (plan) errors.push(...plan.analysis.errors)
    return { current, parsed, working, plan, errors: errors.slice(0, 200), unsupported: false, unreadable: false }
  }

  /** Refused before any expensive step: the staged file is removed, the refusal stays visible until it expires. */
  const reject = (dataDir: string, state: ImportStateFile, issues: FieldIssue[]): ImportSessionView => {
    const next: ImportStateFile = { ...state, state: 'invalid', analysis: emptyAnalysis(deps.snapshot().revision, issues) }
    store.writeState(dataDir, next)
    try {
      store.dropPayload(dataDir, state.importId)
    } catch (error) {
      deps.log.warn('refused import staging not reduced', { error: safeErrorMessage(error) })
    }
    deps.log.info('import refused by the preflight', { importId: state.importId })
    return viewOf(next)
  }

  return {
    importStatus(): ImportStatusResponse {
      const dataDir = dataDirOf()
      cleanupQuietly(dataDir, false)
      const active = store.active(dataDir, deps.clock.now())
      return { import: active ? viewOf(active) : null }
    },

    importStart(input: ImportStartInput): ImportSessionView {
      const current = deps.snapshot()
      const { dataDir } = requireWritable(current)
      cleanupQuietly(dataDir, false)
      const now = deps.clock.now()
      const active = store.active(dataDir, now)
      if (active && (active.state === 'receiving' || active.state === 'ready')) {
        if (!input.supersede) throw new EditorError('IMPORT_BUSY')
        store.remove(dataDir, active.importId)
      }
      // Size check before anything is staged: the declared size, against the capacity of this server.
      const fileBytes = deps.fileBytes ?? EDITOR_LIMITS.importFileBytesMax
      if (input.bytes > fileBytes) throw new EditorError('IMPORT_TOO_LARGE', { message: `File troppo grande: il limite per un import su questo server è ${Math.floor(fileBytes / (1024 * 1024))} MB.` })
      const issues = []
      if (input.language !== undefined && !CONTENT_SEGMENT_PATTERN.test(input.language)) issues.push({ path: 'language', message: 'Lingua non valida.' })
      if (input.difficulty !== undefined && !CONTENT_SEGMENT_PATTERN.test(input.difficulty)) issues.push({ path: 'difficulty', message: 'Difficoltà non valida.' })
      if (issues.length > 0) throw new EditorError('VALIDATION_FAILED', { issues })
      try {
        return viewOf(store.start(dataDir, { bytes: input.bytes, sha256: input.sha256, parts: input.parts, language: input.language ?? null, difficulty: input.difficulty ?? null }, now))
      } catch (error) {
        if (isEditorError(error)) throw error
        deps.log.error('import staging not writable', { error: safeErrorMessage(error) })
        throw new EditorError('WRITE_FAILED', { cause: error })
      }
    },

    importPart(input: ImportPartInput): ImportSessionView {
      const dataDir = dataDirOf()
      try {
        return viewOf(store.part(dataDir, input, deps.clock.now()))
      } catch (error) {
        if (error instanceof PreflightError) {
          // Limits, repeated ids or a damaged JSON: refused at this part, the rest of the file is never sent.
          const state = store.readState(dataDir, input.importId)
          if (state) return reject(dataDir, state, [error.issue])
          throw new EditorError('IMPORT_NOT_FOUND')
        }
        if (isEditorError(error)) throw error
        deps.log.error('import part not stored', { error: safeErrorMessage(error) })
        throw new EditorError('WRITE_FAILED', { message: 'Parte non salvata (spazio su disco o permessi): nessuna modifica ai contenuti. Riprova la stessa parte.', cause: error })
      }
    },

    /** Preflight (bounded memory), then the file is read, checked and parsed for the global preview. Never writes content. */
    importFinish(input: { importId: string }): ImportSessionView {
      const dataDir = dataDirOf()
      const state = load(dataDir, input.importId)
      if (state.state === 'committed' || (state.state === 'invalid' && state.analysis)) return viewOf(state)
      try {
        store.preflight(dataDir, state)
      } catch (error) {
        if (error instanceof PreflightError) return reject(dataDir, state, [error.issue])
        if (isEditorError(error)) throw error
        deps.log.error('import file not readable', { error: safeErrorMessage(error) })
        throw new EditorError('WRITE_FAILED', { message: 'File non ricostruito (spazio su disco o permessi): nessuna modifica ai contenuti.', cause: error })
      }
      let result: ReturnType<typeof analyze>
      try {
        result = analyze(dataDir, state)
      } catch (error) {
        if (isEditorError(error)) throw error
        deps.log.error('import file not assembled', { error: safeErrorMessage(error) })
        throw new EditorError('WRITE_FAILED', { message: 'File non ricostruito (spazio su disco o permessi): nessuna modifica ai contenuti.', cause: error })
      }
      if (result.unreadable) return reject(dataDir, state, result.errors)
      const analysis = result.plan
        ? { ...result.plan.analysis, kind: result.parsed?.kind ?? null, bundleVersion: result.parsed?.bundleVersion ?? null, errors: result.errors, revision: result.current.revision }
        : { ...emptyAnalysis(result.current.revision, result.errors), kind: result.parsed?.kind ?? null, bundleVersion: result.parsed?.bundleVersion ?? null }
      analysis.valid = analysis.errors.length === 0 && result.plan !== null
      const next: ImportStateFile = { ...state, state: analysis.valid ? 'ready' : 'invalid', analysis }
      store.writeState(dataDir, next)
      deps.log.info('import analysed', { importId: state.importId, valid: analysis.valid, phrases: analysis.totals.phrases, new: analysis.phrases.new, changed: analysis.phrases.changed })
      return viewOf(next)
    },

    /** Single confirmed commit: backup, atomic apply, reload, verify, rollback on error. Idempotent per import id. */
    importCommit(input: { importId: string; policy: ImportPolicy }, actor: EditorActor): ImportCommitResult {
      const dataDir = dataDirOf()
      const state = load(dataDir, input.importId)
      if (state.state === 'committed') return { import: viewOf(state), revision: deps.snapshot().revision }
      if (state.state !== 'ready' || !state.analysis) throw new EditorError('IMPORT_NOT_READY')
      const result = analyze(dataDir, state)
      if (result.unreadable) throw new EditorError('IMPORT_NOT_READY')
      if (result.current.revision !== state.analysis.revision) throw new EditorError('STALE_REVISION')
      if (!result.plan || !result.working || result.errors.length > 0) throw new EditorError('IMPORT_INVALID', { issues: result.errors })
      const { working, plan, current } = result
      const applied = applyImportPlan(working, plan, input.policy)
      const committed = (backupId: string): ImportStateFile => ({ ...state, state: 'committed', result: { policy: input.policy, applied, backupId } })
      let backupId: string
      try {
        backupId = deps.write(
          working,
          { operation: 'content:import', kind: 'content', itemId: state.importId.slice(0, 12), actor, details: { strategy: input.policy, source: result.parsed?.kind ?? 'unknown', chunked: true, ...applied } },
          importExpectation(deps.live, plan, input.policy, current, working),
          current,
          (id) => [{ path: importStatePath(state.importId), content: serializeImportState(committed(id)) }]
        )
      } catch (error) {
        // A rolled-back commit leaves the import ready for a retry; an interrupted one completes (with its state) at the next start.
        const after = store.readState(dataDir, state.importId)
        if (after?.state === 'committed' && !journalPending(dataDir)) {
          try {
            store.writeState(dataDir, state)
          } catch (stateError) {
            deps.log.error('import state not reset after a failed commit', { error: safeErrorMessage(stateError) })
          }
        }
        throw error
      }
      try {
        store.dropPayload(dataDir, state.importId)
      } catch (error) {
        deps.log.warn('import staging not reduced after the commit', { error: safeErrorMessage(error) })
      }
      const done = store.readState(dataDir, state.importId) ?? committed(backupId)
      deps.log.info('import committed', { importId: state.importId, policy: input.policy, backup: backupId })
      return { import: viewOf(done), revision: deps.snapshot().revision }
    },

    importCancel(input: { importId: string }): ImportStatusResponse {
      const dataDir = dataDirOf()
      const state = store.readState(dataDir, input.importId)
      if (!state) throw new EditorError('IMPORT_NOT_FOUND')
      store.remove(dataDir, input.importId)
      return { import: null }
    },

    /** Test and benchmark helper: bytes used by an import staging area. */
    importStagingBytes(importId: string): number {
      return store.size(dataDirOf(), importId)
    }
  }
}

function emptyAnalysis(revision: string, errors: Array<{ path: string; message: string }>) {
  return {
    valid: false,
    kind: null,
    bundleVersion: null,
    errors,
    warnings: [],
    totals: { phrases: 0, hints: 0, wheels: 0 },
    phrases: { new: 0, changed: 0, unchanged: 0, duplicates: 0, conflicts: 0, retired: 0, retiredOfficial: 0 },
    wheels: { new: 0, changed: 0, unchanged: 0 },
    byCatalog: [],
    reclassified: { total: 0, byAudience: [] },
    unknownCategories: [],
    revision
  }
}
