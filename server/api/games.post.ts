import { defineEventHandler } from 'h3'
import { createGameRoute } from '../lib/lobby/http.ts'
import { withLobby } from '../lib/lobby/h3.ts'

/** "CREA PARTITA": creates a lobby game and the Host session cookie. */
export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => createGameRoute(lobby, logger, request)))
