import { defineEventHandler } from 'h3'
import { REALTIME_PATH } from '../../shared/realtime/contract.ts'
import { MAX_MESSAGE_BYTES, acceptWebSocketPeer, createRealtimeTransport } from '../lib/realtime/transport.ts'
import { getServerLogger, getServerRuntime, setLobbyRealtime } from '../lib/context.ts'
import { registerLobbyRealtime } from '../lib/realtime/lobby.ts'

/**
 * Mounts the Socket.IO transport on Nitro (polling over HTTP, WebSocket via
 * Nitro's crossws integration). Connection lifecycle, then
 * lobby middlewares (origin, rate limit, session/role) and intents. Without a
 * ready runtime (development startup failure) only transport events exist.
 */
export default defineNitroPlugin((nitroApp) => {
  const logger = getServerLogger().child('realtime')
  const transport = createRealtimeTransport({ logger })
  const runtime = getServerRuntime()
  const realtime = runtime ? registerLobbyRealtime(transport.io, { lobby: runtime.lobby, logger }) : null
  if (realtime) setLobbyRealtime(realtime)
  // Content editor: after a change the Hosts get their refreshed catalog summary (counts and tags only).
  const stopContentListener = realtime && runtime ? runtime.editor.service.onChange(() => realtime.broadcastAll()) : null

  // Nitro creates its crossws `ws` server from these h3 options after plugins
  // run. Without a cap, WebSocket frames would bypass engine.io's
  // maxHttpBufferSize (enforced only for polling) and default to 100 MiB.
  const crosswsOptions = nitroApp.h3App.websocket as unknown as { serverOptions?: Record<string, unknown> }
  crosswsOptions.serverOptions = { ...crosswsOptions.serverOptions, maxPayload: MAX_MESSAGE_BYTES }

  nitroApp.router.use(
    REALTIME_PATH,
    defineEventHandler({
      handler(event) {
        transport.engine.handleRequest(event.node.req, event.node.res)
        event._handled = true
      },
      websocket: {
        open(peer) {
          if (!acceptWebSocketPeer(transport.engine, peer)) {
            logger.error('websocket upgrade unsupported by this runtime')
            peer.close(1011, 'unsupported runtime')
          }
        }
      }
    })
  )

  nitroApp.hooks.hook('close', () => {
    stopContentListener?.()
    realtime?.close()
    return transport.close()
  })
  logger.info('realtime transport ready', { path: REALTIME_PATH })
})
