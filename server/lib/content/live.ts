import type { ContentIssue } from '../data/content-validation.ts'
import { readEditorMeta, EDITOR_META_FILE } from './meta.ts'
import { catalogFromState, loadPhraseState, type ContentOrigin, type PhraseCatalog } from './phrases.ts'
import { loadWheelCatalog, type WheelCatalog } from './wheels.ts'

/**
 * Reloadable runtime catalogs.
 *
 * `phrases` and `wheels` are stable objects whose getters read the current
 * catalog: the services that received them at startup (Host control plane,
 * phrase draw, Timed engine, catalog view) see an editor change on their next
 * read without being rebuilt. A round already started keeps its own copy of
 * phrase, hints and wheel (`rounds.phrase_text`, `hints_json`, `wheel_json`),
 * so a reload never changes it.
 *
 * Phrases: official catalogs + local overlay (`phrases.ts`), never pinned to
 * one root. Wheels: unchanged (data directory once managed, else examples).
 */

export type ContentRoot = { origin: ContentOrigin; dir: string }

export type LiveCatalogs = {
  phrases: PhraseCatalog
  wheels: WheelCatalog
  roots: readonly ContentRoot[]
  /** Re-reads every root (and the editor metadata) and swaps the catalogs. */
  reload(): void
}

export function createLiveCatalogs(roots: readonly ContentRoot[]): LiveCatalogs {
  let phrases: PhraseCatalog
  let wheels: WheelCatalog

  const load = (): void => {
    const data = roots.find((root) => root.origin === 'data')
    const metaIssues: ContentIssue[] = []
    let pinWheels = false
    if (data) {
      const meta = readEditorMeta(data.dir)
      if (meta.ok) pinWheels = meta.meta.managed.wheels
      else metaIssues.push({ file: `data/${EDITOR_META_FILE}`, path: '', message: meta.reason })
    }
    const nextPhrases = catalogFromState(loadPhraseState(roots))
    const nextWheels = loadWheelCatalog(roots, pinWheels ? { pinned: 'data' } : {})
    phrases = nextPhrases
    wheels = { ...nextWheels, issues: [...metaIssues, ...nextWheels.issues] }
  }
  load()

  const livePhrases: PhraseCatalog = {
    get origin() {
      return phrases.origin
    },
    get phrases() {
      return phrases.phrases
    },
    get issues() {
      return phrases.issues
    },
    get officialCatalogs() {
      return phrases.officialCatalogs
    },
    byId: (id) => phrases.byId(id)
  }
  const liveWheels: WheelCatalog = {
    get origin() {
      return wheels.origin
    },
    get wheels() {
      return wheels.wheels
    },
    get issues() {
      return wheels.issues
    },
    byId: (id) => wheels.byId(id)
  }

  return { phrases: livePhrases, wheels: liveWheels, roots, reload: load }
}
