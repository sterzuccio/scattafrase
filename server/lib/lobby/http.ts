import { PlanChangeSchema, type PlanLibrary } from '../../../shared/game/plans.ts'
import { transferBody } from './transfers.ts'
import { PAIR_COOKIE } from './cookies.ts'
import {
  JoinRequestSchema,
  LOBBY_ERROR_MESSAGES,
  type CreateGameResponse,
  type HostSessionResponse,
  type JoinResponse,
  type LobbyErrorBody,
  type LobbyErrorCode,
  type LobbyLookupResponse,
  type PlayerSessionResponse
} from '../../../shared/lobby/contract.ts'
import type { Logger } from '../logger.ts'
import { HOST_SESSION_COOKIE, PLAYER_SESSION_COOKIE } from './cookies.ts'
import { LOBBY_ERROR_HTTP_STATUS, LobbyError, isLobbyError } from './errors.ts'
import type { LobbyRuntime } from './runtime.ts'

/**
 * HTTP bootstrap operations that precede a realtime session: create game
 * (sets the Host cookie), lobby lookup, join (sets the Player cookie) and
 * session restore. Framework-free so the same code is exercised by tests and
 * by the Nitro routes in `server/api/`; business rules live in the service.
 */

export type BootstrapRequest = {
  ip: string
  host?: string | undefined
  origin?: string | undefined
  contentType?: string | undefined
  protocol: 'http' | 'https'
  hostToken?: string | undefined
  playerToken?: string | undefined
  pairToken?: string | undefined
}

export type BootstrapResponse<T> = {
  status: number
  body: T | LobbyErrorBody
  setCookie?: { name: string; value: string }
  /** Game whose connected clients must receive a fresh snapshot. */
  changedGameId?: string
}

export function errorResponse(code: LobbyErrorCode, message?: string): BootstrapResponse<never> {
  return { status: LOBBY_ERROR_HTTP_STATUS[code], body: { error: { code, message: message ?? LOBBY_ERROR_MESSAGES[code] } } }
}

function run<T>(logger: Logger, work: () => BootstrapResponse<T>): BootstrapResponse<T> {
  try {
    return work()
  } catch (error) {
    if (isLobbyError(error)) return errorResponse(error.code, error.message)
    logger.error('lobby bootstrap failed', { error })
    return errorResponse('INTERNAL_ERROR')
  }
}

/** Largest accepted JSON body for bootstrap POSTs (a join body is ~100 bytes). */
export const MAX_BOOTSTRAP_BODY_BYTES = 4 * 1024

/**
 * Side-effect-free checks for state-changing calls (allowed origin, JSON
 * content type). Routes run it before reading any request body.
 */
export function mutationPrecheck(lobby: LobbyRuntime, request: BootstrapRequest): BootstrapResponse<never> | null {
  if (!lobby.originPolicy.isAllowed(request.origin, request.host)) return errorResponse('FORBIDDEN_ORIGIN')
  if (!request.contentType?.toLowerCase().startsWith('application/json')) return errorResponse('INVALID_PAYLOAD')
  return null
}

/** State-changing calls: precheck, then per-IP rate limit. */
function guardMutation(lobby: LobbyRuntime, request: BootstrapRequest, rule: 'http:create-game' | 'http:join' | 'http:transfer'): void {
  const rejected = mutationPrecheck(lobby, request)
  if (rejected) throw new LobbyError((rejected.body as LobbyErrorBody).error.code)
  if (!lobby.limiter.consume(rule, request.ip)) throw new LobbyError('RATE_LIMITED')
}

function guardRead(lobby: LobbyRuntime, request: BootstrapRequest): void {
  if (!lobby.limiter.consume('http:read', request.ip)) throw new LobbyError('RATE_LIMITED')
}

export function createGameRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest): BootstrapResponse<CreateGameResponse> {
  return run(logger, () => {
    guardMutation(lobby, request, 'http:create-game')
    const result = lobby.service.createGame({ existingHostToken: request.hostToken })
    const response: BootstrapResponse<CreateGameResponse> = {
      status: result.reused ? 200 : 201,
      body: { gameId: result.gameId, code: result.code }
    }
    if (result.hostToken) response.setCookie = { name: HOST_SESSION_COOKIE, value: result.hostToken }
    return response
  })
}

export function historyRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest) {
  return run<{ games: import('../../../shared/lobby/contract.ts').FinishedGame[] }>(logger, () => {
    guardRead(lobby, request)
    const session = lobby.service.resolveHostSession(request.hostToken)
    if (!session) throw new LobbyError('UNAUTHORIZED')
    return { status: 200, body: { games: lobby.service.history(session.gameId) } }
  })
}

export function hostSessionRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest): BootstrapResponse<HostSessionResponse> {
  return run<HostSessionResponse>(logger, () => {
    guardRead(lobby, request)
    const session = lobby.service.resolveHostSession(request.hostToken)
    if (!session) return { status: 200, body: { game: null } }
    const { game } = lobby.service.loadLobby(session.gameId)
    return { status: 200, body: { game: { gameId: game.id, code: game.code } } }
  })
}

export function lobbyLookupRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest, code: unknown): BootstrapResponse<LobbyLookupResponse> {
  return run(logger, () => {
    guardRead(lobby, request)
    return { status: 200, body: { code: lobby.service.findOpenGameByCode(code).code } }
  })
}

export function joinRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest, body: unknown): BootstrapResponse<JoinResponse> {
  return run(logger, () => {
    guardMutation(lobby, request, 'http:join')
    const parsed = JoinRequestSchema.safeParse(body)
    if (!parsed.success) throw new LobbyError('INVALID_PAYLOAD')
    const result = lobby.service.joinGame({ ...parsed.data, existingPlayerToken: request.playerToken })
    const response: BootstrapResponse<JoinResponse> = {
      status: 200,
      body: { gameId: result.gameId, code: result.code, rejoined: result.rejoined },
      changedGameId: result.gameId
    }
    if (result.playerToken) response.setCookie = { name: PLAYER_SESSION_COOKIE, value: result.playerToken }
    return response
  })
}

export function playerSessionRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest): BootstrapResponse<PlayerSessionResponse> {
  return run<PlayerSessionResponse>(logger, () => {
    guardRead(lobby, request)
    const session = lobby.service.resolvePlayerSession(request.playerToken)
    if (!session) return { status: 200, body: { session: null } }
    const { game } = lobby.service.loadLobby(session.gameId)
    return { status: 200, body: { session: { gameId: game.id, code: game.code, status: session.status } } }
  })
}

export function transferRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest, body: unknown): BootstrapResponse<{ pairing?: string; role?: string; approved?: boolean }> {
  return run<{ pairing?: string; role?: string; approved?: boolean }>(logger, () => {
    guardMutation(lobby, request, 'http:transfer')
    const parsed = transferBody.safeParse(body)
    if (!parsed.success) throw new LobbyError('INVALID_PAYLOAD')
    const data = parsed.data
    if (data.action === 'begin') {
      const game = lobby.service.findOpenGameByCode(data.code)
      const { proof, pairing } = lobby.transfers.begin(game.id, data.role, request.pairToken)
      return { status: 200, body: { pairing }, setCookie: { name: PAIR_COOKIE, value: proof } }
    }
    if (data.action === 'approve') {
      lobby.transfers.approve(lobby.service, request.hostToken, data.gameId, data.pairing, data.target)
      return { status: 200, body: { approved: true } }
    }
    const result = lobby.transfers.claim(data.pairing, request.pairToken)
    return { status: 200, changedGameId: result.gameId, body: { role: result.role },
      setCookie: { name: result.role === 'host' ? HOST_SESSION_COOKIE : PLAYER_SESSION_COOKIE, value: result.token } }
  })
}

export function plansRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest, mutation?: { body: unknown }) {
  return run<PlanLibrary>(logger, () => {
    if (mutation) {
      const rejected = mutationPrecheck(lobby, request)
      if (rejected) throw new LobbyError((rejected.body as LobbyErrorBody).error.code)
    }
    guardRead(lobby, request)
    const session = lobby.service.resolveHostSession(request.hostToken)
    if (!session) throw new LobbyError('UNAUTHORIZED')
    if (!mutation) return { status: 200, body: lobby.service.plans(session.gameId) }
    const change = PlanChangeSchema.safeParse(mutation.body)
    if (!change.success) throw new LobbyError('INVALID_PAYLOAD')
    return { status: 200, body: lobby.service.changePlan(session.gameId, change.data) }
  })
}
