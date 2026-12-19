import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorTestHooks } from '../../server/lib/content/editor-service'
import { useTempDirs } from '../support/temp-dir'
import type { LobbyTestServer } from '../support/lobby-server'
import { createPhrase, fileRevision, getContent, phraseDraft, post, readData, startEditorServer } from '../support/editor'

/** Fail-closed writes: a failed write, reload or verification leaves the previous valid content. */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

type Failure = 'stage' | 'apply' | 'reload' | 'verify' | null

async function start(): Promise<{ server: LobbyTestServer; dataDir: string; fail: (failure: Failure) => void }> {
  const dataDir = temp.create()
  let failure: Failure = null
  const hooks: EditorTestHooks = {
    commit: {
      afterStage: () => {
        if (failure === 'stage') throw new Error('disk full (simulated)')
      },
      beforeApply: () => {
        if (failure === 'apply') throw new Error('rename failed (simulated)')
      }
    },
    afterCommit: () => {
      if (failure === 'reload') throw new Error('reload failed (simulated)')
    },
    verify: () => failure !== 'verify'
  }
  const server = await startEditorServer(dataDir, { editorHooks: hooks })
  servers.push(server)
  return { server, dataDir, fail: (next) => (failure = next) }
}

const files = (dir: string, sub: string) => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).sort() : [])

describe('fail-closed content writes', () => {
  for (const failure of ['stage', 'reload', 'verify'] as const) {
    it(`keeps the previous content when the ${failure} step fails`, async () => {
      const { server, dataDir, fail } = await start()
      const created = await createPhrase(server, 'zz', 'atom', phraseDraft({ text: 'Stato valido' }))
      const before = await getContent(server)
      const bytes = readData(dataDir, 'phrases/zz/atom.json')
      const catalogBefore = server.runtime.lobby.catalog.phrases.map((phrase) => phrase.id)

      fail(failure)
      const result = await post(server, 'phrases/create', { language: 'zz', difficulty: 'atom', revision: fileRevision(before, 'zz/atom'), phrase: phraseDraft({ text: 'Mai scritta' }) })
      expect(result).toMatchObject({ status: 500, body: { error: { code: 'WRITE_FAILED', message: 'Salvataggio non riuscito: il contenuto precedente è stato mantenuto.' } } })
      fail(null)

      expect(readData(dataDir, 'phrases/zz/atom.json')).toBe(bytes)
      expect(server.runtime.lobby.catalog.phrases.map((phrase) => phrase.id)).toEqual(catalogBefore)
      expect(server.runtime.lobby.catalog.byId(created.id)?.text).toBe('STATO VALIDO')
      expect(await getContent(server)).toEqual(before)
      expect(files(dataDir, 'phrases/zz')).toEqual(['atom.json'])
      expect(existsSync(join(dataDir, '.editor', 'journal.json'))).toBe(false)
      // The editor keeps working afterwards.
      expect((await post(server, 'phrases/create', { language: 'zz', difficulty: 'atom', revision: fileRevision(before, 'zz/atom'), phrase: phraseDraft({ text: 'Dopo il guasto' }) })).status).toBe(200)
    })
  }

  it('completes a commit whose renames failed once: whole new state, never a mix', async () => {
    const { server, dataDir, fail } = await start()
    const created = await createPhrase(server, 'zz', 'atom', phraseDraft({ text: 'Da spostare' }))
    const view = await getContent(server)
    const entry = view.phrases.files.find((file) => file.key === 'zz/atom')!
    fail('apply')
    const moved = await post(server, 'phrases/update', { id: created.id, revision: entry.revision, language: 'zz', difficulty: 'altro', targetRevision: null, phrase: { ...phraseDraft({ text: 'Da spostare' }), hints: entry.phrases[0]!.hints } })
    fail(null)
    expect(moved.status).toBe(200)
    expect(files(dataDir, 'phrases/zz')).toEqual(['altro.json'])
    expect(server.runtime.lobby.catalog.byId(created.id)?.difficulty).toBe('altro')
  })
})
