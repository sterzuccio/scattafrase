import type { EditorContentView, EditorHiddenOfficial, EditorPhrase, EditorPhraseFile, EditorViewDelta } from './editor.ts'

/**
 * Incremental editor views. The server answers a mutation with the changes
 * from the view it last sent (`diffEditorIndex`); the page applies them to its
 * copy of that same version (`applyEditorDelta`) or, when the versions differ
 * or anything does not fit, asks for the changes or the whole view again.
 * Records are identified by place and id (an id repeated in another file is a
 * separate, ignored copy). Pure functions: no I/O.
 *
 * The server keeps only a compact index of the last view sent (per record:
 * position, a 53-bit digest and the length of its content fields, its flags),
 * never the records themselves.
 */

type Fields = Omit<EditorPhrase, 'id'>
/** Booleans that change for many records at once (catalog toggle): sent one by one. */
const FLAGS = ['enabled', 'familyEligible', 'catalogEnabled', 'playable', 'updateAvailable', 'retiredOfficial', 'hasLocalCopy'] as const satisfies ReadonlyArray<keyof Fields>
/** Everything else: sent together when any of it changes. */
const CONTENT = ['text', 'tags', 'hints', 'notes', 'problems', 'origin', 'catalog', 'audience', 'ageBand', 'classification'] as const satisfies ReadonlyArray<keyof Fields>

type Entry = { index: number; digest: number; length: number; flags: number }
/** What the server keeps of the last view sent. */
export type EditorViewIndex = { version: string; hidden: readonly EditorHiddenOfficial[]; places: Map<string, Map<string, Entry>> }

/** cyrb53: 53-bit string digest (with the length, a change is never mistaken for none in practice). */
function digestOf(value: string): number {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

function entryOf(phrase: EditorPhrase, index: number): Entry {
  const content = JSON.stringify(CONTENT.map((field) => phrase[field]))
  let flags = 0
  FLAGS.forEach((field, bit) => {
    if (phrase[field]) flags |= 1 << bit
  })
  return { index, digest: digestOf(content), length: content.length, flags }
}

/** Compact index of a whole view. */
export function indexEditorView(view: EditorContentView): EditorViewIndex {
  const places = new Map<string, Map<string, Entry>>()
  for (const file of view.phrases.files) places.set(file.key, new Map(file.phrases.map((phrase, index) => [phrase.id, entryOf(phrase, index)])))
  return { version: view.version, hidden: view.phrases.hidden, places }
}

const sameHidden = (a: readonly EditorHiddenOfficial[], b: readonly EditorHiddenOfficial[]): boolean =>
  a.length === b.length && a.every((item, index) => {
    const other = b[index]!
    return item.id === other.id && item.catalog === other.catalog && item.language === other.language && item.difficulty === other.difficulty
  })

const placeOf = (file: EditorPhraseFile) => ({ key: file.key, language: file.language, difficulty: file.difficulty, revision: file.revision })

/** Changes from the indexed view `before` to the whole view `after`, and the index of `after`. */
export function diffEditorIndex(before: EditorViewIndex, after: EditorContentView): { delta: EditorViewDelta; index: EditorViewIndex } {
  const removed: EditorViewDelta['phrases']['removed'] = []
  const patches = new Map<string, { key: string; ids: string[]; set: Partial<Fields> }>()
  const inserts: EditorViewDelta['phrases']['inserts'] = []
  const places = new Map<string, Map<string, Entry>>()

  for (const file of after.phrases.files) {
    const old = before.places.get(file.key)
    const entries = new Map<string, Entry>()
    places.set(file.key, entries)
    const filePatches: Array<{ id: string; set: Partial<Fields> }> = []
    const fileInserts: EditorViewDelta['phrases']['inserts'] = []
    // Records kept in place must keep their relative order; otherwise the whole place is sent again.
    let lastIndex = -1
    let ordered = true
    file.phrases.forEach((phrase, index) => {
      const entry = entryOf(phrase, index)
      entries.set(phrase.id, entry)
      const known = old?.get(phrase.id)
      if (!known) {
        fileInserts.push({ key: file.key, index, phrase })
        return
      }
      if (known.index < lastIndex) ordered = false
      lastIndex = known.index
      const contentChanged = known.digest !== entry.digest || known.length !== entry.length
      if (!contentChanged && known.flags === entry.flags) return
      const set: Partial<Fields> = {}
      const target = set as Record<string, unknown>
      if (contentChanged) for (const field of CONTENT) target[field] = phrase[field]
      FLAGS.forEach((field, bit) => {
        if (((known.flags ^ entry.flags) >> bit) & 1) target[field] = phrase[field]
      })
      filePatches.push({ id: phrase.id, set })
    })
    if (!ordered) {
      file.phrases.forEach((phrase, index) => inserts.push({ key: file.key, index, phrase }))
      continue
    }
    inserts.push(...fileInserts)
    for (const { id, set } of filePatches) {
      const signature = `${file.key}\u0000${JSON.stringify(set)}`
      const group = patches.get(signature)
      if (group) group.ids.push(id)
      else patches.set(signature, { key: file.key, ids: [id], set })
    }
  }
  for (const [key, old] of before.places) {
    const kept = places.get(key)
    // A whole place sent again replaces its records: what it no longer has is removed.
    const gone = [...old.keys()].filter((id) => !kept?.has(id))
    if (gone.length > 0) removed.push({ key, ids: gone })
  }

  const next = after.phrases
  const delta: EditorViewDelta = {
    base: before.version,
    version: after.version,
    revision: after.revision,
    phrases: {
      origin: next.origin,
      managed: next.managed,
      catalogs: next.catalogs,
      counts: next.counts,
      importLimits: next.importLimits,
      places: next.files.map(placeOf),
      removed,
      patches: [...patches.values()],
      inserts
    },
    wheels: after.wheels,
    issues: after.issues
  }
  if (!sameHidden(before.hidden, next.hidden)) delta.phrases.hidden = next.hidden
  return { delta, index: { version: after.version, hidden: next.hidden, places } }
}

/** Changes that turn `before` into `after` (both whole, unfiltered views). */
export function diffEditorViews(before: EditorContentView, after: EditorContentView): EditorViewDelta {
  return diffEditorIndex(indexEditorView(before), after).delta
}

/**
 * The view after `delta`, built from a copy of its base version (unchanged
 * records are shared, never mutated). Null when `view` is another version or
 * the delta does not fit it: the caller then loads the changes or the view again.
 */
export function applyEditorDelta(view: EditorContentView, delta: EditorViewDelta): EditorContentView | null {
  if (view.version !== delta.base) return null
  const removed = new Map(delta.phrases.removed.map((item) => [item.key, new Set(item.ids)]))
  const patched = new Map<string, Map<string, Partial<Fields>>>()
  for (const patch of delta.phrases.patches) {
    const byId = patched.get(patch.key) ?? patched.set(patch.key, new Map()).get(patch.key)!
    for (const id of patch.ids) byId.set(id, patch.set)
  }
  const inserted = new Map<string, EditorViewDelta['phrases']['inserts']>()
  for (const insert of delta.phrases.inserts) (inserted.get(insert.key) ?? inserted.set(insert.key, []).get(insert.key)!).push(insert)

  const old = new Map(view.phrases.files.map((file) => [file.key, file]))
  const places = new Set(delta.phrases.places.map((place) => place.key))
  // A place that disappears must lose every record it had.
  for (const file of view.phrases.files) {
    if (places.has(file.key)) continue
    const gone = removed.get(file.key)
    if (file.phrases.some((phrase) => !gone?.has(phrase.id))) return null
  }

  const files: EditorPhraseFile[] = []
  for (const place of delta.phrases.places) {
    const previous = old.get(place.key)?.phrases ?? []
    const gone = removed.get(place.key)
    const patches = patched.get(place.key)
    const ins = (inserted.get(place.key) ?? []).slice().sort((a, b) => a.index - b.index)
    const again = new Set(ins.map((item) => item.phrase.id))
    const phrases: EditorPhrase[] = []
    let used = 0
    for (const phrase of previous) {
      if (gone?.has(phrase.id)) continue
      // An inserted record replaces the copy of the same place (whole place sent again).
      if (again.has(phrase.id)) continue
      const set = patches?.get(phrase.id)
      if (set) used += 1
      phrases.push(set ? { ...phrase, ...set } : phrase)
    }
    if (patches && used !== patches.size) return null
    for (const item of ins) {
      if (item.index > phrases.length) return null
      phrases.splice(item.index, 0, item.phrase)
    }
    files.push({ ...place, phrases })
  }

  const next = delta.phrases
  // Same key order as the server view (a page copy serializes like a fresh view).
  return {
    version: delta.version,
    revision: delta.revision,
    phrases: { origin: next.origin, managed: next.managed, files, catalogs: next.catalogs, hidden: next.hidden ?? view.phrases.hidden, counts: next.counts, importLimits: next.importLimits },
    wheels: delta.wheels,
    issues: delta.issues
  }
}

/** Size of a value once sent as JSON (UTF-8 bytes). */
export function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}
