import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorContentView, ImportCommitResponse, ImportPreview } from '../../shared/content/editor'
import { useTempDirs } from '../support/temp-dir'
import type { LobbyTestServer } from '../support/lobby-server'
import { createPhrase, findPhrase, getContent, phraseDraft, post, startEditorServer } from '../support/editor'

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
const PASSWORD = 'password-per-export-1'

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(env: Record<string, string> = {}): Promise<{ server: LobbyTestServer; dataDir: string }> {
  const dataDir = temp.create()
  const server = await startEditorServer(dataDir, { env })
  servers.push(server)
  return { server, dataDir }
}

async function exportBundle(server: LobbyTestServer, cookie?: string): Promise<{ status: number; text: string; disposition: string | null }> {
  const response = await fetch(`${server.url}/api/editor/export`, cookie ? { headers: { cookie } } : {})
  return { status: response.status, text: await response.text(), disposition: response.headers.get('content-disposition') }
}

const preview = (server: LobbyTestServer, body: unknown) => post<ImportPreview>(server, 'import/preview', body)
const commit = (server: LobbyTestServer, body: Record<string, unknown>) => post<ImportCommitResponse & { content: EditorContentView }>(server, 'import/commit', { confirm: true, ...body })
const allPhraseIds = (view: EditorContentView) => view.phrases.files.flatMap((file) => file.phrases.map((phrase) => phrase.id)).sort()
const listing = (dir: string) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [])
/** Content written to the data directory (database, server lock/socket files and the installation record of the first start excluded). */
const written = (dir: string) => listing(dir).filter((entry) => !entry.startsWith('scattafrase.sqlite') && !entry.startsWith('.server.') && entry !== '.editor/notices.json' && !(entry === '.editor' && listing(dir).every((item) => !item.startsWith('.editor/') || item === '.editor/notices.json')))

const phrase = (id: string, text: string, extra: Record<string, unknown> = {}) => ({ id, text, tags: ['t'], hints: [{ id: 'h1', text: 'Aiuto.', enabled: true }], enabled: true, notes: null, ...extra })
const bundle = (phrases: unknown[], wheels: unknown[] = [], version = 1) => ({ format: 'scattafrase-content', version, exportedAt: '2026-10-11T00:00:00.000Z', phrases: [{ language: 'zz', difficulty: 'imp', phrases }], wheels })

describe('export', () => {
  it('downloads one versioned bundle without secrets, paths, database or history', async () => {
    const { server, dataDir } = await start({ SCATTAFRASE_EDITOR_PASSWORD: PASSWORD })
    const login = await post(server, 'login', { password: PASSWORD })
    const cookie = (login.setCookie ?? '').split(';')[0] as string
    expect((await exportBundle(server)).status).toBe(401)
    const exported = await exportBundle(server, cookie)
    expect(exported.status).toBe(200)
    expect(exported.disposition).toBe('attachment; filename="scattafrase-content.json"')
    const parsed = JSON.parse(exported.text)
    expect(Object.keys(parsed)).toEqual(['format', 'version', 'exportedAt', 'phrases', 'wheels'])
    expect(parsed).toMatchObject({ format: 'scattafrase-content', version: 1, phrases: [{ language: 'it', difficulty: 'facile' }], wheels: [{ id: 'standard' }, { id: 'standard8' }] })
    for (const forbidden of [PASSWORD, cookie.split('=')[1] as string, dataDir, 'sqlite', 'session', 'token', 'game_id', 'use_count']) expect(exported.text).not.toContain(forbidden)
  })
})

describe('import', () => {
  it('previews without writing and rejects the whole import when one record is invalid', async () => {
    const { server, dataDir } = await start()
    const view = await getContent(server)
    const bad = bundle([phrase('zz-1', 'Valida'), phrase('zz-2', 'X'.repeat(30)), { id: 'zz-3', text: 'Senza tag', tags: [] }])
    const report = await preview(server, { source: bad })
    expect(report.status).toBe(200)
    expect(report.body).toMatchObject({ valid: false, kind: 'bundle', phrases: { total: 2 } })
    expect(report.body.errors.map((error) => error.path)).toEqual(['phrases[0].phrases[1].text', 'phrases[0].phrases[2].tags'])
    expect(await commit(server, { source: bad, strategy: 'replace', revision: view.revision })).toMatchObject({ status: 422, body: { error: { code: 'IMPORT_INVALID' } } })
    // Nothing was written: no data file, no backup.
    expect(written(dataDir)).toEqual([])
  })

  it('refuses malformed sources and unsupported versions', async () => {
    const { server } = await start()
    const { revision } = await getContent(server)
    // Versions 1 and 2 are read; anything else is unsupported.
    expect((await preview(server, { source: bundle([], [], 3) })).body).toMatchObject({ valid: false, kind: null })
    expect(await commit(server, { source: bundle([], [], 3), strategy: 'keep', revision })).toMatchObject({ status: 422, body: { error: { code: 'IMPORT_UNSUPPORTED' } } })
    expect(await commit(server, { source: { format: 'other' }, strategy: 'keep', revision })).toMatchObject({ status: 422, body: { error: { code: 'IMPORT_UNSUPPORTED' } } })
    expect(await commit(server, { source: 42, strategy: 'keep', revision })).toMatchObject({ status: 422, body: { error: { code: 'IMPORT_UNSUPPORTED' } } })
    expect((await preview(server, { source: { format: 'scattafrase-content', version: 1, phrases: 'no', wheels: [] } })).body.valid).toBe(false)
    expect((await preview(server, { source: [phrase('zz-1', 'Senza destinazione')] })).body.errors.map((error) => error.path)).toEqual(['language', 'difficulty'])
    expect((await preview(server, { source: bundle([phrase('zz-1', 'Doppia'), phrase('zz-1', 'Doppia due')]) })).body.valid).toBe(false)
    expect(await commit(server, { source: bundle([phrase('zz-1', 'Ok')]), strategy: 'merge', revision })).toMatchObject({ status: 400 })
    expect(await post(server, 'import/commit', { source: bundle([phrase('zz-1', 'Ok')]), strategy: 'keep', revision })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
  })

  it('applies one strategy to every existing id: SOSTITUISCI or MANTIENI ESISTENTI', async () => {
    const { server, dataDir } = await start()
    const source = bundle([phrase('it-easy-000001', 'Testo importato'), phrase('zz-new-1', 'Frase nuova')], [{ id: 'standard', name: 'Importata', segments: [{ id: 's1', type: 'money', value: 1 }] }])
    const report = await preview(server, { source })
    expect(report.body).toMatchObject({ valid: true, phrases: { total: 2, new: 1, existing: 1 }, wheels: { total: 1, existing: 1 } })
    expect(report.body.conflicts).toEqual([
      { kind: 'phrase', id: 'it-easy-000001' },
      { kind: 'wheel', id: 'standard' }
    ])
    expect(written(dataDir)).toEqual([])

    const kept = await commit(server, { source, strategy: 'keep', revision: report.body.revision })
    expect(kept.status).toBe(200)
    expect(kept.body.applied).toEqual({ phrasesAdded: 1, phrasesReplaced: 0, phrasesKept: 1, wheelsAdded: 0, wheelsReplaced: 0, wheelsKept: 1 })
    expect(findPhrase(kept.body.content, 'it-easy-000001')).toMatchObject({ key: 'it/facile', phrase: { text: 'CHI DORME NON PIGLIA PESCI' } })
    expect(findPhrase(kept.body.content, 'zz-new-1')?.key).toBe('zz/imp')
    expect(readdirSync(join(dataDir, 'backups', 'content'))).toHaveLength(1)

    const replaced = await commit(server, { source, strategy: 'replace', revision: kept.body.content.revision })
    expect(replaced.body.applied).toEqual({ phrasesAdded: 0, phrasesReplaced: 2, phrasesKept: 0, wheelsAdded: 0, wheelsReplaced: 1, wheelsKept: 0 })
    // Replacing moves the record to the imported language/difficulty, keeping its id.
    expect(findPhrase(replaced.body.content, 'it-easy-000001')).toMatchObject({ key: 'zz/imp', phrase: { text: 'Testo importato' } })
    expect(server.runtime.lobby.catalog.byId('it-easy-000001')).toMatchObject({ language: 'zz', text: 'TESTO IMPORTATO' })
    expect(server.runtime.lobby.wheels.byId('standard')?.name).toBe('Importata')
    expect(readdirSync(join(dataDir, 'backups', 'content'))).toHaveLength(2)
    // A stale revision never applies.
    expect(await commit(server, { source, strategy: 'replace', revision: report.body.revision })).toMatchObject({ status: 409, body: { error: { code: 'STALE_REVISION' } } })
  })

  it('never brings a retired id back', async () => {
    const { server } = await start()
    const created = await createPhrase(server, 'zz', 'imp', phraseDraft({ text: 'Da ritirare' }))
    const entry = findPhrase(created.view, created.id)!
    const deleted = await post(server, 'phrases/delete', { id: created.id, revision: entry.revision, confirm: true })
    const source = bundle([phrase(created.id, 'Ritorno')])
    const report = await preview(server, { source })
    expect(report.body.valid).toBe(false)
    expect(report.body.errors[0]?.message).toContain('ritirato')
    expect(await commit(server, { source, strategy: 'replace', revision: deleted.body.content.revision })).toMatchObject({ status: 422, body: { error: { code: 'IMPORT_INVALID' } } })
  })

  it('imports a single canonical phrase file or wheel file', async () => {
    const { server } = await start()
    let view = await getContent(server)
    const phrases = await commit(server, { source: [phrase('xx-1', 'File singolo')], language: 'xx', difficulty: 'uno', strategy: 'keep', revision: view.revision })
    expect(phrases.status).toBe(200)
    expect(findPhrase(phrases.body.content, 'xx-1')?.key).toBe('xx/uno')
    view = phrases.body.content
    const wheel = await commit(server, { source: { id: 'singola', name: 'Singola', segments: [{ id: 's1', type: 'lose_turn' }, { id: 's2', type: 'money', value: 10 }] }, strategy: 'keep', revision: view.revision })
    expect(wheel.status).toBe(200)
    expect(server.runtime.lobby.wheels.byId('singola')?.sectors).toHaveLength(2)
  })
})

describe('import size limit', () => {
  it('keeps the single-request body under 4 MiB and moves large files to the chunked import (64 MiB, 1 MiB parts)', async () => {
    const { EDITOR_IMPORT_BODY_LIMIT_BYTES, EDITOR_IMPORT_PART_BODY_LIMIT_BYTES } = await import('../../server/lib/editor/http')
    const { EDITOR_LIMITS } = await import('../../shared/content/editor')
    expect(EDITOR_IMPORT_BODY_LIMIT_BYTES).toBe(4 * 1024 * 1024)
    expect(EDITOR_LIMITS.importFileBytesMax).toBe(64 * 1024 * 1024)
    // One part in base64 plus its envelope fits the part route, which stays far below 4 MiB.
    expect(Math.ceil((EDITOR_LIMITS.importPartBytesMax * 4) / 3) + 200).toBeLessThan(EDITOR_IMPORT_PART_BODY_LIMIT_BYTES)
    expect(EDITOR_IMPORT_PART_BODY_LIMIT_BYTES).toBeLessThan(4 * 1024 * 1024)
    expect(EDITOR_LIMITS.importPhrasesMax).toBe(20_000)
    expect(EDITOR_LIMITS.importPhrasesHardMax).toBe(50_000)
  })
})

describe('export -> import round trip', () => {
  it('a fresh installation imports the bundle and ends with the same content', async () => {
    const a = await start()
    await createPhrase(a.server, 'zz', 'giro', phraseDraft({ text: 'Andata e ritorno', tags: ['viaggi'], hints: [{ id: null, text: 'Biglietto.', enabled: false }] }))
    await createPhrase(a.server, 'zz', 'giro', phraseDraft({ text: 'Disabilitata', enabled: false, notes: 'nota interna' }))
    await post(a.server, 'wheels/create', { id: 'giro', wheel: { name: 'Giro', segments: [{ id: null, type: 'money', value: 300 }, { id: null, type: 'double', value: null }] } })
    const exported = JSON.parse((await exportBundle(a.server)).text)
    const source = await getContent(a.server)

    const b = await start()
    const imported = await commit(b.server, { source: exported, strategy: 'replace', revision: (await getContent(b.server)).revision })
    expect(imported.status).toBe(200)
    const target = await getContent(b.server)
    expect(allPhraseIds(target)).toEqual(allPhraseIds(source))
    for (const file of source.phrases.files) {
      for (const item of file.phrases) expect(findPhrase(target, item.id)).toMatchObject({ key: file.key, phrase: { text: item.text, tags: item.tags, hints: item.hints, enabled: item.enabled, notes: item.notes } })
    }
    expect(target.wheels.items.map((wheel) => [wheel.id, wheel.name, wheel.segments])).toEqual(source.wheels.items.map((wheel) => [wheel.id, wheel.name, wheel.segments]))
    // Exporting again gives the same content.
    const again = JSON.parse((await exportBundle(b.server)).text)
    expect({ ...again, exportedAt: null }).toEqual({ ...exported, exportedAt: null })
  })
})

it('preserves personal IT content through mixed imports, distinct German sharp S, export and reimport', async () => {
  const { server } = await start()
  const personal = await createPhrase(server, 'it', 'personal')
  const german = await createPhrase(server, 'de', 'leicht', phraseDraft({text:'Weiße Straße'}))
  expect(server.runtime.lobby.catalog.byId(german.id)?.text).toBe('WEIẞE STRAẞE')
  const source = { ...bundle([]), phrases: [
    { language: 'it', difficulty: 'personal', phrases: [phrase(personal.id,'Non sovrascrivere')] },
    { language: 'en', difficulty: 'easy', phrases: [phrase('en-test-mixed','Open the window',{hints:[{id:'door',text:'Let in some air',enabled:true}]})] }
  ] }
  const report = await preview(server,{source})
  expect(report.body.valid).toBe(true)
  const result = await commit(server, {source, revision: report.body.revision, strategy:'keep'})
  expect(result.status).toBe(200)
  expect(findPhrase(result.body.content,personal.id)?.phrase.text).toBe('La gatta frettolosa')
  expect(findPhrase(result.body.content,'en-test-mixed')?.phrase.hints[0]?.text).toBe('Let in some air')
  const copy = (await start()).server
  const exported = JSON.parse((await exportBundle(server)).text)
  const again = await preview(copy,{source:exported})
  expect(again.body.valid).toBe(true)
  expect((await commit(copy,{source:exported,revision:again.body.revision,strategy:'replace'})).status).toBe(200)
  expect(JSON.parse((await exportBundle(copy)).text).phrases).toEqual(exported.phrases)
  expect(copy.runtime.lobby.catalog.byId(german.id)?.text).toBe('WEIẞE STRAẞE')
  source.phrases[1]!.phrases[0]!.id = personal.id
  expect((await preview(server,{source})).body.valid).toBe(false)
})

describe('chunked import over HTTP (AD-6)', () => {
  it('start -> parts -> finish -> commit (idempotent) -> status, with the editor authentication', async () => {
    const { createHash } = await import('node:crypto')
    const { server, dataDir } = await start()
    const groups = [{ language: 'zz', difficulty: 'http', phrases: Array.from({ length: 2500 }, (_, index) => phrase(`zz-http-${index}`, `Frase numero ${'abcdefghij'[index % 10]}${'abcdefghij'[Math.floor(index / 10) % 10]}${'abcdefghij'[Math.floor(index / 100) % 10]}${'abcdefghij'[Math.floor(index / 1000) % 10]}`, { hints: [1, 2, 3, 4].map((n) => ({ id: `h${n}`, text: `Aiuto numero ${n} – città`, enabled: true })) })) }]
    const file = Buffer.from(`${JSON.stringify({ ...bundle([]), phrases: groups }, null, 2)}\n`, 'utf8')
    const partBytes = 1024 * 1024
    const parts = Math.ceil(file.length / partBytes)
    expect(parts).toBeGreaterThan(1)
    const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
    const started = await post<{ importId: string; state: string }>(server, 'import/start', { bytes: file.length, sha256: sha(file), parts })
    expect(started).toMatchObject({ status: 200, body: { state: 'receiving' } })
    const { importId } = started.body
    for (let index = 0; index < parts; index += 1) {
      const data = file.subarray(index * partBytes, (index + 1) * partBytes)
      expect((await post(server, 'import/part', { importId, index, sha256: sha(data), data: data.toString('base64') })).status).toBe(200)
    }
    const finished = await post<{ state: string; analysis: { phrases: { new: number } } }>(server, 'import/finish', { importId })
    expect(finished.body).toMatchObject({ state: 'ready', analysis: { phrases: { new: 2500 } } })
    expect(await post(server, 'import/commit', { importId, policy: 'replace' })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
    const committed = await post<{ import: { state: string; result: { applied: { phrasesAdded: number } } } }>(server, 'import/commit', { importId, policy: 'replace', confirm: true })
    expect(committed.body.import).toMatchObject({ state: 'committed', result: { applied: { phrasesAdded: 2500 } } })
    const again = await post<{ import: unknown }>(server, 'import/commit', { importId, policy: 'keep', confirm: true })
    expect(again.body.import).toEqual(committed.body.import)
    expect(readdirSync(join(dataDir, 'backups', 'content'))).toHaveLength(1)
    expect(server.runtime.lobby.catalog.byId('zz-http-0')?.text).toBe('FRASE NUMERO AAAA')
    const status = await fetch(`${server.url}/api/editor/import/status`)
    expect(((await status.json()) as { import: { state: string } }).import.state).toBe('committed')
    const local = await fetch(`${server.url}/api/editor/export/local`)
    expect(local.headers.get('content-disposition')).toContain('scattafrase-content-local.json')
    expect((JSON.parse(await local.text()) as { phrases: Array<{ phrases: unknown[] }> }).phrases.flatMap((group) => group.phrases)).toHaveLength(2500)
  })

  it('protects the chunked routes with the editor password', async () => {
    const { server } = await start({ SCATTAFRASE_EDITOR_PASSWORD: PASSWORD })
    expect((await post(server, 'import/start', { bytes: 10, sha256: 'a'.repeat(64), parts: 1 })).status).toBe(401)
    expect((await fetch(`${server.url}/api/editor/import/status`)).status).toBe(401)
  })
})
