import { EDITOR_LIMITS, type ImportCommitResult, type ImportPolicy, type ImportSessionView, type ImportStatusResponse } from '#shared/content/editor'
import { editorApi, type EditorResult } from './contentEditor'
import { Sha256, sha256Hex, toBase64 } from './sha256'

/**
 * Chunked import client: one user-selected file is hashed, split into
 * parts of at most 1 MiB, sent in order, verified and analysed by the server.
 * Nothing is applied before the single confirmation. Resumable inside the same
 * page: a failed part is retried from `received` (the server accepts a resent
 * part with the same digest). The caller owns progress, cancel and retry.
 */

export type ImportPhase = 'idle' | 'hashing' | 'uploading' | 'analyzing' | 'ready' | 'invalid' | 'committing' | 'committed' | 'failed' | 'cancelled'

export type PreparedFile = { name: string; bytes: number; sha256: string; partDigests: string[]; parts: number; isPhraseFile: boolean }
type Reader = (index: number) => Promise<Uint8Array>

const partSize = EDITOR_LIMITS.importPartBytesMax

export function partCount(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / partSize))
}

/** True when the first non-space byte opens a JSON array (a single phrase file needs language and difficulty). */
export function startsAsPhraseFile(head: Uint8Array): boolean {
  for (const byte of head) {
    if (byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0xef || byte === 0xbb || byte === 0xbf) continue
    return byte === 0x5b
  }
  return false
}

export function blobReader(file: Blob): Reader {
  return async (index) => new Uint8Array(await file.slice(index * partSize, (index + 1) * partSize).arrayBuffer())
}

/** Pass 1: digest of every part and of the whole file, never the whole file in memory. */
export async function prepareFile(name: string, bytes: number, read: Reader, onProgress?: (done: number, total: number) => void, cancelled: () => boolean = () => false): Promise<PreparedFile | null> {
  const parts = partCount(bytes)
  const total = new Sha256()
  const partDigests: string[] = []
  let isPhraseFile = false
  for (let index = 0; index < parts; index++) {
    if (cancelled()) return null
    const data = await read(index)
    if (index === 0) isPhraseFile = startsAsPhraseFile(data.subarray(0, 64))
    total.update(data)
    partDigests.push(sha256Hex(data))
    onProgress?.(index + 1, parts)
  }
  return { name, bytes, sha256: total.hex(), partDigests, parts, isPhraseFile }
}

export type UploadHooks = { onPart?: (received: number, parts: number) => void; cancelled?: () => boolean }
export type UploadResult = { ok: true; session: ImportSessionView } | { ok: false; error: Extract<EditorResult<unknown>, { ok: false }>; importId: string | null }

/** Starts (or resumes) the upload and asks for the global analysis. */
export async function uploadAndAnalyze(file: PreparedFile, read: Reader, options: { language?: string; difficulty?: string; supersede?: boolean; resume?: ImportSessionView | null }, hooks: UploadHooks = {}): Promise<UploadResult> {
  let current: ImportSessionView
  if (options.resume && options.resume.state === 'receiving') current = options.resume
  else {
    const started = await editorApi<ImportSessionView>('POST', 'import/start', {
      bytes: file.bytes, sha256: file.sha256, parts: file.parts,
      ...(file.isPhraseFile ? { language: options.language, difficulty: options.difficulty } : {}),
      ...(options.supersede ? { supersede: true } : {})
    })
    if (!started.ok) return { ok: false, error: started, importId: null }
    current = started.data
  }
  // The server refuses a file above its limits (or with a repeated id, or damaged) at the part where it notices: the rest is never sent.
  for (let index = current.received; index < file.parts && current.state === 'receiving'; index++) {
    if (hooks.cancelled?.()) return { ok: false, error: { ok: false, code: 'IMPORT_NOT_FOUND', message: '', issues: [] }, importId: current.importId }
    const data = await read(index)
    const sent: EditorResult<ImportSessionView> = await editorApi<ImportSessionView>('POST', 'import/part', { importId: current.importId, index, sha256: file.partDigests[index], data: toBase64(data) })
    if (!sent.ok) return { ok: false, error: sent, importId: current.importId }
    current = sent.data
    hooks.onPart?.(index + 1, file.parts)
  }
  const finished = await editorApi<ImportSessionView>('POST', 'import/finish', { importId: current.importId })
  if (!finished.ok) return { ok: false, error: finished, importId: current.importId }
  return { ok: true, session: finished.data }
}

export const commitImport = (importId: string, policy: ImportPolicy) => editorApi<ImportCommitResult>('POST', 'import/commit', { importId, policy, confirm: true })
export const cancelImport = (importId: string) => editorApi<{ import: null }>('POST', 'import/cancel', { importId })
export const importStatus = () => editorApi<ImportStatusResponse>('GET', 'import/status')
