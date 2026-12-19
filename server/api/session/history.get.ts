import { defineEventHandler } from 'h3'
import { historyRoute } from '../../lib/lobby/http.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

/** Host-only summary of finished games in this session lineage. */
export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => historyRoute(lobby, logger, request)))
