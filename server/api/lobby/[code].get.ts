import { defineEventHandler, getRouterParam } from 'h3'
import { lobbyLookupRoute } from '../../lib/lobby/http.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

/** Checks that a public lobby code belongs to an open game. */
export default defineEventHandler((event) =>
  withLobby(event, (lobby, logger, request) => lobbyLookupRoute(lobby, logger, request, getRouterParam(event, 'code')))
)
