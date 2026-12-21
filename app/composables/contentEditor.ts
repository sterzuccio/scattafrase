import { EDITOR_ERROR_MESSAGES, type EditorErrorBody, type EditorErrorCode, type FieldIssue } from '#shared/content/editor'

/**
 * Content editor client: same-origin JSON calls to `/api/editor/*`.
 * The editor session cookie is HttpOnly (never readable here); the server
 * decides access on every call. Never throws.
 */

export type EditorResult<T> = { ok: true; data: T } | { ok: false; code: EditorErrorCode; message: string; issues: FieldIssue[]; retryAfterSeconds?: number; limitBytes?: number }

export async function editorApi<T>(method: 'GET' | 'POST', operation: string, body?: unknown): Promise<EditorResult<T>> {
  try {
    const response = await fetch(`/api/editor/${operation}`, {
      method,
      credentials: 'same-origin',
      headers: method === 'POST' ? { 'content-type': 'application/json' } : {},
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {})
    })
    const json = (await response.json().catch(() => null)) as (T & Partial<EditorErrorBody>) | null
    if (response.ok && json) return { ok: true, data: json }
    const code = json?.error?.code ?? (response.status === 429 ? 'RATE_LIMITED' : response.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR')
    const retry = json?.error?.retryAfterSeconds ?? Number(response.headers.get('retry-after'))
    return {
      ok: false,
      code,
      message: json?.error?.message ?? EDITOR_ERROR_MESSAGES[code],
      issues: json?.error?.issues ?? [],
      ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: Math.ceil(retry) } : {}),
      ...(typeof json?.error?.limitBytes === 'number' ? { limitBytes: json.error.limitBytes } : {})
    }
  } catch {
    return { ok: false, code: 'NOT_READY', message: 'Server non raggiungibile: controlla la rete e riprova.', issues: [] }
  }
}

/** First issue whose path is `path` or below it (`hints[0].text` for `hints[0]`). */
export function issueFor(issues: readonly FieldIssue[], path: string): string | null {
  return issues.find((issue) => issue.path === path || issue.path.startsWith(`${path}.`) || issue.path.startsWith(`${path}[`))?.message ?? null
}

/** Issue reported exactly on `path` (not on its children). */
export function exactIssue(issues: readonly FieldIssue[], path: string): string | null {
  return issues.find((issue) => issue.path === path)?.message ?? null
}

/** `1 suggerimento`, `3 suggerimenti`. */
export function plural(count: number, singular: string, many: string): string {
  return `${count} ${count === 1 ? singular : many}`
}

/** `a, b ,c` → `['a', 'b', 'c']` (empty entries dropped). */
export function splitTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '')
}

const DATE = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'medium' })

export function formatBackupDate(iso: string, region = 'it-IT'): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : (region === 'it-IT' ? DATE : new Intl.DateTimeFormat(region, { dateStyle: 'short', timeStyle: 'medium' })).format(date)
}

/** Italian label of a change reason recorded with a backup. */
export function backupReasonLabel(reason: string, translate?: (key: string) => string): string {
  const labels: Record<string, string> = {
    'phrase:create': 'Prima di creare una frase',
    'phrase:update': 'Prima di modificare una frase',
    'phrase:delete': 'Prima di eliminare una frase',
    'wheel:create': 'Prima di creare una ruota',
    'wheel:update': 'Prima di modificare una ruota',
    'wheel:delete': 'Prima di eliminare una ruota',
    'content:import': 'Prima di un import',
    'content:restore': 'Prima di un ripristino'
  }
  if (translate && Object.hasOwn(labels, reason)) return translate('editor.' + reason.replace(':', '_'))
  return labels[reason] ?? reason
}
