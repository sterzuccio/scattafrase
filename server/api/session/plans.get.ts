import { defineEventHandler } from 'h3'
import { plansRoute } from '../../lib/lobby/http.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => plansRoute(lobby, logger, request)))
