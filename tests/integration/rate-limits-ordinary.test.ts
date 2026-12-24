import { afterEach, describe, expect, it } from 'vitest'
import type { HostLobbySnapshot } from '../../shared/lobby/contract'
import { useTempDirs } from '../support/temp-dir'
import { connectClient, connectError, createGame, http, joinGame, lastSnapshot, startLobbyTestServer, waitFor, type LobbyTestServer } from '../support/lobby-server'

// The ORDINARY production limits (no SCATTAFRASE_RATE_LIMIT_SCALE, no override) must let a real
// party play when every device reaches the server from ONE address, as behind Docker Desktop's NAT, a reverse proxy
// or a guest network; and must still stop a flood.
const temp = useTempDirs()
const servers: LobbyTestServer[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})
async function start(): Promise<LobbyTestServer> {
  const server = await startLobbyTestServer({ dataDir: temp.create() })
  servers.push(server)
  return server
}

describe('ordinary rate limits with every client behind one address (NAT)', () => {
  it('Board, Host and 12 players join and reconnect twice from one IP without RATE_LIMITED', async () => {
    const server = await start()
    const game = await createGame(server)
    const connect = async () => {
      const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
      const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
      const players = []
      for (const cookie of cookies) players.push(await connectClient(server, { auth: { view: 'player' }, cookie }))
      return [host, board, ...players]
    }
    const cookies: string[] = []
    for (let index = 1; index <= 12; index += 1) cookies.push((await joinGame(server, game.code, `Giocatore${index}`)).playerCookie)
    let clients = await connect()
    for (let round = 0; round < 2; round += 1) {
      for (const client of clients) client.socket.disconnect()
      clients = await connect()
    }
    const host = clients[0]
    await waitFor(() => {
      const snapshot = lastSnapshot<HostLobbySnapshot>(host!.snapshots)
      return snapshot.players.length === 12 && snapshot.players.every((player) => player.connected)
    })
    for (const client of clients) client.socket.disconnect()
  })

  it('the content editor answers a normal editing session (100 requests) from one IP', async () => {
    const server = await start()
    for (let index = 0; index < 100; index += 1) {
      const path = index % 2 ? '/api/editor/content' : '/api/editor/session'
      expect((await http(server, 'GET', path)).status).toBe(200)
    }
  })

  it('still stops a handshake flood at the ordinary capacity (60)', async () => {
    const server = await start()
    const game = await createGame(server)
    const { playerCookie } = await joinGame(server, game.code, 'Mario')
    const open = []
    for (let index = 0; index < 60; index += 1) open.push(await connectClient(server, { auth: { view: 'player' }, cookie: playerCookie }))
    // A short burst refills about 2 tokens per second: allow for the time the 60 handshakes took.
    let refused = ''
    for (let index = 0; index < 20 && !refused; index += 1) refused = (await connectError(server, { auth: { view: 'player' }, cookie: playerCookie })) ?? ''
    expect(refused).toBe('RATE_LIMITED')
    for (const client of open) client.socket.disconnect()
  })
})
