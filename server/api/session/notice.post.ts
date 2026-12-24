import { defineEventHandler, setResponseHeader } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { upgradeNoticeRoute } from '../../lib/content/upgrade-notice-route.ts'
import { mutationPrecheck } from '../../lib/lobby/http.ts'
import { bootstrapRequest, readCappedJson, sendBootstrap, withLobby } from '../../lib/lobby/h3.ts'

/** Dismisses the information notice for good (Host session only). */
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
  const body = await readCappedJson(event, 1024)
  return withLobby(event, (lobby, logger, request) => upgradeNoticeRoute(lobby, getServerRuntime()!.notices, logger, request, { body }))
})
