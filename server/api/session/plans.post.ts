import { PLAN_BYTES } from '../../../shared/game/plans.ts'
import { defineEventHandler, setResponseHeader } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { plansRoute, mutationPrecheck } from '../../lib/lobby/http.ts'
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
  const body = await readCappedJson(event, PLAN_BYTES + 1024)
  return withLobby(event, (lobby, logger, request) => plansRoute(lobby, logger, request, { body }))
})
