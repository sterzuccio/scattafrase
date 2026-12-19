import { defineEventHandler, setResponseHeader } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { MAX_BOOTSTRAP_BODY_BYTES, transferRoute, mutationPrecheck } from '../../lib/lobby/http.ts'
import { bootstrapRequest, readCappedJson, sendBootstrap, withLobby } from '../../lib/lobby/h3.ts'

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
  return withLobby(event, (lobby, logger, request) => transferRoute(lobby, logger, request, body))
})
