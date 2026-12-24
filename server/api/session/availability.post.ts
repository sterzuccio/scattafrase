import { AVAILABILITY_REQUEST_BYTES } from '../../../shared/game/availability.ts'
import { defineEventHandler, setResponseHeader } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { mutationPrecheck } from '../../lib/lobby/http.ts'
import { availabilityRoute } from '../../lib/game/availability-route.ts'
import { bootstrapRequest, readCappedJson, sendBootstrap, withLobby } from '../../lib/lobby/h3.ts'

/** Host-only pool counts for the round and plan setup (never solutions or hints). */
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
  const body = await readCappedJson(event, AVAILABILITY_REQUEST_BYTES)
  return withLobby(event, (lobby, logger, request) => availabilityRoute(lobby, logger, request, body))
})
