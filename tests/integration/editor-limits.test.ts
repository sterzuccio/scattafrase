import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { EDITOR_ERROR_CODES, EDITOR_ERROR_MESSAGES } from '../../shared/content/editor'
import { EDITOR_BODY_LIMIT_BYTES, EDITOR_IMPORT_BODY_LIMIT_BYTES, editorBodyLimit, editorTooLarge, handleEditorRequest, type EditorRequest } from '../../server/lib/editor/http'
import { EDITOR_ERROR_HTTP_STATUS } from '../../server/lib/content/editor-errors'
import editorMessages from '../../app/i18n/editor.json'
import { startLobbyTestServer, type LobbyTestServer } from '../support/lobby-server'
import { useTempDirs } from '../support/temp-dir'

/** C-006 oversized body, C-007 rate-limit wait. */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
const PASSWORD = ['contenuti', 'segreti', '2026'].join('-')
const examples = fileURLToPath(new URL('../fixtures/legacy', import.meta.url))

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const request = (path: string, method = 'POST'): EditorRequest => ({ method, path, ip: ['192', '168', '50', '30'].join('.'), host: '127.0.0.1', protocol: 'http', contentType: 'application/json' })

describe('editor 429 carries the real wait (C-007)', () => {
  it('reports the seconds in the body and Retry-After, and the operation resumes after waiting', async () => {
    const clock = createManualClock(1_000_000)
    const dataDir = temp.create()
    const server = await startLobbyTestServer({ dataDir, clock, env: { SCATTAFRASE_EDITOR_PASSWORD: PASSWORD }, contentRoots: [{ origin: 'data', dir: dataDir }, { origin: 'examples', dir: examples }] })
    servers.push(server)
    const editor = server.runtime.editor
    const login = (password: string) => handleEditorRequest(editor, request('login'), { password })
    for (let attempt = 0; attempt < 5; attempt++) expect(login('wrong-password-x').status).toBe(401)
    const refused = login(PASSWORD)
    expect(refused.status).toBe(429)
    expect(refused.body).toMatchObject({ error: { code: 'RATE_LIMITED', retryAfterSeconds: 30, message: 'Troppe richieste: riprova tra 30 secondi.' } })
    expect(refused.headers).toEqual({ 'retry-after': '30' })

    clock.advance(10_000)
    expect(login(PASSWORD)).toMatchObject({ status: 429, body: { error: { retryAfterSeconds: 20 } }, headers: { 'retry-after': '20' } })
    clock.advance(19_000)
    expect(login(PASSWORD)).toMatchObject({ status: 429, body: { error: { retryAfterSeconds: 1, message: 'Troppe richieste: riprova tra 1 secondo.' } } })
    // The wait is real: after it, the correct password is accepted again.
    clock.advance(1_000)
    expect(login(PASSWORD)).toMatchObject({ status: 200, body: { access: 'unlocked' } })
  })

  it('the general editor bucket reports a wait of at least one second', async () => {
    const clock = createManualClock(0)
    const dataDir = temp.create()
    const server = await startLobbyTestServer({ dataDir, clock, contentRoots: [{ origin: 'data', dir: dataDir }, { origin: 'examples', dir: examples }] })
    servers.push(server)
    const local = { ...request('content', 'GET'), ip: '127.0.0.1' }
    let last = handleEditorRequest(server.runtime.editor, local, undefined)
    for (let i = 0; i < 125 && last.status === 200; i++) last = handleEditorRequest(server.runtime.editor, local, undefined)
    expect(last).toMatchObject({ status: 429, body: { error: { code: 'RATE_LIMITED', retryAfterSeconds: 1 } } })
    clock.advance(1_000)
    expect(handleEditorRequest(server.runtime.editor, local, undefined).status).toBe(200)
  })
})

describe('oversized bodies get a specific error (C-006)', () => {
  it('an import above the limit is 413 IMPORT_TOO_LARGE with the limit; other bodies use their own limit', () => {
    expect(editorBodyLimit(request('import/preview'))).toBe(EDITOR_IMPORT_BODY_LIMIT_BYTES)
    expect(EDITOR_IMPORT_BODY_LIMIT_BYTES).toBe(4 * 1024 * 1024)
    const importResponse = editorTooLarge(request('import/preview'))
    expect(importResponse).toMatchObject({ status: 413, body: { error: { code: 'IMPORT_TOO_LARGE', limitBytes: 4 * 1024 * 1024, message: 'File troppo grande: il limite per un import è 4 MB.' } }, headers: { connection: 'close' } })
    expect(editorTooLarge(request('import/commit')).body).toMatchObject({ error: { code: 'IMPORT_TOO_LARGE' } })
    expect(editorBodyLimit(request('phrases/create'))).toBe(EDITOR_BODY_LIMIT_BYTES)
    expect(editorTooLarge(request('phrases/create'))).toMatchObject({ status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE', limitBytes: 64 * 1024, message: 'Richiesta troppo grande: il limite è 64 KB.' } } })
  })

  it('every error code has a status, an Italian message and a row in all five languages', () => {
    for (const code of EDITOR_ERROR_CODES) {
      expect(EDITOR_ERROR_HTTP_STATUS[code], code).toBeGreaterThan(0)
      expect(EDITOR_ERROR_MESSAGES[code], code).not.toBe('')
      const row = (editorMessages as Record<string, string[]>)[code]
      expect(row, code).toHaveLength(5)
      expect(row!.every((text) => text.trim() !== ''), code).toBe(true)
    }
    const rows = editorMessages as Record<string, string[]>
    expect(rows.RATE_LIMITED_WAIT).toHaveLength(5)
    expect(rows.IMPORT_TOO_LARGE!.every((text) => text.includes('{n}'))).toBe(true)
  })
})
