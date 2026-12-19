import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { io as connect, type Socket } from 'socket.io-client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  REALTIME_PATH,
  REALTIME_PROTOCOL_VERSION,
  type ClientToServerEvents,
  type ServerToClientEvents
} from '../../shared/realtime/contract'
import { createLogger } from '../../server/lib/logger'
import { MAX_MESSAGE_BYTES, createRealtimeTransport, type RealtimeTransport } from '../../server/lib/realtime/transport'

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>

let httpServer: HttpServer
let transport: RealtimeTransport
let url: string
const clients: ClientSocket[] = []

beforeEach(async () => {
  httpServer = createServer()
  transport = createRealtimeTransport({ logger: createLogger({ sink: () => {} }) })
  transport.engine.attach(httpServer, { path: REALTIME_PATH })
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`
})

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect()
  await transport.close()
  httpServer.closeAllConnections()
  await new Promise<void>((resolve) => httpServer.close(() => resolve()))
})

function client(transports: Array<'websocket' | 'polling'>): ClientSocket {
  const socket: ClientSocket = connect(url, { path: REALTIME_PATH, transports, reconnection: false, timeout: 3000 })
  clients.push(socket)
  return socket
}

async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('Socket.IO transport foundation', () => {
  it.each([['websocket'], ['polling']] as const)('connects over %s, greets and acknowledges a ping', async (transportName) => {
    const socket = client([transportName])
    const hello = await new Promise<{ protocol: number }>((resolve, reject) => {
      socket.once('system:hello', resolve)
      socket.once('connect_error', reject)
    })
    expect(hello).toEqual({ protocol: REALTIME_PROTOCOL_VERSION })
    expect(socket.io.engine.transport.name).toBe(transportName)
    await expect(socket.timeout(2000).emitWithAck('system:ping')).resolves.toEqual({ ok: true, protocol: REALTIME_PROTOCOL_VERSION })
  })

  it('tracks connect and disconnect lifecycle on the server', async () => {
    const socket = client(['websocket'])
    await new Promise((resolve) => socket.once('connect', () => resolve(undefined)))
    await waitFor(() => transport.io.engine.clientsCount === 1)
    socket.disconnect()
    await waitFor(() => transport.io.engine.clientsCount === 0)
    expect(transport.io.sockets.sockets.size).toBe(0)
  })

  it('disconnects clients when the transport closes (idempotent)', async () => {
    const socket = client(['websocket'])
    await new Promise((resolve) => socket.once('connect', () => resolve(undefined)))
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve))
    await transport.close()
    await transport.close()
    expect(await disconnected).toMatch(/disconnect|transport close/)
  })

  it('ignores a ping without acknowledgement callback', async () => {
    const socket = client(['websocket'])
    await new Promise((resolve) => socket.once('connect', () => resolve(undefined)))
    const untyped = socket as unknown as { emit(event: string): void }
    untyped.emit('system:ping')
    await expect(socket.timeout(2000).emitWithAck('system:ping')).resolves.toMatchObject({ ok: true })
  })

  it.each([['websocket'], ['polling']] as const)('closes the %s connection on messages above the cap', async (transportName) => {
    const socket = client([transportName])
    await new Promise((resolve) => socket.once('connect', () => resolve(undefined)))
    const closed = new Promise<string>((resolve) => socket.once('disconnect', resolve))
    const untyped = socket as unknown as { emit(event: string, payload: string): void }
    untyped.emit('oversized', 'x'.repeat(MAX_MESSAGE_BYTES * 2))
    await expect(closed).resolves.toMatch(/transport (close|error)/)
  })
})
