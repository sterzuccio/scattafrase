import { defineEventHandler, setResponseHeader } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { MAX_BOOTSTRAP_BODY_BYTES, joinRoute, mutationPrecheck } from '../../lib/lobby/http.ts'
import { bootstrapRequest, readCappedJson, sendBootstrap, withLobby } from '../../lib/lobby/h3.ts'

/**
 * `lobby:join` bootstrap: creates the Player once and sets the Player session
 * cookie. Origin and content type are checked before the body is read, and the
 * body is read with a small cap.
 */
export default defineEventHandler(async (event) => {
  const runtime = getServerRuntime()
  if (runtime) {
    const request = bootstrapRequest(event)
    const rejected = mutationPrecheck(runtime.lobby, request)
    if (rejected) {
      setResponseHeader(event, 'connection', 'close')
      return sendBootstrap(event, request, rejected)
    }
  }
  const body = await readCappedJson(event, MAX_BOOTSTRAP_BODY_BYTES)
  return withLobby(event, (lobby, logger, request) => joinRoute(lobby, logger, request, body))
})
