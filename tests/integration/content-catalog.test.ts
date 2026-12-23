import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createLiveCatalogs } from '../../server/lib/content/live'
import { EDITOR_META_FILE, emptyEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()

function writeJson(root: string, relative: string, value: unknown): void {
  const path = join(root, relative)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

const phrase = (id: string, text: string) => ({ id, text, tags: ['t'], hints: [], enabled: true, notes: null })
const wheelFile = (id: string) => ({ id, name: id, segments: [{ id: 's1', type: 'money', value: 100 }] })

function roots() {
  const data = temp.create()
  const examples = temp.create()
  writeJson(examples, 'phrases/it/facile.json', [phrase('ex-1', 'ESEMPIO UNO'), phrase('ex-2', 'ESEMPIO DUE')])
  writeJson(examples, 'wheels/standard.json', wheelFile('standard'))
  return { data, examples, list: [{ origin: 'data' as const, dir: data }, { origin: 'examples' as const, dir: examples }] }
}

describe('reloadable catalogs', () => {
  it('falls back to the examples while the data directory has no content', () => {
    const { list } = roots()
    const live = createLiveCatalogs(list)
    expect(live.phrases.origin).toBe('examples')
    expect(live.phrases.phrases.map((item) => item.id)).toEqual(['ex-1', 'ex-2'])
    expect(live.wheels.origin).toBe('examples')
  })

  it('reloads in place: the same objects show the new content (official layer + local layer)', () => {
    const { data, list } = roots()
    const live = createLiveCatalogs(list)
    const phrases = live.phrases
    writeJson(data, 'phrases/en/hard.json', [phrase('d-1', 'DATA PHRASE')])
    expect(phrases.origin).toBe('examples')
    live.reload()
    expect(phrases.origin).toBe('data')
    // the official records stay; local records are added on top.
    expect(phrases.phrases.map((item) => item.id)).toEqual(['ex-1', 'ex-2', 'd-1'])
    expect(phrases.byId('d-1')).toMatchObject({ language: 'en', origin: 'personal', catalog: 'personal', audience: 'classic' })
    expect(phrases.byId('ex-1')).toMatchObject({ origin: 'official', catalog: 'classic-it' })
  })

  it('a legacy "managed" flag no longer hides the official phrases; only retired ids do', () => {
    const { data, list } = roots()
    writeJson(data, EDITOR_META_FILE, JSON.parse(serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: true, wheels: false }, retired: { phrases: ['ex-2'], hints: [], wheels: [] } })))
    const live = createLiveCatalogs(list)
    expect(live.phrases.origin).toBe('examples')
    expect(live.phrases.phrases.map((item) => item.id)).toEqual(['ex-1'])
    // Wheels are not managed yet: still the examples.
    expect(live.wheels.origin).toBe('examples')
  })

  it('reports unreadable editor metadata and keeps the previous root rule', () => {
    const { data, list } = roots()
    mkdirSync(join(data, '.editor'), { recursive: true })
    writeFileSync(join(data, EDITOR_META_FILE), '{ not json')
    const live = createLiveCatalogs(list)
    expect(live.phrases.origin).toBe('examples')
    expect(live.phrases.issues.map((issue) => issue.file)).toContain(`data/${EDITOR_META_FILE}`)
    expect(live.wheels.issues.map((issue) => issue.file)).toContain(`data/${EDITOR_META_FILE}`)
  })
})
