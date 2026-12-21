import { appendResponseHeader, defineEventHandler, getCookie, getRequestHeader, getRequestIP, getRequestProtocol, getRouterParam, setResponseHeader, setResponseStatus } from 'h3'
import { EDITOR_ERROR_MESSAGES } from '../../../shared/content/editor.ts'
import { getServerRuntime } from '../../lib/context.ts'
import { EDITOR_SESSION_COOKIE } from '../../lib/editor/auth.ts'
import { editorBodyLimit, editorCookieHeader, editorPrecheck, editorTooLarge, runEditorRoute, type EditorRequest, type EditorResponse } from '../../lib/editor/http.ts'
import { readCappedJsonResult } from '../../lib/lobby/h3.ts'

/**
 * Content editor API: `/api/editor/<operation>`. Checks that need
 * no body run first (origin, rate limit, access), then a capped JSON body is
 * read and the framework-free handler runs (`server/lib/editor/http.ts`).
 */
export default defineEventHandler(async (event) => {
  // Proxy headers are not trusted: the game runs directly on the LAN.
  const request: EditorRequest = {
    method: event.method,
    path: getRouterParam(event, 'path') ?? '',
    ip: getRequestIP(event, { xForwardedFor: false }) ?? 'unknown',
    host: getRequestHeader(event, 'host'),
    origin: getRequestHeader(event, 'origin'),
    contentType: getRequestHeader(event, 'content-type'),
    protocol: getRequestProtocol(event, { xForwardedProto: false }) === 'https' ? 'https' : 'http',
    editorToken: getCookie(event, EDITOR_SESSION_COOKIE)
  }
  const runtime = getServerRuntime()
  let response: EditorResponse
  if (!runtime) {
    response = { status: 503, body: { error: { code: 'NOT_READY', message: EDITOR_ERROR_MESSAGES.NOT_READY } } }
  } else {
    const rejected = editorPrecheck(runtime.editor, request)
    if (rejected) response = rejected
    else {
      const limit = editorBodyLimit(request)
      const read = request.method === 'POST' ? await readCappedJsonResult(event, limit) : ({ status: 'ok', value: undefined } as const)
      if (read.status === 'too_large') response = editorTooLarge(request)
      else response = runEditorRoute(runtime.editor, request, read.status === 'ok' ? read.value : undefined)
    }
  }
  setResponseStatus(event, response.status)
  setResponseHeader(event, 'cache-control', 'no-store')
  setResponseHeader(event, 'x-content-type-options', 'nosniff')
  if (response.headers) for (const [name, value] of Object.entries(response.headers)) setResponseHeader(event, name, value)
  if (response.setCookie) appendResponseHeader(event, 'set-cookie', editorCookieHeader(response.setCookie))
  if (response.raw) {
    for (const [name, value] of Object.entries(response.raw.headers)) setResponseHeader(event, name, value)
    return response.raw.text
  }
  return response.body
})
