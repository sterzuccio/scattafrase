import type { IncomingMessage } from 'node:http'
import { Server as Engine } from 'engine.io'
import { Server } from 'socket.io'
import {
  REALTIME_PROTOCOL_VERSION,
  type ClientToServerEvents,
  type ServerToClientEvents
} from '../../../shared/realtime/contract.ts'
import type { Logger } from '../logger.ts'

export type RealtimeServer = Server<ClientToServerEvents, ServerToClientEvents>

export type RealtimeTransport = {
  io: RealtimeServer
  engine: Engine
  close(): Promise<void>
}

/** Upper bound for a single realtime message; intents are small JSON envelopes. */
export const MAX_MESSAGE_BYTES = 64 * 1024

/**
 * Creates the Socket.IO transport (lifecycle only).
 *
 * The engine is created separately and bound so the same instance can be
 * served by Nitro (`server/plugins/20.realtime.ts`) or attached to a plain
 * Node HTTP server in integration tests.
 */
export function createRealtimeTransport(options: { logger: Logger }): RealtimeTransport {
  const logger = options.logger
  const engine = new Engine({ maxHttpBufferSize: MAX_MESSAGE_BYTES })
  const io: RealtimeServer = new Server({ serveClient: false, maxHttpBufferSize: MAX_MESSAGE_BYTES })
  io.bind(engine)

  io.on('connection', (socket) => {
    logger.debug('client connected', { transport: socket.conn.transport.name })
    socket.emit('system:hello', { protocol: REALTIME_PROTOCOL_VERSION })

    socket.on('system:ping', (ack) => {
      if (typeof ack !== 'function') return
      ack({ ok: true, protocol: REALTIME_PROTOCOL_VERSION })
    })

    socket.on('disconnect', (reason) => {
      logger.debug('client disconnected', { reason })
    })
  })

  let closing: Promise<void> | undefined
  return {
    io,
    engine,
    // Disconnects every client and closes the bound engine; safe to call twice.
    close: () => (closing ??= io.close())
  }
}

/** Engine internals used to hand a Nitro/crossws WebSocket over to engine.io. */
type EngineUpgradeBridge = {
  prepare(req: IncomingMessage): void
  onWebSocket(req: IncomingMessage, socket: IncomingMessage['socket'], websocket: unknown): void
}

/**
 * Hands an upgraded crossws peer to engine.io, following the Socket.IO
 * "use with Nuxt" integration. Returns false when the runtime does not expose
 * the Node request (non Node presets), so the caller can refuse the peer.
 * This path skips engine.io's handshake `verify()`: origin/auth checks for
 * realtime must be Socket.IO middlewares (`io.use`), which run for every transport.
 */
export function acceptWebSocketPeer(engine: Engine, peer: { websocket: unknown }): boolean {
  const nodeReq = (peer as { _internal?: { nodeReq?: IncomingMessage } })._internal?.nodeReq
  if (!nodeReq) return false
  const bridge = engine as unknown as EngineUpgradeBridge
  bridge.prepare(nodeReq)
  bridge.onWebSocket(nodeReq, nodeReq.socket, peer.websocket)
  return true
}
