import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BackupListResponse } from '../../shared/content/editor'
import type { EditorTestHooks } from '../../server/lib/content/editor-service'
import { useTempDirs } from '../support/temp-dir'
import { http, type LobbyTestServer } from '../support/lobby-server'
import { createPhrase, findPhrase, getContent, phraseDraft, post, readData, startEditorServer } from '../support/editor'

/** Content backups through the editor API. */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(hooks?: EditorTestHooks): Promise<{ server: LobbyTestServer; dataDir: string }> {
  const dataDir = temp.create()
  const server = await startEditorServer(dataDir, hooks ? { editorHooks: hooks } : {})
  servers.push(server)
  return { server, dataDir }
}

const backups = async (server: LobbyTestServer) => (await http<BackupListResponse>(server, 'GET', '/api/editor/backups')).body
const restore = (server: LobbyTestServer, id: string, revision: string) => post(server, 'backups/restore', { id, revision, confirm: true })

describe('backups and restore', () => {
  it('backs up before every write, restores an earlier state and backs up the current one first', async () => {
    const { server } = await start()
    expect(await backups(server)).toEqual({ backups: [], retention: 20 })
    const first = await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Primo stato' }))
    const afterFirst = await getContent(server)
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Secondo stato' }))
    const list = await backups(server)
    expect(list.backups.map((backup) => backup.reason)).toEqual(['phrase:create', 'phrase:create'])
    expect(list.backups.every((backup) => backup.valid)).toBe(true)

    // The newest backup holds the state right after the first phrase.
    const restored = await restore(server, list.backups[0]!.id, (await getContent(server)).revision)
    expect(restored.status).toBe(200)
    expect(restored.body.content.phrases.files).toEqual(afterFirst.phrases.files)
    expect(server.runtime.lobby.catalog.byId(first.id)?.text).toBe('PRIMO STATO')
    expect(server.runtime.lobby.catalog.phrases.some((phrase) => phrase.text === 'SECONDO STATO')).toBe(false)
    const after = await backups(server)
    expect(after.backups[0]?.reason).toBe('content:restore')
    expect(after.backups).toHaveLength(3)
    // The phrase that disappeared with the restore is retired: its id is never generated again.
    const third = await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Terzo stato' }))
    expect(third.id).toBe('zz-bak-000003')
  })

  it('going back before the first edit shows the examples again; the bundled ids stay usable', async () => {
    const { server, dataDir } = await start()
    const created = await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Solo dati' }))
    const oldest = (await backups(server)).backups.at(-1)!
    const restored = await restore(server, oldest.id, (await getContent(server)).revision)
    expect(restored.status).toBe(200)
    expect(restored.body.content.phrases).toMatchObject({ origin: 'examples', managed: false })
    expect(existsSync(join(dataDir, 'phrases', 'zz', 'bak.json'))).toBe(false)
    expect(existsSync(join(dataDir, 'phrases', 'it', 'facile.json'))).toBe(false)
    const meta = JSON.parse(readData(dataDir, '.editor/meta.json'))
    expect(meta.managed).toEqual({ phrases: false, wheels: false })
    expect(meta.retired.phrases).toEqual([created.id])
    expect(server.runtime.lobby.catalog.origin).toBe('examples')
  })

  it('refuses damaged, unknown and stale restores and keeps the current content', async () => {
    const { server, dataDir } = await start()
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Da proteggere' }))
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Ancora' }))
    const [newest] = (await backups(server)).backups
    const view = await getContent(server)
    const file = join(dataDir, 'backups', 'content', newest!.id, 'phrases', 'zz', 'bak.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace('DA PROTEGGERE', 'Manomesso').replace('Da proteggere', 'Manomesso'))
    expect((await backups(server)).backups[0]).toMatchObject({ id: newest!.id, valid: false })
    expect(await restore(server, newest!.id, view.revision)).toMatchObject({ status: 422, body: { error: { code: 'BACKUP_INVALID' } } })
    expect(await restore(server, '20991231T000000000Z-abcdef', view.revision)).toMatchObject({ status: 404, body: { error: { code: 'BACKUP_NOT_FOUND' } } })
    expect(await restore(server, '../../x', view.revision)).toMatchObject({ status: 422 })
    const older = (await backups(server)).backups[1]!
    expect(await restore(server, older.id, 'stale')).toMatchObject({ status: 409, body: { error: { code: 'STALE_REVISION' } } })
    expect(await post(server, 'backups/restore', { id: older.id, revision: view.revision })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
    expect(await getContent(server)).toEqual(view)
  })

  it('a failed restore keeps the current valid state', async () => {
    let fail = false
    const { server } = await start({
      commit: {
        afterStage: () => {
          if (fail) throw new Error('disk full (simulated)')
        }
      }
    })
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Uno' }))
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Due' }))
    const view = await getContent(server)
    fail = true
    const result = await restore(server, (await backups(server)).backups.at(-1)!.id, view.revision)
    fail = false
    expect(result).toMatchObject({ status: 500, body: { error: { code: 'WRITE_FAILED' } } })
    expect(await getContent(server)).toEqual(view)
  })

  it('keeps the most recent 20 backups', async () => {
    const { server } = await start()
    for (let index = 0; index < 22; index++) await createPhrase(server, 'zz', 'bak', phraseDraft({ text: `Frase numero ${index}` }))
    const list = await backups(server)
    expect(list.backups).toHaveLength(20)
    const content = await getContent(server)
    expect(findPhrase(content, 'zz-bak-000022')).not.toBeNull()
  })
})

describe('a hand-broken data file (review round 1)', () => {
  it('keeps backups restorable, rollback working and logs/view free of content and paths', async () => {
    let failVerify = false
    const { server, dataDir } = await start({ verify: () => !failVerify })
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Prima del guasto' }))
    // The owner breaks another file by hand (trailing comma), quoting a solution in it.
    const broken = '[{"id":"zz-x-1","text":"SOLUZIONE SEGRETA","tags":["a"],"hints":[]},]'
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'phrases', 'zz'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'zz', 'rotto.json'), broken)
    const view = await getContent(server)
    expect(view.issues).toEqual([{ file: 'data/phrases/zz/rotto.json', message: 'JSON non valido' }])
    expect(JSON.stringify(view)).not.toContain(dataDir)

    // Writes to other files go on; every new backup is valid and restorable (the broken file comes back as it was).
    await createPhrase(server, 'zz', 'bak', phraseDraft({ text: 'Dopo il guasto' }))
    const list = await backups(server)
    expect(list.backups.every((backup) => backup.valid)).toBe(true)
    const restored = await restore(server, list.backups.at(-1)!.id, (await getContent(server)).revision)
    expect(restored.status).toBe(200)
    expect(existsSync(join(dataDir, 'phrases', 'zz', 'rotto.json'))).toBe(false)
    const back = await restore(server, (await backups(server)).backups[0]!.id, (await getContent(server)).revision)
    expect(back.status).toBe(200)
    expect(readFileSync(join(dataDir, 'phrases', 'zz', 'rotto.json'), 'utf8')).toBe(broken)

    // A failed verification still rolls back with the broken file around.
    const before = await getContent(server)
    failVerify = true
    const failed = await post(server, 'phrases/create', { language: 'zz', difficulty: 'bak', revision: before.phrases.files.find((file) => file.key === 'zz/bak')!.revision, phrase: phraseDraft({ text: 'Mai verificata' }) })
    failVerify = false
    expect(failed).toMatchObject({ status: 500, body: { error: { code: 'WRITE_FAILED' } } })
    expect(await getContent(server)).toEqual(before)
    expect(JSON.stringify(server.logs)).not.toContain('SOLUZIONE SEGRETA')
  })
})

describe('an interrupted write that cannot be completed in process (review round 1)', () => {
  it('keeps the running catalog, says so, refuses further writes and completes at the next start', async () => {
    let interrupt = false
    const dataDir = temp.create()
    const hooks: EditorTestHooks = {
      commit: {
        beforeApply: (index) => {
          if (interrupt && index === 1) throw new Error('rename failed (simulated)')
        },
        beforeRecover: () => {
          if (interrupt) throw new Error('still failing (simulated)')
        }
      }
    }
    const first = await startEditorServer(dataDir, { editorHooks: hooks })
    servers.push(first)
    const created = await createPhrase(first, 'zz', 'bak', phraseDraft({ text: 'Da spostare' }))
    const view = await getContent(first)
    const entry = view.phrases.files.find((file) => file.key === 'zz/bak')!
    interrupt = true
    const moved = await post(first, 'phrases/update', { id: created.id, revision: entry.revision, language: 'zz', difficulty: 'altro', targetRevision: null, phrase: { ...phraseDraft({ text: 'Da spostare' }), hints: entry.phrases[0]!.hints } })
    interrupt = false
    expect(moved).toMatchObject({ status: 500, body: { error: { code: 'WRITE_FAILED' } } })
    expect((moved.body as unknown as { error: { message: string } }).error.message).toContain('prossimo avvio')
    // The game keeps the catalog it had: no half-applied state is loaded.
    expect(first.runtime.lobby.catalog.byId(created.id)?.difficulty).toBe('bak')
    expect((await getContent(first)).issues.map((issue) => issue.file)).toContain('data/.editor/journal.json')
    expect(await post(first, 'phrases/create', { language: 'zz', difficulty: 'nuovo', revision: null, phrase: phraseDraft() })).toMatchObject({ status: 503, body: { error: { code: 'CONTENT_UNAVAILABLE' } } })
    await first.close()
    servers.splice(servers.indexOf(first), 1)

    const second = await startEditorServer(dataDir)
    servers.push(second)
    expect(existsSync(join(dataDir, '.editor', 'journal.json'))).toBe(false)
    expect(second.runtime.lobby.catalog.byId(created.id)?.difficulty).toBe('altro')
    expect(second.logs.some((record) => record.message === 'content write completed after an interruption')).toBe(true)
  })
})

describe('unreadable files and metadata (review round 2)', () => {
  it('logs and shows no quoted content nor absolute path, from startup on', async () => {
    const dataDir = temp.create()
    const { mkdirSync, chmodSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'phrases', 'zz'), { recursive: true })
    writeFileSync(join(dataDir, 'phrases', 'zz', 'rotto.json'), '[{"id":"x","text":SOLUZIONE SEGRETA}]')
    writeFileSync(join(dataDir, 'phrases', 'zz', 'chiuso.json'), '[]')
    chmodSync(join(dataDir, 'phrases', 'zz', 'chiuso.json'), 0o000)
    try {
      const server = await startEditorServer(dataDir)
      servers.push(server)
      const view = await getContent(server)
      expect(view.issues.map((issue) => issue.file).sort()).toEqual(['data/phrases/zz/chiuso.json', 'data/phrases/zz/rotto.json'])
      expect(view.issues.map((issue) => issue.message).sort()).toEqual(['JSON non valido', 'file non leggibile (permessi, collegamento simbolico o percorso non ammesso)'])
      // V8 would quote the start of the bad token ("SOLUZIONE") in its message.
      const dump = JSON.stringify(server.logs) + JSON.stringify(view)
      expect(server.logs.some((record) => record.message === 'content issue')).toBe(true)
      expect(dump).not.toContain('SOLUZIONE')
      expect(JSON.stringify(view)).not.toContain(dataDir)
    } finally {
      chmodSync(join(dataDir, 'phrases', 'zz', 'chiuso.json'), 0o644)
    }
  })

  it('unreadable editor metadata: reported plainly, catalogs keep working, writes refused', async () => {
    const dataDir = temp.create()
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    writeFileSync(join(dataDir, '.editor', 'meta.json'), '{"managed":RISERVATO}')
    const server = await startEditorServer(dataDir)
    servers.push(server)
    const view = await getContent(server)
    expect(view.issues).toContainEqual({ file: 'data/.editor/meta.json', message: 'editor metadata is not valid JSON' })
    expect(server.runtime.lobby.catalog.origin).toBe('examples')
    expect(await post(server, 'phrases/create', { language: 'zz', difficulty: 'x', revision: null, phrase: phraseDraft() })).toMatchObject({ status: 503, body: { error: { code: 'CONTENT_UNAVAILABLE' } } })
    expect(JSON.stringify(server.logs) + JSON.stringify(view)).not.toContain('RISERVATO')
  })
})
