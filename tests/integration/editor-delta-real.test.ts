import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorChangesResponse, EditorContentView, EditorMutationResponse } from '../../shared/content/editor'
import { applyEditorDelta, jsonBytes } from '../../shared/content/editor-delta'
import { handleEditorRequest, type EditorRequest } from '../../server/lib/editor/http'
import { REAL_EXAMPLES_DIR } from '../support/content-import'
import { useTempDirs } from '../support/temp-dir'
import { http, startLobbyTestServer, type LobbyTestServer } from '../support/lobby-server'
import { draftOf, fileRevision, findPhrase, getContent, phraseDraft, post } from '../support/editor'

/**
 * Editor answers with the real official catalogs (7,300 records): a point
 * change answers with a few KiB whatever the catalog size, the page copy
 * rebuilt from the changes equals a fresh view (checked by `post`), and a page
 * catches up with `content/changes` instead of reloading everything.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const KIB = 1024

function personalFile(dataDir: string, count: number): void {
  const phrases = Array.from({ length: count }, (_, i) => ({ id: `p-${i}`, text: `Città numero ${i} perché sì`, tags: ['prova'], hints: [{ id: 'h1', text: `Aiuto ${i}`, enabled: true }], enabled: true, notes: null }))
  mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dataDir, 'phrases', 'it', 'personali.json'), JSON.stringify(phrases))
}

async function start(personal = 0): Promise<LobbyTestServer> {
  const dataDir = temp.create()
  if (personal > 0) personalFile(dataDir, personal)
  const server = await startLobbyTestServer({ dataDir, contentRoots: [{ origin: 'data', dir: dataDir }, { origin: 'examples', dir: REAL_EXAMPLES_DIR }] })
  servers.push(server)
  return server
}

/** Bytes of the answers of a fixed sequence of point changes. */
async function pointChanges(server: LobbyTestServer): Promise<Record<string, number>> {
  const sizes: Record<string, number> = {}
  let view = await getContent(server)
  const created = await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: fileRevision(view, 'it/facile'), phrase: phraseDraft() })
  expect(created.status).toBe(200)
  sizes.create = jsonBytes(created.body)
  const id = created.body.id!
  let entry = findPhrase(created.body.content, id)!
  const updated = await post(server, 'phrases/update', { id, revision: entry.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: { ...draftOf(entry.phrase), text: 'Il gatto frettoloso' } })
  sizes.update = jsonBytes(updated.body)
  const classified = await post(server, 'phrases/classify', { id, revision: updated.body.content.revision, classification: { audience: 'junior', ageBand: '9-11', familyEligible: true } })
  sizes.classify = jsonBytes(classified.body)
  entry = findPhrase(classified.body.content, id)!
  const deleted = await post(server, 'phrases/delete', { id, revision: entry.revision, confirm: true })
  sizes.delete = jsonBytes(deleted.body)
  view = deleted.body.content
  const official = view.phrases.files.find((file) => file.key === 'it/facile')!.phrases.find((phrase) => phrase.origin === 'official')!
  const customized = await post(server, 'phrases/update', { id: official.id, revision: fileRevision(view, 'it/facile'), language: 'it', difficulty: 'facile', targetRevision: null, phrase: { ...draftOf(official), notes: 'nota' } })
  expect(findPhrase(customized.body.content, official.id)?.phrase.origin).toBe('modified')
  sizes.customize = jsonBytes(customized.body)
  const restored = await post(server, 'phrases/restore-official', { id: official.id, revision: customized.body.content.revision, confirm: true })
  sizes.restore = jsonBytes(restored.body)
  const hidden = await post(server, 'phrases/delete', { id: official.id, revision: fileRevision(restored.body.content, 'it/facile'), confirm: true })
  expect(hidden.body.content.phrases.hidden.map((item) => item.id)).toContain(official.id)
  sizes.hide = jsonBytes(hidden.body)
  const unhidden = await post(server, 'phrases/restore-official', { id: official.id, revision: hidden.body.content.revision, confirm: true })
  expect(findPhrase(unhidden.body.content, official.id)?.phrase.origin).toBe('official')
  sizes.unhide = jsonBytes(unhidden.body)
  return sizes
}

// Real catalogs (7,300 records, plus 3,000 personal in one test): the same budget as the other real-catalog suites.
const REAL = { timeout: 60_000 }

describe('editor answers with the real catalogs', () => {
  it('point changes answer with a few KiB, independent of the catalog size', REAL, async () => {
    const small = await start()
    const full = jsonBytes(await getContent(small))
    expect(full).toBeGreaterThan(2 * 1024 * KIB)
    const sizes = await pointChanges(small)
    for (const [action, bytes] of Object.entries(sizes)) expect(bytes, action).toBeLessThan(32 * KIB)

    // 3,000 more personal records in the same place: the answers do not grow with them.
    const large = await start(3_000)
    expect(jsonBytes(await getContent(large))).toBeGreaterThan(full + 300 * KIB)
    const larger = await pointChanges(large)
    for (const action of Object.keys(sizes)) expect(Math.abs(larger[action]! - sizes[action]!), action).toBeLessThan(2 * KIB)
  })

  it('a catalog toggle answers with grouped ids, not the records', REAL, async () => {
    const server = await start()
    const view = await getContent(server)
    const off = await post(server, 'catalogs/toggle', { catalog: 'classic-en', enabled: false, revision: view.revision })
    expect(off.status).toBe(200)
    const english = off.body.content.phrases.files.filter((file) => file.language === 'en').flatMap((file) => file.phrases)
    expect(english.length).toBe(1_000)
    expect(english.every((phrase) => !phrase.catalogEnabled && !phrase.playable)).toBe(true)
    expect(jsonBytes(off.body)).toBeLessThan(100 * KIB)
    expect(off.body.delta.phrases.inserts).toEqual([])
    const on = await post(server, 'catalogs/toggle', { catalog: 'classic-en', enabled: true, revision: off.body.content.revision })
    expect(jsonBytes(on.body)).toBeLessThan(100 * KIB)
    expect({ ...on.body.content, version: '', revision: '' }).toEqual({ ...view, version: '', revision: '' })
  })

  it('another tab catches up with the changes since its version; an unknown version gets the whole view', REAL, async () => {
    const server = await start()
    const editor = server.runtime.editor
    const local: EditorRequest = { method: 'POST', path: 'content/changes', ip: '127.0.0.1', host: '127.0.0.1', protocol: 'http', contentType: 'application/json' }
    const tabB = await getContent(server)
    // Tab A writes: tab B is one version behind.
    const created = await post(server, 'phrases/create', { language: 'it', difficulty: 'media', revision: fileRevision(tabB, 'it/media'), phrase: phraseDraft({ text: 'Scritta in A' }) })
    expect(created.status).toBe(200)
    // Tab B's own write elsewhere answers with changes from A's version: B catches up instead of applying them.
    const own = await http<EditorMutationResponse>(server, 'POST', '/api/editor/phrases/create', { body: { language: 'it', difficulty: 'facile', revision: fileRevision(tabB, 'it/facile'), phrase: phraseDraft({ text: 'Scritta in B' }) } })
    expect(own.status).toBe(200)
    expect(applyEditorDelta(tabB, own.body.delta)).toBeNull()
    const caught = handleEditorRequest(editor, local, { since: tabB.version })
    expect(caught.status).toBe(200)
    // B's version is no longer the last one sent: the whole view comes back, never a wrong delta.
    const whole = caught.body as EditorChangesResponse
    expect('content' in whole && whole.content.phrases.files.some((file) => file.phrases.some((phrase) => phrase.text === 'Scritta in B'))).toBe(true)
    const held = (whole as { content: EditorContentView }).content

    // Up to date: an empty change set (no record travels).
    const same = handleEditorRequest(editor, local, { since: held.version }).body as { delta: NonNullable<EditorMutationResponse['delta']> }
    expect(same.delta.base).toBe(held.version)
    expect(same.delta.phrases.inserts.length + same.delta.phrases.patches.length + same.delta.phrases.removed.length).toBe(0)
    expect(jsonBytes(same)).toBeLessThan(32 * KIB)

    // A chunk-free import applied elsewhere: the changes since the held version rebuild the fresh view.
    const source = { format: 'scattafrase-content', version: 1, exportedAt: new Date(0).toISOString(), phrases: [{ language: 'it', difficulty: 'importate', phrases: [{ id: 'imp-1', text: 'Frase importata', tags: ['prova'], hints: [], enabled: true, notes: null }] }], wheels: [] }
    expect(handleEditorRequest(editor, { ...local, path: 'import/commit' }, { source, strategy: 'replace', revision: held.revision, confirm: true }).status).toBe(200)
    // The import answered with its own changes; a page that missed them asks again from its version.
    const behind = handleEditorRequest(editor, local, { since: held.version }).body as EditorChangesResponse
    const rebuilt = 'delta' in behind ? applyEditorDelta(held, behind.delta) : behind.content
    expect(rebuilt).toEqual(await getContent(server))
  })

  it('the changes stay behind the editor access', REAL, async () => {
    const server = await start()
    const lan: EditorRequest = { method: 'POST', path: 'content/changes', ip: ['192', '168', '1', '20'].join('.'), host: '127.0.0.1', protocol: 'http', contentType: 'application/json' }
    const refused = handleEditorRequest(server.runtime.editor, lan, { since: 'x' })
    expect(refused.status).toBe(403)
    expect(refused.body).toMatchObject({ error: { code: 'EDITOR_LOCAL_ONLY' } })
    expect(JSON.stringify(refused.body)).not.toContain('phrases')
  })
})
