import { expect, it } from 'vitest'
import { useModeHarness } from '../support/mode-harness'
import { connectClient, requestId, waitFor } from '../support/lobby-server'
import { GAME_MODES } from '../../shared/schemas/content'

// Real sockets and SQLite. Only the game clock is accelerated. Keep a bounded
// history so the instrumentation does not retain every frame in long runs.
const h = useModeHarness({ facile: [{ id: 'it-demo', text: 'Notte stellata' }] }, true)
const rounds = Number(process.env.WHEEL_TEST_ROUNDS ?? 3)
it.each(GAME_MODES)('realtime endurance · %s', async mode => {
  expect(Number.isInteger(rounds) && rounds >= 2 && rounds <= 50).toBe(true)
  const c = await h.setup()
  const plan = { mode, plannedRounds: rounds, language:'it',difficulty:'facile',tag:null,allowRepeat:true,
    ...(mode === 'timed' ? { timed: { phraseLimit: 1 } } : {}) }
  expect(await h.act(c,c.host,'game:auto-start',plan)).toMatchObject({ok:true})
  const samples: number[] = []
  const initialHeap = process.memoryUsage().heapUsed
  let peakHeap = initialHeap
  let peakTimers = 0
  let last = 0
  for (let i=0; i<rounds; i++) {
    await h.advance(c,3100)
    if (i%5 === 1) {
      h.client(c,'Anna').socket.disconnect()
      await waitFor(()=>c.server.sockets()===4)
      c.players.Anna=await connectClient(c.server,{auth:{view:'player'},cookie:c.cookies.Anna!})
      await waitFor(()=>c.server.sockets()===5)
    }
    const names = Object.keys(c.players)
    const player = h.client(c,names[i%3]!)
    const once = {requestId:requestId(),expectedRevision:h.dbRevision(c)}
    const t = performance.now()
    const result = await h.act(c,player,'solution:attempt',{answer:'notte stellata'},once)
    samples.push(performance.now()-t)
    expect(result.ok).toBe(true)
    expect(result.revision).toBeGreaterThan(last)
    expect(await h.act(c,player,'solution:attempt',{answer:'notte stellata'},once)).toEqual(result)
    last=result.revision
    expect(h.dbRevision(c)).toBe(last)
    const view=h.boardView(c)
    expect(view.round).toMatchObject({status:'ended',ordinal:i+1})
    for (const name of names) {
      const me=h.playerView(c,name).me
      expect(me.score).toBe(h.scores(c,name).score)
      expect(view.players.find(p=>p.username===name)?.score).toBe(me.score)
    }
    for (const client of [c.host,c.board,...Object.values(c.players)]) {
      expect(client.snapshots.at(-1)?.revision).toBe(last)
      client.snapshots.splice(0,client.snapshots.length-1)
    }
    expect(c.server.sockets()).toBe(5)
    peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed)
    peakTimers=Math.max(peakTimers,c.scheduler.pending().length)
    expect(c.scheduler.pending()).toHaveLength(1)
    if (i+1<rounds) await h.advance(c,6000)
  }
  let finals=0
  for (const client of [c.host,c.board,...Object.values(c.players)]) client.socket.once('game:final',()=>{ finals++ })
  c.clock.advance(6000)
  h.runDue(c)
  await waitFor(()=>finals===5)
  expect(c.scheduler.pending()).toHaveLength(0)
  for (const client of [c.host,c.board,...Object.values(c.players)]) client.socket.disconnect()
  await waitFor(()=>c.server.sockets()===0)
  samples.sort((a,b)=>a-b)
  if (process.env.WHEEL_TEST_ROUNDS) console.log(JSON.stringify({mode,rounds,initialHeap,peakHeap,
    endHeap:process.memoryUsage().heapUsed,peakIntermissionTimers:peakTimers,endSockets:c.server.sockets(),
    settleP95ms:Math.ceil(samples[Math.ceil(samples.length*.95)-1]!) }))
},120000)
