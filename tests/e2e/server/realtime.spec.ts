import { test, expect } from '@playwright/test'
import { io } from 'socket.io-client'

// Handshake smoke against the Nitro-mounted transport of the production build.
for (const transport of ['websocket', 'polling'] as const) {
  test(`Socket.IO connects and disconnects over ${transport}`, async ({ baseURL }) => {
    const socket = io(baseURL as string, { transports: [transport], reconnection: false, timeout: 5000 })
    try {
      const hello = await new Promise<{ protocol: number }>((resolve, reject) => {
        socket.once('system:hello', resolve)
        socket.once('connect_error', reject)
      })
      expect(hello).toEqual({ protocol: 1 })
      expect(socket.io.engine.transport.name).toBe(transport)
      await expect(socket.timeout(3000).emitWithAck('system:ping')).resolves.toEqual({ ok: true, protocol: 1 })
    } finally {
      socket.disconnect()
    }
    expect(socket.connected).toBe(false)
  })
}

// The 64 KiB message cap must hold on the Nitro WebSocket path too, not only for polling.
for (const transport of ['websocket', 'polling'] as const) {
  test(`oversized realtime messages close the ${transport} connection`, async ({ baseURL }) => {
    const socket = io(baseURL as string, { transports: [transport], reconnection: false, timeout: 5000 })
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve())
        socket.once('connect_error', reject)
      })
      const closed = new Promise<string>((resolve) => socket.once('disconnect', resolve))
      socket.emit('oversized', 'x'.repeat(128 * 1024))
      await expect(closed).resolves.toMatch(/transport (close|error)/)
    } finally {
      socket.disconnect()
    }
  })
}
