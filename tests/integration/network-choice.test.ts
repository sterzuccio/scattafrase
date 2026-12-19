import { expect, it } from 'vitest'
import { connectClient, createGame, FAKE_INTERFACES, startLobbyTestServer } from '../support/lobby-server'
import { useTempDirs } from '../support/temp-dir'

const dirs = useTempDirs()
it('offers only local LAN options to the Host and leaves Board QR links token-free', async () => {
  const server = await startLobbyTestServer({dataDir:dirs.create(),interfaces:{
    ...FAKE_INTERFACES, wifi:[{ ...FAKE_INTERFACES.en0![0]!,address:'10.0.0.2',cidr:'10.0.0.2/24' }]
  }})
  try {
    const {hostCookie,code}=await createGame(server)
    const host=await connectClient(server,{auth:{view:'host'},cookie:hostCookie})
    const board=await connectClient(server,{auth:{view:'board',code}})
    expect(host.first).toMatchObject({lanAddresses:['192.168.50.20','10.0.0.2']})
    expect(board.first).not.toHaveProperty('lanAddresses')
    for(const frame of [board.first,host.first]) {
      const url=new URL((frame as {joinUrl:string}).joinUrl)
      expect(url.pathname).toBe('/join')
      expect([...url.searchParams]).toEqual([['code',code]])
      expect(url.hash).toBe('')
    }
  } finally { await server.close() }
})
