import { defineEventHandler } from 'h3'
import { playerSessionRoute } from '../../lib/lobby/http.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

/** Restores the Player view from the HttpOnly session cookie (never returns the token). */
export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => playerSessionRoute(lobby, logger, request)))
