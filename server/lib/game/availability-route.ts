import type { PoolAvailability } from '../../../shared/content/catalog.ts'
import { AvailabilityRequestSchema } from '../../../shared/game/availability.ts'
import { poolFilterOf } from '../../../shared/game/pool.ts'
import type { LobbyErrorBody } from '../../../shared/lobby/contract.ts'
import { errorResponse, mutationPrecheck, type BootstrapRequest, type BootstrapResponse } from '../lobby/http.ts'
import { LobbyError, isLobbyError } from '../lobby/errors.ts'
import type { LobbyRuntime } from '../lobby/runtime.ts'
import type { Logger } from '../logger.ts'

/**
 * `POST /api/session/availability`. Host session cookie only:
 * the game is the session's own, a client cannot name another one and no
 * identity or role is read from the body. The answer holds counts, never a
 * solution or a hint. Same origin/content-type precheck and per-IP read rate
 * limit as the other Host bootstrap routes (`plansRoute`).
 */
export function availabilityRoute(lobby: LobbyRuntime, logger: Logger, request: BootstrapRequest, body: unknown): BootstrapResponse<PoolAvailability> {
  try {
    const rejected = mutationPrecheck(lobby, request)
    if (rejected) throw new LobbyError((rejected.body as LobbyErrorBody).error.code)
    if (!lobby.limiter.consume('http:read', request.ip)) throw new LobbyError('RATE_LIMITED')
    const session = lobby.service.resolveHostSession(request.hostToken)
    if (!session) throw new LobbyError('UNAUTHORIZED')
    const parsed = AvailabilityRequestSchema.safeParse(body)
    if (!parsed.success) throw new LobbyError('INVALID_PAYLOAD')
    const { audience, sources, tags, ageBand } = parsed.data
    const filter = poolFilterOf({ audience, language: '', difficulty: '', tags, ageBand })
    // `sources` is the whole selection: the helper's primary source is replaced.
    const answer = lobby.host.availability(session.gameId, { ...filter, sources })
    return { status: 200, body: answer }
  } catch (error) {
    if (isLobbyError(error)) return errorResponse(error.code, error.message)
    logger.error('availability failed', { error })
    return errorResponse('INTERNAL_ERROR')
  }
}
