import { UpgradeNoticeDismissSchema, type UpgradeNoticeResponse } from '../../../shared/content/notices.ts'
import type { LobbyErrorBody } from '../../../shared/lobby/contract.ts'
import type { Logger } from '../logger.ts'
import { errorResponse, mutationPrecheck, type BootstrapRequest, type BootstrapResponse } from '../lobby/http.ts'
import type { LobbyRuntime } from '../lobby/runtime.ts'
import type { UpgradeNotices } from './upgrade-notice.ts'

/**
 * `GET/POST /api/session/notice`: the pending information notice, for a valid
 * Host session only (no session: 401, nothing revealed). POST `{ id }`
 * dismisses it for good. Read rate limit of the lobby; mutations also need an
 * allowed origin and a JSON body.
 */
export function upgradeNoticeRoute(lobby: LobbyRuntime, notices: UpgradeNotices, logger: Logger, request: BootstrapRequest, mutation?: { body: unknown }): BootstrapResponse<UpgradeNoticeResponse> {
  try {
    if (mutation) {
      const rejected = mutationPrecheck(lobby, request)
      if (rejected) return errorResponse((rejected.body as LobbyErrorBody).error.code)
    }
    if (!lobby.limiter.consume('http:read', request.ip)) return errorResponse('RATE_LIMITED')
    if (!lobby.service.resolveHostSession(request.hostToken)) return errorResponse('UNAUTHORIZED')
    if (!mutation) return { status: 200, body: notices.current() }
    const parsed = UpgradeNoticeDismissSchema.safeParse(mutation.body)
    if (!parsed.success) return errorResponse('INVALID_PAYLOAD')
    return { status: 200, body: notices.dismiss(parsed.data.id) }
  } catch (error) {
    logger.error('notice route failed', { error: error instanceof Error ? error.message : String(error) })
    return errorResponse('INTERNAL_ERROR')
  }
}
