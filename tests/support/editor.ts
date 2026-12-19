import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EditorContentView, EditorMutationResponse, EditorPhrase, PhraseDraft } from '../../shared/content/editor'
import type { EditorTestHooks } from '../../server/lib/content/editor-service'
import { http, startLobbyTestServer, type HttpResult, type LobbyTestServer } from './lobby-server'

/** Content editor helpers for integration tests: data root + the two-phrase fixture (never written). */

export const EXAMPLES_DIR = fileURLToPath(new URL('../fixtures/legacy', import.meta.url))

export async function startEditorServer(
  dataDir: string,
  options: { env?: Record<string, string>; editorHooks?: EditorTestHooks; random?: Parameters<typeof startLobbyTestServer>[0]['random'] } = {}
): Promise<LobbyTestServer> {
  return startLobbyTestServer({
    dataDir,
    contentRoots: [
      { origin: 'data', dir: dataDir },
      { origin: 'examples', dir: EXAMPLES_DIR }
    ],
    ...(options.env ? { env: options.env } : {}),
    ...(options.editorHooks ? { editorHooks: options.editorHooks } : {}),
    ...(options.random ? { random: options.random } : {})
  })
}

export async function getContent(server: LobbyTestServer): Promise<EditorContentView> {
  const result = await http<EditorContentView>(server, 'GET', '/api/editor/content')
  if (result.status !== 200) throw new Error(`content failed: ${result.status} ${JSON.stringify(result.body)}`)
  return result.body
}

export function post<T = EditorMutationResponse>(server: LobbyTestServer, operation: string, body: unknown): Promise<HttpResult<T>> {
  return http<T>(server, 'POST', `/api/editor/${operation}`, { body })
}

export function fileRevision(view: EditorContentView, key: string): string | null {
  return view.phrases.files.find((file) => file.key === key)?.revision ?? null
}

export function findPhrase(view: EditorContentView, id: string): { key: string; revision: string; phrase: EditorPhrase } | null {
  for (const file of view.phrases.files) {
    const phrase = file.phrases.find((item) => item.id === id)
    if (phrase) return { key: file.key, revision: file.revision, phrase }
  }
  return null
}

export function phraseDraft(overrides: Partial<PhraseDraft> = {}): PhraseDraft {
  return { text: 'La gatta frettolosa', tags: ['proverbi'], hints: [{ id: null, text: 'Fa i figli ciechi.', enabled: true }], enabled: true, notes: null, ...overrides }
}

export function draftOf(phrase: EditorPhrase): PhraseDraft {
  return { text: phrase.text, tags: [...phrase.tags], hints: phrase.hints.map((hint) => ({ ...hint })), enabled: phrase.enabled, notes: phrase.notes }
}

export async function createPhrase(server: LobbyTestServer, language: string, difficulty: string, draft: PhraseDraft = phraseDraft()): Promise<{ id: string; view: EditorContentView }> {
  const view = await getContent(server)
  const result = await post(server, 'phrases/create', { language, difficulty, revision: fileRevision(view, `${language}/${difficulty}`), phrase: draft })
  if (result.status !== 200 || !result.body.id) throw new Error(`create failed: ${result.status} ${JSON.stringify(result.body)}`)
  return { id: result.body.id, view: result.body.content }
}

export function readData(dataDir: string, path: string): string {
  return readFileSync(join(dataDir, path), 'utf8')
}

export function readExample(path: string): string {
  return readFileSync(join(EXAMPLES_DIR, path), 'utf8')
}
