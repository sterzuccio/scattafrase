import { PAIR_COOKIE } from './cookies.ts'
import {
  getCookie,
  getRequestHeader,
  getRequestIP,
  getRequestProtocol,
  setCookie,
  setResponseHeader,
  setResponseStatus,
  type H3Event
} from 'h3'
import { LOBBY_ERROR_MESSAGES, type LobbyErrorBody } from '../../../shared/lobby/contract.ts'
import { getLobbyRealtime, getServerRuntime } from '../context.ts'
import { HOST_SESSION_COOKIE, PLAYER_SESSION_COOKIE, sessionCookieOptions } from './cookies.ts'
import type { BootstrapRequest, BootstrapResponse } from './http.ts'
import type { LobbyRuntime } from './runtime.ts'
import type { Logger } from '../logger.ts'

/** Adapts Nitro/h3 events to the framework-free bootstrap handlers. */

export function bootstrapRequest(event: H3Event): BootstrapRequest {
  // Proxy headers are not trusted: the game runs directly on the LAN.
  const protocol = getRequestProtocol(event, { xForwardedProto: false }) === 'https' ? 'https' : 'http'
  return {
    ip: getRequestIP(event, { xForwardedFor: false }) ?? 'unknown',
    host: getRequestHeader(event, 'host'),
    origin: getRequestHeader(event, 'origin'),
    contentType: getRequestHeader(event, 'content-type'),
    protocol,
    pairToken: getCookie(event, PAIR_COOKIE),
    hostToken: getCookie(event, HOST_SESSION_COOKIE),
    playerToken: getCookie(event, PLAYER_SESSION_COOKIE)
  }
}

export function sendBootstrap<T>(event: H3Event, request: BootstrapRequest, response: BootstrapResponse<T>): T | LobbyErrorBody {
  setResponseStatus(event, response.status)
  setResponseHeader(event, 'cache-control', 'no-store')
  if (response.setCookie) setCookie(event, response.setCookie.name, response.setCookie.value, response.setCookie.name === PAIR_COOKIE ? { ...sessionCookieOptions(request.protocol), maxAge: 120, sameSite: 'strict', path: '/api/session/transfer' } : sessionCookieOptions(request.protocol))
  if (response.changedGameId) getLobbyRealtime()?.broadcast(response.changedGameId)
  return response.body
}

/**
 * Reads a small JSON body without buffering more than `maxBytes`: a declared
 * larger Content-Length is refused unread, an oversized chunked body aborts
 * the request. Returns undefined for oversized or malformed bodies, which the
 * handlers reject as INVALID_PAYLOAD.
 */
export async function readCappedJson(event: H3Event, maxBytes: number): Promise<unknown> {
  const declared = Number(getRequestHeader(event, 'content-length') ?? '0')
  if (!Number.isFinite(declared) || declared > maxBytes) return undefined
  const request = event.node.req
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of request) {
      size += (chunk as Buffer).length
      if (size > maxBytes) {
        request.destroy()
        return undefined
      }
      chunks.push(chunk as Buffer)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    return text === '' ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
}

/** Runs a bootstrap handler, or answers 503 NOT_READY when the runtime is unavailable. */
export function withLobby<T>(
  event: H3Event,
  handle: (lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest) => BootstrapResponse<T>
): T | LobbyErrorBody {
  const request = bootstrapRequest(event)
  const runtime = getServerRuntime()
  if (!runtime) {
    return sendBootstrap(event, request, { status: 503, body: { error: { code: 'NOT_READY', message: LOBBY_ERROR_MESSAGES.NOT_READY } } })
  }
  return sendBootstrap(event, request, handle(runtime.lobby, runtime.logger.child('lobby'), request))
}
