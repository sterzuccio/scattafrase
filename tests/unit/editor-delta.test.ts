import { describe, expect, it } from 'vitest'
import type { EditorContentView, EditorPhrase, EditorPhraseFile } from '../../shared/content/editor'
import { applyEditorDelta, diffEditorViews, indexEditorView } from '../../shared/content/editor-delta'
import { createSeededRandom } from '../../shared/random'
import { acceptsGzip } from '../../server/lib/editor/http'

/** Incremental editor views: the changes rebuild exactly the new view, and only from the version they were computed on. */

function phrase(id: string, overrides: Partial<EditorPhrase> = {}): EditorPhrase {
  return {
    id,
    text: `Testo ${id}`,
    tags: ['prova'],
    hints: [{ id: 'h1', text: 'Aiuto', enabled: true }],
    enabled: true,
    notes: null,
    problems: [],
    origin: 'personal',
    catalog: 'personal',
    audience: 'classic',
    ageBand: null,
    familyEligible: false,
    classification: null,
    catalogEnabled: true,
    playable: true,
    updateAvailable: false,
    retiredOfficial: false,
    hasLocalCopy: false,
    ...overrides
  }
}

function file(key: string, phrases: EditorPhrase[], revision = `r-${key}`): EditorPhraseFile {
  const [language, difficulty] = key.split('/') as [string, string]
  return { key, language, difficulty, revision, phrases }
}

function view(version: string, files: EditorPhraseFile[], extra: Partial<EditorContentView['phrases']> = {}): EditorContentView {
  return {
    version,
    revision: version,
    phrases: {
      origin: 'data',
      managed: false,
      files,
      catalogs: [],
      hidden: [],
      counts: { total: 0, playable: 0, official: 0, modified: 0, personal: 0, classic: 0, junior: 0, family: 0 },
      importLimits: { phrases: 20_000, hints: 200_000, fileBytes: 1, partBytes: 1 },
      ...extra
    },
    wheels: { origin: 'data', managed: true, items: [] },
    issues: []
  }
}

const roundTrip = (before: EditorContentView, after: EditorContentView) => {
  const delta = diffEditorViews(before, after)
  const applied = applyEditorDelta(structuredClone(before), delta)
  expect(applied).not.toBeNull()
  // Same content and same serialization (key order) as a fresh view.
  expect(JSON.stringify(applied)).toBe(JSON.stringify(after))
  return delta
}

describe('editor view changes', () => {
  it('a field change travels as a patch; unchanged records are not sent', () => {
    const before = view('v1', [file('it/facile', [phrase('a'), phrase('b'), phrase('c')])])
    const after = view('v2', [file('it/facile', [phrase('a'), phrase('b', { text: 'Nuovo', hints: [] }), phrase('c')], 'r2')])
    const delta = roundTrip(before, after)
    // Content fields travel together (never the flags that did not change).
    expect(delta.phrases.patches).toHaveLength(1)
    expect(delta.phrases.patches[0]).toMatchObject({ key: 'it/facile', ids: ['b'], set: { text: 'Nuovo', hints: [], tags: ['prova'] } })
    expect(delta.phrases.patches[0]!.set).not.toHaveProperty('playable')
    expect(delta.phrases.inserts).toEqual([])
    expect(delta.phrases.removed).toEqual([])
    expect(delta.phrases.places).toEqual([{ key: 'it/facile', language: 'it', difficulty: 'facile', revision: 'r2' }])
  })

  it('the same change on many records is one patch with their ids (catalog toggle)', () => {
    const records = Array.from({ length: 500 }, (_, i) => phrase(`o${i}`, { origin: 'official', catalog: 'classic-en' }))
    const before = view('v1', [file('en/easy', records)])
    const after = view('v2', [file('en/easy', records.map((record) => ({ ...record, catalogEnabled: false, playable: false })))])
    const delta = roundTrip(before, after)
    expect(delta.phrases.patches).toHaveLength(1)
    expect(delta.phrases.patches[0]!.set).toEqual({ catalogEnabled: false, playable: false })
    expect(delta.phrases.patches[0]!.ids).toHaveLength(500)
  })

  it('creation, deletion, move to another place, new and vanished places', () => {
    const before = view('v1', [file('it/facile', [phrase('a'), phrase('b')]), file('it/old', [phrase('x')])])
    const after = view('v2', [file('it/facile', [phrase('a'), phrase('n')]), file('it/media', [phrase('b')])])
    const delta = roundTrip(before, after)
    expect(delta.phrases.inserts.map((item) => `${item.key}:${item.index}:${item.phrase.id}`).sort()).toEqual(['it/facile:1:n', 'it/media:0:b'])
    expect(delta.phrases.removed).toEqual([{ key: 'it/facile', ids: ['b'] }, { key: 'it/old', ids: ['x'] }])
  })

  it('an id repeated in two places is two records', () => {
    const before = view('v1', [file('it/a', [phrase('d')]), file('it/b', [phrase('d', { problems: ['copia ignorata'] })])])
    const after = view('v2', [file('it/a', [phrase('d', { text: 'Cambiato' })]), file('it/b', [phrase('d', { problems: ['copia ignorata'] })])])
    const delta = roundTrip(before, after)
    expect(delta.phrases.patches).toHaveLength(1)
    expect(delta.phrases.patches[0]).toMatchObject({ key: 'it/a', ids: ['d'], set: { text: 'Cambiato' } })
  })

  it('a reordered place is sent again whole', () => {
    const before = view('v1', [file('it/facile', [phrase('a'), phrase('b'), phrase('c')])])
    const after = view('v2', [file('it/facile', [phrase('c'), phrase('a'), phrase('b')])])
    const delta = roundTrip(before, after)
    expect(delta.phrases.inserts.map((item) => item.phrase.id)).toEqual(['c', 'a', 'b'])
  })

  it('hidden official records are sent only when they change', () => {
    const before = view('v1', [file('it/facile', [phrase('a')])])
    const same = view('v2', [file('it/facile', [phrase('a')])])
    expect(roundTrip(before, same).phrases).not.toHaveProperty('hidden')
    const hidden = view('v3', [file('it/facile', [])], { hidden: [{ id: 'a', catalog: 'classic-it', language: 'it', difficulty: 'facile' }] })
    expect(roundTrip(before, hidden).phrases.hidden).toHaveLength(1)
  })

  it('never applies to another version, nor a delta that does not fit the copy', () => {
    const before = view('v1', [file('it/facile', [phrase('a')])])
    const after = view('v2', [file('it/facile', [phrase('a', { text: 'X' })])])
    const delta = diffEditorViews(before, after)
    expect(applyEditorDelta(view('v0', [file('it/facile', [phrase('a')])]), delta)).toBeNull()
    // Same version label, different copy: a patched record that is not there.
    expect(applyEditorDelta(view('v1', [file('it/facile', [phrase('z')])]), delta)).toBeNull()
    // A vanished place still holding records it should have lost.
    const gone = diffEditorViews(view('v1', []), view('v2', []))
    expect(applyEditorDelta(view('v1', [file('it/old', [phrase('q')])]), gone)).toBeNull()
  })

  it('random edit sequences always rebuild the exact new view', () => {
    const random = createSeededRandom(42)
    const pick = (n: number) => Math.floor(random.next() * n)
    const keys = ['it/facile', 'it/media', 'en/easy', 'de/leicht']
    let current = view('v0', keys.map((key) => file(key, Array.from({ length: 20 }, (_, i) => phrase(`${key}-${i}`)))))
    let counter = 0
    for (let step = 1; step <= 300; step += 1) {
      const next = structuredClone(current)
      next.version = `v${step}`
      next.revision = `v${step}`
      for (let edits = 1 + pick(4); edits > 0; edits -= 1) {
        const files = next.phrases.files
        const target = files[pick(files.length)]
        const action = pick(6)
        if (!target) {
          files.push(file(`zz/n${step}`, [phrase(`new-${counter++}`)]))
          continue
        }
        if (action === 0) target.phrases.splice(pick(target.phrases.length + 1), 0, phrase(`new-${counter++}`))
        else if (action === 1 && target.phrases.length) target.phrases.splice(pick(target.phrases.length), 1)
        else if (action === 2 && target.phrases.length) {
          const index = pick(target.phrases.length)
          target.phrases[index] = { ...target.phrases[index]!, text: `T${step}`, playable: random.next() < 0.5 }
        } else if (action === 3 && target.phrases.length) {
          const [moved] = target.phrases.splice(pick(target.phrases.length), 1)
          const destination = files[pick(files.length)]!
          if (!destination.phrases.some((item) => item.id === moved!.id)) destination.phrases.splice(pick(destination.phrases.length + 1), 0, moved!)
        } else if (action === 4) target.revision = `r${step}`
        else if (action === 5 && files.length > 1 && target.phrases.length === 0) files.splice(files.indexOf(target), 1)
        else target.phrases.reverse()
      }
      roundTrip(current, next)
      current = next
    }
  })
})

describe('what the server keeps', () => {
  it('the index of the last view holds positions and digests, never record text', () => {
    const secret = 'Soluzione riservata'
    const index = indexEditorView(view('v1', [file('it/facile', [phrase('a', { text: secret, hints: [{ id: 'h1', text: 'Indizio riservato', enabled: true }] })])]))
    const kept = JSON.stringify([...index.places].map(([key, entries]) => [key, [...entries]]))
    expect(kept).not.toContain('riservat')
    expect(index.places.get('it/facile')?.get('a')).toMatchObject({ index: 0 })
  })
})

describe('gzip negotiation of large editor answers', () => {
  it('accepts gzip unless refused with q=0', () => {
    expect(acceptsGzip('gzip, deflate, br')).toBe(true)
    expect(acceptsGzip('br;q=1, gzip;q=0.5')).toBe(true)
    expect(acceptsGzip('*')).toBe(true)
    expect(acceptsGzip('gzip;q=0')).toBe(false)
    expect(acceptsGzip('identity')).toBe(false)
    expect(acceptsGzip(undefined)).toBe(false)
  })
})
