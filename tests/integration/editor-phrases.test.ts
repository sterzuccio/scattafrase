import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EMPTY_LOCATION_REVISION, type EditorMutationResponse } from '../../shared/content/editor'
import { applyEditorDelta } from '../../shared/content/editor-delta'
import { useTempDirs } from '../support/temp-dir'
import { http, type LobbyTestServer } from '../support/lobby-server'
import { createPhrase, draftOf, fileRevision, findPhrase, getContent, phraseDraft, post, readData, readExample, startEditorServer } from '../support/editor'

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(dataDir = temp.create()): Promise<{ server: LobbyTestServer; dataDir: string }> {
  const server = await startEditorServer(dataDir)
  servers.push(server)
  return { server, dataDir }
}

const exampleIds = () => (JSON.parse(readExample('phrases/it/facile.json')) as Array<{ id: string }>).map((phrase) => phrase.id)

describe('official layer (INT-2): never copied into the data directory', () => {
  it('shows the official records, then writes only the personal record on the first edit', async () => {
    const { server, dataDir } = await start()
    const initial = await getContent(server)
    expect(initial.phrases).toMatchObject({ origin: 'examples', managed: false })
    expect(initial.phrases.files.flatMap((file) => file.phrases.map((phrase) => phrase.id))).toEqual(exampleIds())
    expect(initial.phrases.files.flatMap((file) => file.phrases.map((phrase) => phrase.origin))).toEqual(exampleIds().map(() => 'official'))
    expect(fileRevision(initial, 'it/facile')).toBe(EMPTY_LOCATION_REVISION)
    expect(existsSync(join(dataDir, 'phrases'))).toBe(false)

    const { id, view } = await createPhrase(server, 'en', 'hard', phraseDraft({ text: 'Break a leg', tags: ['idioms'] }))
    expect(id).toBe('en-hard-000001')
    expect(view.phrases).toMatchObject({ origin: 'data', managed: false })
    // Nothing official is copied: the data directory holds only the new personal record.
    expect(existsSync(join(dataDir, 'phrases', 'it'))).toBe(false)
    expect((JSON.parse(readData(dataDir, 'phrases/en/hard.json')) as Array<{ id: string }>).map((phrase) => phrase.id)).toEqual([id])
    const ids = view.phrases.files.flatMap((file) => file.phrases.map((phrase) => phrase.id))
    expect(ids.sort()).toEqual([...exampleIds(), id].sort())
    expect(findPhrase(view, id)?.phrase).toMatchObject({ origin: 'personal', catalog: 'personal', audience: 'classic', classification: null })
    expect(server.runtime.lobby.catalog.origin).toBe('data')
    expect(server.runtime.lobby.catalog.byId(id)?.text).toBe('BREAK A LEG')
    expect(server.runtime.lobby.catalog.byId(exampleIds()[0]!)).toMatchObject({ origin: 'official', catalog: 'classic-it' })
    expect(existsSync(join(dataDir, '.editor', 'meta.json'))).toBe(false)
  })

  it('never writes over an unreadable data file', async () => {
    const dataDir = temp.create()
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), '{ broken')
    const { server } = await start(dataDir)
    const view = await getContent(server)
    expect(view.issues.map((issue) => issue.file)).toContain('data/phrases/it/facile.json')
    const result = await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: fileRevision(view, 'it/facile'), phrase: phraseDraft() })
    expect(result).toMatchObject({ status: 409, body: { error: { code: 'FILE_INVALID' } } })
    expect(readFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), 'utf8')).toBe('{ broken')
    // Another place is still editable.
    expect((await post(server, 'phrases/create', { language: 'en', difficulty: 'hard', revision: null, phrase: phraseDraft() })).status).toBe(200)
    expect(readFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), 'utf8')).toBe('{ broken')
  })
})

describe('phrase and hint editing', () => {
  it('creates phrases with accents and server ids, edits hints and never reuses a removed id', async () => {
    const { server } = await start()
    const created = await createPhrase(
      server,
      'it',
      'facile',
      phraseDraft({ text: '  Perché  sì ', tags: ['domande', 'brevi'], hints: [{ id: null, text: 'Uno', enabled: true }, { id: null, text: 'Due', enabled: false }, { id: null, text: 'Tre', enabled: true }] })
    )
    expect(created.id).toBe('it-facile-000001')
    let entry = findPhrase(created.view, created.id)
    expect(entry?.phrase).toMatchObject({ text: 'Perché sì', tags: ['domande', 'brevi'], hints: [{ id: 'h1' }, { id: 'h2', enabled: false }, { id: 'h3' }], problems: [] })

    // Keep h1, drop h2 and h3, add a new hint: it gets h4, never h2 again.
    const draft = draftOf(entry!.phrase)
    draft.hints = [draft.hints[0]!, { id: null, text: 'Quattro', enabled: true }]
    draft.text = 'Perché no'
    const updated = await post(server, 'phrases/update', { id: created.id, revision: entry!.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: draft })
    expect(updated.status).toBe(200)
    entry = findPhrase(updated.body.content, created.id)
    expect(entry?.phrase.hints.map((hint) => hint.id)).toEqual(['h1', 'h4'])
    expect(server.runtime.lobby.catalog.byId(created.id)?.text).toBe('PERCHÉ NO')
    expect(server.runtime.lobby.catalog.byId(created.id)?.hints.map((hint) => hint.id)).toEqual(['h1', 'h4'])
  })

  it('moves a phrase to another language/difficulty keeping the same id, in one atomic change', async () => {
    const { server, dataDir } = await start()
    const created = await createPhrase(server, 'it', 'facile', phraseDraft({ text: 'Acqua in bocca' }))
    const entry = findPhrase(created.view, created.id)!
    const moved = await post(server, 'phrases/update', { id: created.id, revision: entry.revision, language: 'it', difficulty: 'difficile', targetRevision: null, phrase: draftOf(entry.phrase) })
    expect(moved.status).toBe(200)
    expect(findPhrase(moved.body.content, created.id)?.key).toBe('it/difficile')
    expect(server.runtime.lobby.catalog.byId(created.id)).toMatchObject({ language: 'it', difficulty: 'difficile' })
    const ids = (path: string) => (JSON.parse(readData(dataDir, path)) as Array<{ id: string }>).map((phrase) => phrase.id)
    // The emptied personal file is removed (the official records were never copied there).
    expect(existsSync(join(dataDir, 'phrases', 'it', 'facile.json'))).toBe(false)
    expect(ids('phrases/it/difficile.json')).toEqual([created.id])
  })

  it('deletes with an explicit confirmation, retires the id and removes an emptied file', async () => {
    const { server, dataDir } = await start()
    const first = await createPhrase(server, 'zz', 'prova', phraseDraft({ text: 'Primo' }))
    const entry = findPhrase(first.view, first.id)!
    expect(await post(server, 'phrases/delete', { id: first.id, revision: entry.revision })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
    expect(await post(server, 'phrases/delete', { id: first.id, revision: entry.revision, confirm: false })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
    const deleted = await post(server, 'phrases/delete', { id: first.id, revision: entry.revision, confirm: true })
    expect(deleted.status).toBe(200)
    expect(findPhrase(deleted.body.content, first.id)).toBeNull()
    expect(existsSync(join(dataDir, 'phrases', 'zz', 'prova.json'))).toBe(false)
    expect(server.runtime.lobby.catalog.byId(first.id)).toBeUndefined()
    const meta = JSON.parse(readData(dataDir, '.editor/meta.json'))
    expect(meta.retired.phrases).toContain(first.id)
    expect(meta.retired.hints).toContain(`${first.id}#h1`)
    // The retired id is never generated again.
    const second = await createPhrase(server, 'zz', 'prova', phraseDraft({ text: 'Secondo' }))
    expect(second.id).toBe('zz-prova-000002')
    // And deleting again what is gone is "not found", never a silent success.
    expect(await post(server, 'phrases/delete', { id: first.id, revision: entry.revision, confirm: true })).toMatchObject({ status: 404 })
  })

  it('rejects invalid, malformed, unsafe and duplicate-hint drafts with field reports and writes nothing', async () => {
    const { server, dataDir } = await start()
    const longWord = await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: fileRevision(await getContent(server), 'it/facile'), phrase: phraseDraft({ text: 'Supercalifragilistichespiralidoso' }) })
    expect(longWord).toMatchObject({ status: 422, body: { error: { code: 'VALIDATION_FAILED', issues: [{ path: 'text' }] } } })
    expect(await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: null, phrase: phraseDraft({ tags: [] }) })).toMatchObject({ status: 422, body: { error: { issues: [{ path: 'tags' }] } } })
    expect(await post(server, 'phrases/create', { language: '../etc', difficulty: 'facile', revision: null, phrase: phraseDraft() })).toMatchObject({ status: 422, body: { error: { issues: [{ path: 'language' }] } } })
    expect(await post(server, 'phrases/create', { language: 'IT', difficulty: 'a/b', revision: null, phrase: phraseDraft() })).toMatchObject({ status: 422 })
    expect(await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: null, phrase: { ...phraseDraft(), extra: true } })).toMatchObject({ status: 400, body: { error: { code: 'INVALID_PAYLOAD' } } })
    expect(await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: null, phrase: phraseDraft({ hints: [{ id: 'h9', text: 'x', enabled: true }] }) })).toMatchObject({ status: 422 })
    expect((await http(server, 'POST', '/api/editor/phrases/create', { body: 'not json at all', contentType: 'application/json' })).status).toBe(400)
    expect(existsSync(join(dataDir, 'phrases'))).toBe(false)
    expect(existsSync(join(dataDir, 'backups'))).toBe(false)
  })

  it('warns about a duplicate text without blocking it', async () => {
    const { server } = await start()
    const result = await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: fileRevision(await getContent(server), 'it/facile'), phrase: phraseDraft({ text: 'il tempo  vola' }) })
    expect(result.status).toBe(200)
    expect(result.body.warnings).toEqual(['Esiste già una frase con lo stesso testo (it-easy-000002).'])
  })
})

describe('stale and concurrent edits', () => {
  it('rejects a save based on an old revision and never overwrites newer content', async () => {
    const { server } = await start()
    const created = await createPhrase(server, 'it', 'facile', phraseDraft({ text: 'Prima versione' }))
    const stale = findPhrase(created.view, created.id)!
    const winner = await post(server, 'phrases/update', { id: created.id, revision: stale.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: { ...draftOf(stale.phrase), text: 'Seconda versione' } })
    expect(winner.status).toBe(200)
    const loser = await post(server, 'phrases/update', { id: created.id, revision: stale.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: { ...draftOf(stale.phrase), text: 'Versione vecchia' } })
    expect(loser).toMatchObject({ status: 409, body: { error: { code: 'STALE_REVISION', message: 'Contenuto modificato altrove: ricarica.' } } })
    expect(findPhrase(await getContent(server), created.id)?.phrase.text).toBe('Seconda versione')
    // A create into a file changed meanwhile, or a move onto a changed target, is stale too.
    expect(await post(server, 'phrases/create', { language: 'it', difficulty: 'facile', revision: stale.revision, phrase: phraseDraft() })).toMatchObject({ status: 409 })
    const fresh = findPhrase(await getContent(server), created.id)!
    expect(await post(server, 'phrases/update', { id: created.id, revision: fresh.revision, language: 'it', difficulty: 'nuova', targetRevision: 'deadbeef', phrase: draftOf(fresh.phrase) })).toMatchObject({ status: 409 })
    expect(await post(server, 'phrases/delete', { id: created.id, revision: stale.revision, confirm: true })).toMatchObject({ status: 409 })
  })
})

describe('persistence', () => {
  it('keeps every edit across a restart', async () => {
    const dataDir = temp.create()
    const first = await start(dataDir)
    const created = await createPhrase(first.server, 'it', 'facile', phraseDraft({ text: 'Dopo il riavvio' }))
    const before = await getContent(first.server)
    await first.server.close()
    servers.splice(servers.indexOf(first.server), 1)
    const second = await start(dataDir)
    const after = await getContent(second.server)
    // Same content; a new process gives a new view version (a page opened before never applies its changes blindly).
    expect({ ...after, version: '' }).toEqual({ ...before, version: '' })
    expect(after.version).not.toBe(before.version)
    expect(second.server.runtime.lobby.catalog.byId(created.id)?.text).toBe('DOPO IL RIAVVIO')
    expect(readdirSync(join(dataDir, 'backups', 'content'))).toHaveLength(1)
  })

  it('answers a mutation with the changes only, which rebuild the fresh view from the one the page holds', async () => {
    const { server } = await start()
    const held = await getContent(server)
    const result = await http<EditorMutationResponse>(server, 'POST', '/api/editor/phrases/create', { body: { language: 'it', difficulty: 'facile', revision: fileRevision(held, 'it/facile'), phrase: phraseDraft() } })
    expect(result.status).toBe(200)
    expect(result.body).not.toHaveProperty('content')
    expect(result.body.delta.base).toBe(held.version)
    expect(result.body.delta.phrases.inserts.map((item) => item.phrase.id)).toEqual([result.body.id])
    expect(applyEditorDelta(held, result.body.delta)).toEqual(await getContent(server))
  })
})
