import { type LobbyErrorBody, type LobbyErrorCode } from '#shared/lobby/contract'

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: LobbyErrorCode; message: string }

/** Same-origin JSON call to a lobby bootstrap endpoint; never throws. */
export async function lobbyApi<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: method === 'POST' ? { 'content-type': 'application/json' } : {},
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {})
    })
    const json = (await response.json().catch(() => null)) as (T & Partial<LobbyErrorBody>) | null
    if (response.ok && json) return { ok: true, data: json }
    const code = json?.error?.code ?? (response.status === 429 ? 'RATE_LIMITED' : 'INTERNAL_ERROR')
    return { ok: false, code, message: lobbyErrorMessage(code) }
  } catch {
    return { ok: false, code: 'NOT_READY', message: lobbyErrorMessage('NOT_READY') }
  }
}
