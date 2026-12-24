import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ClassificationFile } from '../../../shared/content/catalog.ts'
import { EMPTY_LOCATION_REVISION, phraseFileKey, type ContentOriginView, type StoredPhrase, type StoredWheel } from '../../../shared/content/editor.ts'
import { EditorError } from './editor-errors.ts'
import type { ContentRoot } from './live.ts'
import { readEditorMeta, serializeEditorMeta, EDITOR_META_FILE, type EditorMeta } from './meta.ts'
import { CLASSIFICATION_FILE, OVERRIDES_FILE, isEmptyClassification, isEmptyOverrides, serializeClassification, serializeOverrides, type OverridesFile } from './classification.ts'
import { catalogFromState, loadPhraseState, type PhraseState } from './phrases.ts'
import { phraseFilePath, readRootContent, serializePhraseFile, serializeWheelFile, wheelFilePath, type PhraseFile, type RootContent, type WheelFile } from './store.ts'
import { loadWheelCatalog } from './wheels.ts'
import { journalPending, type FileChange } from './atomic.ts'

/**
 * Snapshot of the editable content and the working copy of one editor
 * operation.
 *
 * Phrases: the official catalogs are never copied into the data
 * directory any more. The working copy holds only the local layer: data
 * phrase files (customizations of official ids and personal content) and the
 * `.editor/` sidecars (metadata, classification, override bases). Wheels keep
 * the earlier behaviour: when the data directory is not yet their source, the
 * bundled wheels are copied first (same bytes and ids, never over a file
 * already present).
 */

export type Kind = 'phrases' | 'wheels'

export type KindSnapshot<F> = {
  /** Where the game reads this kind today. */
  origin: ContentOriginView
  /** The data directory is (or is about to be treated as) the editable source. */
  managed: boolean
  /** Files shown by the editor (examples while not yet copied). */
  files: F[]
}

export type PhraseSnapshot = {
  origin: ContentOriginView
  /** Legacy flag of the metadata (no effect on phrases since the 2.1 line). */
  managed: boolean
  /** Data phrase files (valid or not). */
  files: PhraseFile[]
  /** Official layer + local overlay. */
  state: PhraseState
}

export type Snapshot = {
  dataDir: string | null
  meta: EditorMeta | null
  metaError: string | null
  /** Sidecar errors: writes are refused until they are fixed (never overwritten blindly). */
  sidecarErrors: string[]
  pending: boolean
  phrases: PhraseSnapshot
  wheels: KindSnapshot<WheelFile>
  data: RootContent
  examples: RootContent
  /** Revision of the whole editable state (imports, restores, classification, toggles). */
  revision: string
}

const EMPTY: RootContent = { phraseFiles: [], wheelFiles: [] }

export function takeSnapshot(roots: readonly ContentRoot[]): Snapshot {
  const dataRoot = roots.find((root) => root.origin === 'data') ?? null
  const examplesRoot = roots.find((root) => root.origin === 'examples') ?? null
  const metaRead = dataRoot ? readEditorMeta(dataRoot.dir) : null
  const meta = metaRead?.ok ? metaRead.meta : null
  const metaError = metaRead && !metaRead.ok ? metaRead.reason : null
  const data = dataRoot ? readRootContent(dataRoot.dir) : EMPTY
  const examples = examplesRoot ? readRootContent(examplesRoot.dir, { phrases: false }) : EMPTY
  const state = loadPhraseState(roots, { phraseFiles: data.phraseFiles })
  const phraseOrigin = catalogFromState(state).origin
  const wheelOrigin = loadWheelCatalog(roots, meta?.managed.wheels ? { pinned: 'data' } : {}).origin
  const phrases: PhraseSnapshot = { origin: phraseOrigin, managed: Boolean(meta?.managed.phrases), files: data.phraseFiles, state }
  const wheels: KindSnapshot<WheelFile> = {
    origin: wheelOrigin,
    managed: Boolean(meta?.managed.wheels) || wheelOrigin === 'data',
    files: wheelOrigin === 'examples' ? examples.wheelFiles : data.wheelFiles
  }
  const sidecarErrors = [state.classification.reason, state.overrides.reason].filter((reason): reason is string => reason !== null)
  const hash = createHash('sha256')
  hash.update(`phrases:${phrases.origin}\n`)
  for (const file of data.phraseFiles) hash.update(`${file.path}:${file.revision}\n`)
  hash.update(`classification:${serializeClassification(state.classification.value)}\n`)
  hash.update(`overrides:${serializeOverrides(state.overrides.value)}\n`)
  for (const catalog of state.official.catalogs) hash.update(`official:${catalog.id}:${catalog.status}:${catalog.phrases}\n`)
  hash.update(`wheels:${wheels.origin}\n`)
  for (const file of wheels.files) hash.update(`${file.path}:${file.revision}\n`)
  hash.update(meta ? serializeEditorMeta(meta) : `meta-error:${metaError ?? 'none'}`)
  for (const error of sidecarErrors) hash.update(`sidecar-error:${error}\n`)
  return {
    dataDir: dataRoot?.dir ?? null,
    meta,
    metaError,
    sidecarErrors,
    pending: dataRoot ? journalPending(dataRoot.dir) : false,
    phrases,
    wheels,
    data,
    examples,
    revision: hash.digest('hex').slice(0, 32)
  }
}

/** Revision of a place `language/difficulty`: the data file, or the official marker, or null (nothing there). */
export function locationRevision(snapshot: Snapshot, key: string): string | null {
  // Same rule as the view: only a readable data file has a revision (an unreadable one is never written).
  const file = snapshot.phrases.files.find((item) => item.key === key && item.phrases)
  if (file) return file.revision
  return snapshot.phrases.state.overlay.phrases.some((phrase) => phraseFileKey(phrase.language, phrase.difficulty) === key) ? EMPTY_LOCATION_REVISION : null
}

export type WorkingPhraseFile = {
  key: string
  language: string
  difficulty: string
  path: string
  phrases: StoredPhrase[]
  /** Bytes to copy unchanged (never used for phrases since the 2.1 line), null otherwise. */
  copyBytes: string | null
  /** Revision shown to the editor (null for a file that does not exist yet). */
  revision: string | null
  existsInData: boolean
  touched: boolean
}

export type WorkingWheel = {
  id: string
  path: string
  wheel: StoredWheel
  copyBytes: string | null
  revision: string | null
  existsInData: boolean
  touched: boolean
}

export type Working = {
  dataDir: string
  meta: EditorMeta
  metaTouched: boolean
  classification: ClassificationFile
  classificationTouched: boolean
  /** The classification file exists in the data directory (removed when it becomes empty). */
  classificationExists: boolean
  overrides: OverridesFile
  overridesTouched: boolean
  overridesExists: boolean
  phrases: Map<string, WorkingPhraseFile>
  wheels: Map<string, WorkingWheel>
  /** Every phrase/wheel file path present in the data directory (valid or not): never overwritten by a copy. */
  dataPaths: Set<string>
  /** Data files the editor cannot read: never written by an edit. */
  invalidPaths: Set<string>
  deletedPaths: Set<string>
  /** Kinds whose examples are copied by this operation (wheels only). */
  bootstrapped: Kind[]
  /** Extra files written by the same atomic commit (e.g. the state of a chunked import). */
  extraChanges: FileChange[]
}

/** A write interrupted after its journal: completed forward at the next start of the server. */
export const INTERRUPTED_WRITE_MESSAGE = 'Un salvataggio interrotto verrà completato al prossimo avvio del server: riavvia il server prima di altre modifiche.'

/** Preconditions shared by every write: data directory, readable metadata and sidecars, no pending journal. */
export function requireWritable(snapshot: Snapshot): { dataDir: string; meta: EditorMeta } {
  if (snapshot.pending) throw new EditorError('CONTENT_UNAVAILABLE', { message: INTERRUPTED_WRITE_MESSAGE })
  if (!snapshot.dataDir || !snapshot.meta) throw new EditorError('CONTENT_UNAVAILABLE')
  if (snapshot.sidecarErrors.length > 0) throw new EditorError('CONTENT_UNAVAILABLE', { issues: snapshot.sidecarErrors.map((message) => ({ path: 'data/.editor', message })) })
  return { dataDir: snapshot.dataDir, meta: snapshot.meta }
}

export function openWorking(snapshot: Snapshot, kinds: readonly Kind[]): Working {
  const { dataDir, meta } = requireWritable(snapshot)
  const state = snapshot.phrases.state
  const working: Working = {
    dataDir,
    meta: structuredClone(meta),
    metaTouched: false,
    classification: structuredClone(state.classification.value),
    classificationTouched: false,
    classificationExists: existsSync(join(dataDir, CLASSIFICATION_FILE)),
    overrides: structuredClone(state.overrides.value),
    overridesTouched: false,
    overridesExists: existsSync(join(dataDir, OVERRIDES_FILE)),
    phrases: new Map(),
    wheels: new Map(),
    dataPaths: new Set([...snapshot.data.phraseFiles, ...snapshot.data.wheelFiles].map((file) => file.path)),
    invalidPaths: new Set([...snapshot.data.phraseFiles, ...snapshot.data.wheelFiles].filter((file) => file.error !== null).map((file) => file.path)),
    deletedPaths: new Set(),
    bootstrapped: [],
    extraChanges: []
  }

  for (const file of snapshot.data.phraseFiles) {
    if (file.phrases) working.phrases.set(file.key, { key: file.key, language: file.language, difficulty: file.difficulty, path: file.path, phrases: structuredClone(file.phrases), copyBytes: null, revision: file.revision, existsInData: true, touched: false })
  }
  for (const file of snapshot.data.wheelFiles) {
    if (file.wheel && !working.wheels.has(file.id)) working.wheels.set(file.id, { id: file.id, path: file.path, wheel: structuredClone(file.wheel), copyBytes: null, revision: file.revision, existsInData: true, touched: false })
  }

  if (kinds.includes('wheels') && !working.meta.managed.wheels) {
    if (snapshot.wheels.origin === 'examples') {
      const conflicts: string[] = []
      for (const file of snapshot.examples.wheelFiles) {
        if (!file.wheel) continue
        if (working.dataPaths.has(file.path) || working.wheels.has(file.id)) conflicts.push(file.path)
        working.wheels.set(file.id, { id: file.id, path: file.path, wheel: structuredClone(file.wheel), copyBytes: file.bytes, revision: file.revision, existsInData: false, touched: false })
      }
      if (conflicts.length > 0) {
        throw new EditorError('BOOTSTRAP_CONFLICT', { issues: conflicts.map((path) => ({ path: `data/${path}`, message: 'già presente nella directory dati' })) })
      }
      working.bootstrapped.push('wheels')
    }
    working.meta.managed.wheels = true
    working.metaTouched = true
  }
  return working
}

/** Phrase file of the working copy for `language/difficulty`, created empty when missing. */
export function phraseFileOf(working: Working, language: string, difficulty: string): WorkingPhraseFile {
  const key = phraseFileKey(language, difficulty)
  const existing = working.phrases.get(key)
  if (existing) return existing
  const path = phraseFilePath(language, difficulty)
  if (working.invalidPaths.has(path) || working.dataPaths.has(path)) throw new EditorError('FILE_INVALID', { issues: [{ path: `data/${path}`, message: 'file presente ma non leggibile' }] })
  const file: WorkingPhraseFile = { key, language, difficulty, path, phrases: [], copyBytes: null, revision: null, existsInData: false, touched: true }
  working.phrases.set(key, file)
  return file
}

/** Local record of an id in the working copy (data files only). */
export function findPhrase(working: Working, id: string): { file: WorkingPhraseFile; index: number } | null {
  for (const file of working.phrases.values()) {
    const index = file.phrases.findIndex((phrase) => phrase.id === id)
    if (index >= 0) return { file, index }
  }
  return null
}

/** Files to write: edited files, wheel copies, deletions, metadata and sidecars. */
export function collectChanges(working: Working): FileChange[] {
  const changes: FileChange[] = []
  for (const file of working.phrases.values()) {
    if (file.touched) {
      if (file.phrases.length > 0) changes.push({ path: file.path, content: serializePhraseFile(file.phrases) })
      else if (file.existsInData) changes.push({ path: file.path, content: null })
    } else if (file.copyBytes !== null) {
      changes.push({ path: file.path, content: file.copyBytes })
    }
  }
  for (const wheel of working.wheels.values()) {
    if (wheel.touched) changes.push({ path: wheel.path, content: serializeWheelFile(wheel.wheel) })
    else if (wheel.copyBytes !== null) changes.push({ path: wheel.path, content: wheel.copyBytes })
  }
  for (const path of working.deletedPaths) if (working.dataPaths.has(path)) changes.push({ path, content: null })
  if (working.metaTouched) changes.push({ path: EDITOR_META_FILE, content: serializeEditorMeta(working.meta) })
  if (working.classificationTouched) {
    if (!isEmptyClassification(working.classification)) changes.push({ path: CLASSIFICATION_FILE, content: serializeClassification(working.classification) })
    else if (working.classificationExists) changes.push({ path: CLASSIFICATION_FILE, content: null })
  }
  if (working.overridesTouched) {
    if (!isEmptyOverrides(working.overrides)) changes.push({ path: OVERRIDES_FILE, content: serializeOverrides(working.overrides) })
    else if (working.overridesExists) changes.push({ path: OVERRIDES_FILE, content: null })
  }
  changes.push(...working.extraChanges)
  for (const change of changes) {
    if (change.content !== null && working.invalidPaths.has(change.path)) throw new EditorError('FILE_INVALID', { issues: [{ path: `data/${change.path}`, message: 'file presente ma non leggibile' }] })
  }
  return changes
}

/** Ids repeated across phrase files of the working copy. */
export function duplicatePhraseIds(phrases: Iterable<{ phrases: readonly StoredPhrase[] | null }>): Set<string> {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const file of phrases) {
    for (const phrase of file.phrases ?? []) {
      if (seen.has(phrase.id)) repeated.add(phrase.id)
      seen.add(phrase.id)
    }
  }
  return repeated
}

/** Largest decimal suffix after `prefix` among `taken` (no digit cap: an imported huge number still counts). */
function largestSuffix(prefix: string, taken: ReadonlySet<string>): bigint {
  let max = 0n
  for (const id of taken) {
    if (!id.startsWith(prefix)) continue
    const number = id.slice(prefix.length)
    if (/^\d+$/.test(number)) {
      const value = BigInt(number)
      if (value > max) max = value
    }
  }
  return max
}

/** First free id `<prefix><n>` from the largest suffix + 1, never one in `taken`. */
function nextFree(prefix: string, taken: ReadonlySet<string>, pad: number): string {
  let next = largestSuffix(prefix, taken) + 1n
  let candidate = `${prefix}${next.toString().padStart(pad, '0')}`
  while (taken.has(candidate)) {
    next += 1n
    candidate = `${prefix}${next.toString().padStart(pad, '0')}`
  }
  return candidate
}

/** Next free phrase id `<language>-<difficulty>-<NNNNNN>`: never an id already used, retired or in the game history. */
export function nextPhraseId(language: string, difficulty: string, taken: ReadonlySet<string>): string {
  return nextFree(`${`${language}-${difficulty}`.slice(0, 90)}-`, taken, 6)
}

/** Next free `h<N>` / `s<N>` id. */
export function nextNumberedId(prefix: 'h' | 's', taken: ReadonlySet<string>): string {
  return nextFree(prefix, taken, 0)
}

export function wheelPathFor(working: Working, id: string): string {
  const path = wheelFilePath(id)
  if (working.dataPaths.has(path) && !working.wheels.has(id)) throw new EditorError('FILE_INVALID', { issues: [{ path: `data/${path}`, message: 'file presente ma non leggibile' }] })
  return path
}

export function dataFileExists(dataDir: string, path: string): boolean {
  return existsSync(join(dataDir, path))
}
