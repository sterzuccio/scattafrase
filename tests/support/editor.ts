import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EditorContentView, EditorMutationResponse, EditorPhrase, PhraseDraft } from '../../shared/content/editor'
import { applyEditorDelta } from '../../shared/content/editor-delta'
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

/** Operations that answer with the changes of the editor view (`delta`). */
const MUTATIONS = new Set(['phrases/create', 'phrases/update', 'phrases/delete', 'phrases/restore-official', 'phrases/classify', 'phrases/keep-personal', 'catalogs/toggle', 'wheels/create', 'wheels/update', 'wheels/delete', 'import/commit', 'backups/restore'])

/** A mutation answer with the view the page holds after applying its changes. */
export type MutationResult = EditorMutationResponse & { content: EditorContentView }

/**
 * POST to the editor API. For a mutation it does what the page does: holds the
 * whole view first, applies the returned changes to it, and checks the result
 * equals a fresh whole view (exposed as `body.content`, not enumerable). A delta that does not
 * apply or gives another view fails the test.
 */
export async function post<T = MutationResult>(server: LobbyTestServer, operation: string, body: unknown): Promise<HttpResult<T>> {
  const service = server.runtime.editor.service
  const held = MUTATIONS.has(operation) ? structuredClone(service.view()) : null
  const result = await http<T>(server, 'POST', `/api/editor/${operation}`, { body })
  const delta = (result.body as { delta?: EditorMutationResponse['delta'] } | null)?.delta
  if (held && result.status === 200 && delta) {
    const applied = applyEditorDelta(held, delta)
    if (!applied) throw new Error(`${operation}: the changes do not apply to the view sent before`)
    const fresh = service.view()
    if (JSON.stringify(applied) !== JSON.stringify(fresh)) throw new Error(`${operation}: the view rebuilt from the changes differs from a fresh view`)
    // Not enumerable: the answer as sent stays what JSON.stringify(result.body) measures.
    Object.defineProperty(result.body, 'content', { value: applied, enumerable: false })
  }
  return result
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
