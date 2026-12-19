import { defineEventHandler } from 'h3'
import { hostSessionRoute } from '../../lib/lobby/http.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

/** Restores the Host view from the HttpOnly session cookie (never returns the token). */
export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => hostSessionRoute(lobby, logger, request)))
