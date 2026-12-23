import { z } from 'zod'
import { OFFICIAL_CATALOG_IDS, PersonalClassificationSchema } from '../../../shared/content/catalog.ts'
import {
  EDITOR_ERROR_MESSAGES,
  EditorChangesSchema,
  EditorQuerySchema,
  IMPORT_ID_PATTERN,
  ImportPartSchema,
  ImportPolicySchema,
  ImportStartSchema,
  PhraseDraftSchema,
  WheelDraftSchema,
  type EditorAccess,
  type EditorErrorBody,
  type EditorErrorCode,
  type EditorSessionResponse,
  type FieldIssue
} from '../../../shared/content/editor.ts'
import { EDITOR_ERROR_HTTP_STATUS, isEditorError, safeErrorMessage } from '../content/editor-errors.ts'
import type { ContentEditor, EditorActor } from '../content/editor-service.ts'
import type { OriginPolicy } from '../lobby/origin.ts'
import type { RateLimiter } from '../lobby/rate-limit.ts'
import type { Logger } from '../logger.ts'
import { EDITOR_SESSION_COOKIE, EDITOR_SESSION_MAX_MS, type EditorAuth } from './auth.ts'

/**
 * Content editor HTTP API: framework-free handlers used by
 * the Nitro route `server/api/editor/[...path].ts` and by the integration
 * tests. Pipeline: route → allowed origin (every method: DNS rebinding) →
 * per-IP rate limit → JSON content type → editor access (never a
 * Host/Player/Board credential) → strict Zod → service. Errors carry a stable
 * code and a user message, never content text, paths or secrets. Nothing here
 * is emitted to the Board or the Players.
 */

export type EditorRequest = {
  method: string
  /** Path below `/api/editor/` (e.g. `phrases/create`). */
  path: string
  ip: string
  host?: string | undefined
  origin?: string | undefined
  contentType?: string | undefined
  protocol: 'http' | 'https'
  editorToken?: string | undefined
}

export type EditorCookie = { name: string; value: string; maxAgeSeconds: number; secure: boolean }

export type EditorResponse = {
  status: number
  body: unknown
  setCookie?: EditorCookie
  /** Raw body (export download) with its headers. */
  raw?: { text: string; headers: Record<string, string> }
  /** Extra response headers (Retry-After, Connection). */
  headers?: Record<string, string>
}

export type EditorRuntime = {
  auth: EditorAuth
  service: ContentEditor
  limiter: RateLimiter
  originPolicy: OriginPolicy
  logger: Logger
}

export const EDITOR_BODY_LIMIT_BYTES = 64 * 1024
export const EDITOR_IMPORT_BODY_LIMIT_BYTES = 4 * 1024 * 1024
/** One part of a chunked import: 1 MiB of file bytes in base64 plus the envelope. */
export const EDITOR_IMPORT_PART_BODY_LIMIT_BYTES = 1536 * 1024

const id = z.string().min(1).max(200)
const revision = z.string().min(1).max(64)
const segment = z.string().min(1).max(64)
const confirm = z.literal(true)
const importId = z.string().regex(IMPORT_ID_PATTERN)

type Route = {
  method: 'GET' | 'POST'
  bodyLimit: number
  /** Session and login are reachable without editor access. */
  open?: boolean
  /** Destructive: `confirm: true` is required. */
  confirm?: boolean
  schema?: z.ZodType
  run(runtime: EditorRuntime, request: EditorRequest, body: never, actor: EditorActor): EditorResponse
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** `4 MB`, `64 KB`. */
export const formatLimit = (bytes: number): string => (bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.round(bytes / 1024)} KB`)

/** 429 carrying the real wait (body field and Retry-After header). */
function rateLimited(runtime: EditorRuntime, rule: 'http:editor' | 'http:editor-login', ip: string): EditorResponse {
  const seconds = Math.max(1, runtime.limiter.retryAfterSeconds(rule, ip))
  const response = errorResponse('RATE_LIMITED', `Troppe richieste: riprova tra ${plural(seconds, 'secondo', 'secondi')}.`)
  ;(response.body as EditorErrorBody).error.retryAfterSeconds = seconds
  return { ...response, headers: { 'retry-after': String(seconds) } }
}

/** 413 for a body above the limit of this operation, naming the limit; the connection is closed (the body is not read). */
export function editorTooLarge(request: EditorRequest): EditorResponse {
  const limit = editorBodyLimit(request)
  const isImport = limit === EDITOR_IMPORT_BODY_LIMIT_BYTES
  const response = isImport
    ? errorResponse('IMPORT_TOO_LARGE', `File troppo grande: il limite per un import è ${formatLimit(limit)}.`)
    : errorResponse('PAYLOAD_TOO_LARGE', `Richiesta troppo grande: il limite è ${formatLimit(limit)}.`)
  ;(response.body as EditorErrorBody).error.limitBytes = limit
  return { ...response, headers: { connection: 'close' } }
}

const ok = (body: unknown): EditorResponse => ({ status: 200, body })

function errorResponse(code: EditorErrorCode, message?: string, issues?: FieldIssue[]): EditorResponse {
  const body: EditorErrorBody = { error: { code, message: message ?? EDITOR_ERROR_MESSAGES[code] } }
  if (issues && issues.length > 0) body.error.issues = issues.slice(0, 100)
  return { status: EDITOR_ERROR_HTTP_STATUS[code], body }
}

function sessionBody(runtime: EditorRuntime, access: EditorAccess): EditorSessionResponse {
  return { access, passwordConfigured: runtime.auth.passwordConfigured }
}

const ROUTES: Record<string, Route> = {
  session: {
    method: 'GET',
    bodyLimit: 0,
    open: true,
    run: (runtime, request) => ok(sessionBody(runtime, runtime.auth.access(request.ip, request.editorToken)))
  },
  login: {
    method: 'POST',
    bodyLimit: 4 * 1024,
    open: true,
    schema: z.strictObject({ password: z.string().min(1).max(1024) }),
    run: (runtime, request, body: { password: string }) => {
      if (!runtime.auth.passwordConfigured) return errorResponse('EDITOR_LOCAL_ONLY')
      if (!runtime.limiter.consume('http:editor-login', request.ip)) return rateLimited(runtime, 'http:editor-login', request.ip)
      const token = runtime.auth.login(body.password)
      if (!token) {
        runtime.logger.warn('editor login refused', { ip: request.ip })
        return errorResponse('LOGIN_FAILED')
      }
      runtime.logger.info('editor session opened', { ip: request.ip })
      return { ...ok(sessionBody(runtime, 'unlocked')), setCookie: { name: EDITOR_SESSION_COOKIE, value: token, maxAgeSeconds: EDITOR_SESSION_MAX_MS / 1000, secure: request.protocol === 'https' } }
    }
  },
  logout: {
    method: 'POST',
    bodyLimit: 1024,
    open: true,
    schema: z.strictObject({}),
    run: (runtime, request) => {
      runtime.auth.logout(request.editorToken)
      return { ...ok(sessionBody(runtime, runtime.auth.access(request.ip, undefined))), setCookie: { name: EDITOR_SESSION_COOKIE, value: '', maxAgeSeconds: 0, secure: request.protocol === 'https' } }
    }
  },
  content: { method: 'GET', bodyLimit: 0, run: (runtime) => ok(runtime.service.view()) },
  'content/query': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: EditorQuerySchema,
    run: (runtime, _request, body: Parameters<ContentEditor['view']>[0]) => ok(runtime.service.view(body))
  },
  /** Changes since the version the page holds (after a refused stale write, an import, another tab); the whole view when unknown. */
  'content/changes': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: EditorChangesSchema,
    run: (runtime, _request, body: { since: string }) => ok(runtime.service.changes(body.since))
  },
  'phrases/create': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ language: segment, difficulty: segment, revision: revision.nullable(), phrase: PhraseDraftSchema, classification: PersonalClassificationSchema.optional() }),
    run: (runtime, _request, body: Parameters<ContentEditor['createPhrase']>[0], actor) => ok(runtime.service.createPhrase(body, actor))
  },
  'phrases/update': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ id, revision, language: segment, difficulty: segment, targetRevision: revision.nullable(), phrase: PhraseDraftSchema, classification: PersonalClassificationSchema.optional() }),
    run: (runtime, _request, body: Parameters<ContentEditor['updatePhrase']>[0], actor) => ok(runtime.service.updatePhrase(body, actor))
  },
  'phrases/delete': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    confirm: true,
    schema: z.strictObject({ id, revision, confirm }),
    run: (runtime, _request, body: { id: string; revision: string }, actor) => ok(runtime.service.deletePhrase({ id: body.id, revision: body.revision }, actor))
  },
  'phrases/restore-official': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    confirm: true,
    schema: z.strictObject({ id, revision, confirm }),
    run: (runtime, _request, body: { id: string; revision: string }, actor) => ok(runtime.service.restoreOfficial({ id: body.id, revision: body.revision }, actor))
  },
  'phrases/classify': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ id, revision, classification: PersonalClassificationSchema }),
    run: (runtime, _request, body: Parameters<ContentEditor['classifyPhrase']>[0], actor) => ok(runtime.service.classifyPhrase(body, actor))
  },
  'phrases/keep-personal': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ id, revision }),
    run: (runtime, _request, body: { id: string; revision: string }, actor) => ok(runtime.service.keepAsPersonal(body, actor))
  },
  'catalogs/toggle': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ catalog: z.enum(OFFICIAL_CATALOG_IDS), enabled: z.boolean(), revision }),
    run: (runtime, _request, body: Parameters<ContentEditor['toggleCatalog']>[0], actor) => ok(runtime.service.toggleCatalog(body, actor))
  },
  'wheels/create': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ id: segment, wheel: WheelDraftSchema }),
    run: (runtime, _request, body: Parameters<ContentEditor['createWheel']>[0], actor) => ok(runtime.service.createWheel(body, actor))
  },
  'wheels/update': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ id: segment, revision, wheel: WheelDraftSchema }),
    run: (runtime, _request, body: Parameters<ContentEditor['updateWheel']>[0], actor) => ok(runtime.service.updateWheel(body, actor))
  },
  'wheels/delete': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    confirm: true,
    schema: z.strictObject({ id: segment, revision, confirm }),
    run: (runtime, _request, body: { id: string; revision: string }, actor) => ok(runtime.service.deleteWheel({ id: body.id, revision: body.revision }, actor))
  },
  'import/preview': {
    method: 'POST',
    bodyLimit: EDITOR_IMPORT_BODY_LIMIT_BYTES,
    schema: z.strictObject({ source: z.unknown(), language: segment.optional(), difficulty: segment.optional() }),
    run: (runtime, _request, body: { source: unknown; language?: string; difficulty?: string }) => ok(runtime.service.previewImport(body))
  },
  /** Single-request commit (`source`, body ≤ 4 MiB) or chunked commit (`importId`, the content contract). */
  'import/commit': {
    method: 'POST',
    bodyLimit: EDITOR_IMPORT_BODY_LIMIT_BYTES,
    confirm: true,
    schema: z.union([
      z.strictObject({ importId, policy: ImportPolicySchema, confirm }),
      z.strictObject({ source: z.unknown(), language: segment.optional(), difficulty: segment.optional(), strategy: z.enum(['replace', 'keep']), revision, confirm })
    ]),
    run: (
      runtime,
      _request,
      body: { importId: string; policy: 'keep' | 'replace' } | { source: unknown; language?: string; difficulty?: string; strategy: 'replace' | 'keep'; revision: string },
      actor
    ) =>
      'importId' in body
        ? ok(runtime.service.importCommit({ importId: body.importId, policy: body.policy }, actor))
        : ok(runtime.service.commitImport({ source: body.source, language: body.language, difficulty: body.difficulty, strategy: body.strategy, revision: body.revision }, actor))
  },
  'import/status': { method: 'GET', bodyLimit: 0, run: (runtime) => ok(runtime.service.importStatus()) },
  'import/start': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: ImportStartSchema,
    run: (runtime, _request, body: Parameters<ContentEditor['importStart']>[0]) => ok(runtime.service.importStart(body))
  },
  'import/part': {
    method: 'POST',
    bodyLimit: EDITOR_IMPORT_PART_BODY_LIMIT_BYTES,
    schema: ImportPartSchema,
    run: (runtime, _request, body: Parameters<ContentEditor['importPart']>[0]) => ok(runtime.service.importPart(body))
  },
  'import/finish': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ importId }),
    run: (runtime, _request, body: { importId: string }) => ok(runtime.service.importFinish(body))
  },
  'import/cancel': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    schema: z.strictObject({ importId }),
    run: (runtime, _request, body: { importId: string }) => ok(runtime.service.importCancel(body))
  },
  'export/local': {
    method: 'GET',
    bodyLimit: 0,
    run: (runtime) => {
      const bundle = runtime.service.exportBundle({ localOnly: true })
      return {
        status: 200,
        body: null,
        raw: { text: bundle.body, headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="scattafrase-content-local.json"' } }
      }
    }
  },
  export: {
    method: 'GET',
    bodyLimit: 0,
    run: (runtime) => {
      const bundle = runtime.service.exportBundle()
      return {
        status: 200,
        body: null,
        raw: { text: bundle.body, headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${bundle.fileName}"` } }
      }
    }
  },
  backups: { method: 'GET', bodyLimit: 0, run: (runtime) => ok(runtime.service.listBackups()) },
  'backups/restore': {
    method: 'POST',
    bodyLimit: EDITOR_BODY_LIMIT_BYTES,
    confirm: true,
    schema: z.strictObject({ id: z.string().min(1).max(64), revision, confirm }),
    run: (runtime, _request, body: { id: string; revision: string }, actor) => ok(runtime.service.restoreBackup({ id: body.id, revision: body.revision }, actor))
  }
}

function routeOf(request: EditorRequest): Route | null {
  const route = Object.hasOwn(ROUTES, request.path) ? ROUTES[request.path] : undefined
  return route && route.method === request.method ? route : null
}

/** Body size cap for a request (0 when no body is read). */
export function editorBodyLimit(request: EditorRequest): number {
  return routeOf(request)?.bodyLimit ?? 0
}

/**
 * Checks that need no body: route, origin, rate limit, content type and
 * access. Run before reading the body; null when the request may proceed.
 */
export function editorPrecheck(runtime: EditorRuntime, request: EditorRequest): EditorResponse | null {
  const route = routeOf(request)
  if (!route) return errorResponse('INVALID_PAYLOAD', 'Operazione sconosciuta.')
  if (!runtime.originPolicy.isAllowed(request.origin, request.host)) return errorResponse('FORBIDDEN_ORIGIN')
  if (!runtime.limiter.consume('http:editor', request.ip)) return rateLimited(runtime, 'http:editor', request.ip)
  if (route.method === 'POST' && !request.contentType?.toLowerCase().startsWith('application/json')) return errorResponse('INVALID_PAYLOAD')
  if (!route.open) {
    const access = runtime.auth.access(request.ip, request.editorToken)
    if (access === 'locked') return errorResponse('EDITOR_LOCKED')
    if (access === 'local_only') return errorResponse('EDITOR_LOCAL_ONLY')
  }
  return null
}

/** Full handling (precheck included); `body` is the parsed JSON body (undefined for GET or an unreadable body). */
export function handleEditorRequest(runtime: EditorRuntime, request: EditorRequest, body: unknown): EditorResponse {
  return editorPrecheck(runtime, request) ?? runEditorRoute(runtime, request, body)
}

/** Handling after `editorPrecheck` passed (the Nitro route reads the capped body in between). */
export function runEditorRoute(runtime: EditorRuntime, request: EditorRequest, body: unknown): EditorResponse {
  const route = routeOf(request)
  if (!route) return errorResponse('INVALID_PAYLOAD', 'Operazione sconosciuta.')
  if (route.method === 'POST' && body === undefined) return errorResponse('INVALID_PAYLOAD')
  try {
    // Checked again after the (possibly slow) body read: an expired or ended session never writes.
    const access = runtime.auth.access(request.ip, request.editorToken)
    if (!route.open && access === 'locked') return errorResponse('EDITOR_LOCKED')
    if (!route.open && access === 'local_only') return errorResponse('EDITOR_LOCAL_ONLY')
    const actor: EditorActor = access === 'unlocked' ? 'session' : 'local'
    let payload: unknown = body
    if (route.method === 'POST') {
      if (route.confirm && (body === null || typeof body !== 'object' || (body as { confirm?: unknown }).confirm !== true)) return errorResponse('CONFIRMATION_REQUIRED')
      const parsed = (route.schema as z.ZodType).safeParse(body)
      if (!parsed.success) return errorResponse('INVALID_PAYLOAD')
      payload = parsed.data
    }
    return route.run(runtime, request, payload as never, actor)
  } catch (error) {
    if (isEditorError(error)) return errorResponse(error.code, error.message, error.issues)
    runtime.logger.error('editor request failed', { route: request.path, error: safeErrorMessage(error) })
    return errorResponse('INTERNAL_ERROR')
  }
}

/** The `Accept-Encoding` header accepts gzip (`gzip` or `*`, not with q=0). */
export function acceptsGzip(header: string | undefined): boolean {
  return (header ?? '').split(',').some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    if (name !== 'gzip' && name !== '*') return false
    const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='))
    return q === undefined || Number(q.slice(2)) > 0
  })
}

/** Set-Cookie header value of an editor cookie (HttpOnly, SameSite=Strict, scoped to the editor API). */
export function editorCookieHeader(cookie: EditorCookie): string {
  return `${cookie.name}=${cookie.value}; Max-Age=${cookie.maxAgeSeconds}; Path=/api/editor; HttpOnly; SameSite=Strict${cookie.secure ? '; Secure' : ''}`
}
