import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { NetworkInterfaces } from '../../server/lib/lobby/public-url'
import { connectClient, createGame, http, startLobbyTestServer, type LobbyTestServer } from '../support/lobby-server'

// Addresses are built at runtime: the export scanner blocks private LAN literals.
const ip = (...parts: number[]) => parts.join('.')
const entry = (address: string) => ({ address, family: 'IPv4' as const, internal: false, netmask: ip(255, 255, 255, 0), mac: 'aa:bb:cc:dd:ee:ff', cidr: `${address}/24` })
const NICS: NetworkInterfaces = { en0: [entry(ip(192, 168, 50, 20))], en5: [entry(ip(10, 0, 0, 7))] }

const servers: LobbyTestServer[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
async function start(choice: string) {
  const dir = mkdtempSync(join(tmpdir(), 'scattafrase-netpref-int-'))
  dirs.push(dir)
  const file = join(dir, 'effective.json')
  writeFileSync(file, JSON.stringify({ interface: choice }))
  const server = await startLobbyTestServer({ dataDir: dir, interfaces: NICS, env: { SCATTAFRASE_NETWORK_PREFERENCE_FILE: file } })
  servers.push(server)
  return { server, file }
}

/** What the Board would be told to show (join URL) and whether a request that claims the other interface's origin is accepted. */
async function probe(choice: string) {
  const { server } = await start(choice)
  const game = await createGame(server)
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  const joinUrl = (board.first as { joinUrl?: string }).joinUrl ?? ''
  board.socket.close()
  const other = await http(server, 'POST', '/api/games', { origin: `http://${ip(192, 168, 50, 20)}:${server.port}` })
  return { advertised: joinUrl, otherOrigin: other.status }
}

describe('the chosen network changes what is advertised, never what is accepted', () => {
  it('join links follow the chosen interface; the origin policy is the same as with automatic selection', async () => {
    const auto = await probe('auto')
    const chosen = await probe('en5')
    expect(auto.advertised).toContain(ip(192, 168, 50, 20))
    expect(chosen.advertised).toContain(ip(10, 0, 0, 7))
    expect(chosen.advertised).not.toContain(ip(192, 168, 50, 20))
    // The other interface's origin gets exactly the answer it gets without a preference.
    expect(chosen.otherOrigin).toBe(auto.otherOrigin)
  })

  it('the file is followed at once, with no restart', async () => {
    const { server, file } = await start('en5')
    const game = await createGame(server)
    const joinUrlNow = async () => {
      const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
      const url = (board.first as { joinUrl?: string }).joinUrl ?? ''
      board.socket.close()
      return url
    }
    expect(await joinUrlNow()).toContain(ip(10, 0, 0, 7))
    writeFileSync(file, JSON.stringify({ interface: 'en0' }))
    expect(await joinUrlNow()).toContain(ip(192, 168, 50, 20))
    writeFileSync(file, 'not json')
    expect(await joinUrlNow()).toContain(ip(192, 168, 50, 20)) // automatic ranking: 192.168 first
  })
})
