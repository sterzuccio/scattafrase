import { expect, it } from 'vitest'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'
import { requestId, waitFor } from '../support/lobby-server'
import { canonicalAnswer } from '../../server/lib/game/automatic'

const phrase = "L'ESTATE È QUI"
const h = useModeHarness({ facile: [{ id: 'it-demo', text: phrase }] }, true)
const config = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, plannedRounds: 1, allowRepeat: false }
async function start(mode: string, count = 1, repeat = false) {
  const c = await h.setup()
  const payload = { ...config, mode, plannedRounds: count, allowRepeat: repeat, ...(mode === 'timed' ? { timed: { phraseLimit: 1 } } : {}) }
  expect((await h.act(c, c.host, 'game:auto-start', payload))).toMatchObject({ ok: true })
  return c
}
async function finish(c: ModeCtx) {
  const finals: unknown[] = []
  for (const p of [c.host,c.board,...Object.values(c.players)]) p.socket.once('game:final', f => finals.push(f.standings))
  c.clock.advance(6000)
  h.runDue(c)
  await waitFor(() => finals.length === 5)
  expect(new Set(finals.map(v => JSON.stringify(v))).size).toBe(1)
  expect(c.scheduler.pending()).toHaveLength(0)
}

it.each(['classic','hidden_used_letters','flash','flash_progressive','reveal_rounds','timed'])('runs %s without a private Host view or spoken verdict',async mode=>{
  const c = await start(mode)
  const p = h.client(c,'Anna')
  expect(c.host.snapshots.at(-1)).toMatchObject({ status:'automatic' })
  expect(h.playerView(c,'Anna').automatic).toBe(true)
  expect((await h.act(c,c.host,'solution:judge',{verdict:'correct'})).code).toBe('FORBIDDEN')
  expect((await h.act(c,p,'game:save',{})).code).toBe('FORBIDDEN')
  expect((await h.act(c,p,'solution:attempt',{})).ok).toBe(false)
  await h.advance(c,3000)
  expect(JSON.stringify([...c.host.snapshots,...c.board.snapshots,...p.snapshots])).not.toContain(phrase)
  const once = { requestId: requestId(), expectedRevision: h.dbRevision(c) }
  const answer = 'l estate e qui!'
  const ack = await h.act(c,p,'solution:attempt',{answer},once)
  expect(ack).toMatchObject({ ok:true })
  expect(await h.act(c,p,'solution:attempt',{answer},once)).toEqual(ack)
  expect(h.roundRow(c).status).toBe('ended')
  expect(JSON.stringify([c.host.snapshots,p.snapshots,c.board.snapshots,c.server.logs,c.server.runtime.db.prepare('SELECT * FROM actions').all()])).not.toContain(answer)
  await finish(c)
})
it('saves and restores the pending cue and preserves the remaining pause across restart',async()=>{
  const c=await start('timed')
  await h.advance(c,1000)
  expect((await h.act(c,c.host,'game:pause',{})).ok).toBe(true)
  expect((await h.act(c,c.host,'game:save',{})).ok).toBe(true)
  const savedAt=c.clock.now()
  await h.restart(c,60000)
  expect(c.host.snapshots.at(-1)).toMatchObject({paused:true,savedAt})
  expect((await h.act(c,c.host,'game:resume',{})).ok).toBe(true)
  expect(await h.advance(c,1999)).toBe(0)
  expect(await h.advance(c,1)).toBe(1)
  expect(h.roundRow(c).timed_phase).toBe('running')
})
it('rejects empty or wrong-seat answers, changes turn on a miss and exhausts the pool cleanly',async()=>{
  const c=await start('classic',2)
  expect(canonicalAnswer("È più d'un test 3")).toBe('EPIUDUNTEST3')
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:'!!'})).ok).toBe(false)
  expect((await h.act(c,h.client(c,'Bruno'),'solution:attempt',{answer:phrase})).ok).toBe(false)
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:'errata'})).ok).toBe(true)
  expect((await h.act(c,h.client(c,'Bruno'),'solution:attempt',{answer:phrase})).ok).toBe(true)
  await finish(c)
})
it('does not accept a typed verdict during a manual game',async()=>{
  const c=await h.setup({config})
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:phrase})).code).toBe('INVALID_PAYLOAD')
})

it('waits for the last flash and then ends an unanswered round without a winner', async () => {
  const c = await start('flash')
  for (let count = 1; count <= 3; count++) {
    await h.advance(c, count === 1 ? 2500 : 15000)
    expect(h.boardView(c).round?.flash?.count).toBe(count)
    await h.advance(c,3000)
  }
  await h.advance(c,15000)
  expect(h.boardView(c).round).toMatchObject({ status: 'ended', winner: null })
  await finish(c)
})

it('passes an offline seat after 30 seconds only when another active player is online', async () => {
  const c=await start('classic')
  h.client(c,'Anna').socket.disconnect()
  await waitFor(()=>c.scheduler.pending().length===1)
  await h.advance(c,29999)
  expect(h.boardView(c).round?.currentTurn).toBe('Anna')
  await h.advance(c,1)
  expect(h.boardView(c).round?.currentTurn).toBe('Bruno')
})

it('rolls back both automatic actions if the verdict cannot commit', async () => {
  const c=await start('classic')
  const rev=h.dbRevision(c)
  c.server.runtime.db.exec("CREATE TRIGGER fail_verdict BEFORE UPDATE OF status ON rounds WHEN NEW.status='ended' BEGIN SELECT RAISE(ABORT,'test'); END")
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:phrase})).ok).toBe(false)
  expect(h.dbRevision(c)).toBe(rev)
  expect(h.actions(c,'solution:attempt')).toHaveLength(0)
  expect(h.playerView(c,'Anna').actions.solve.allowed).toBe(true)
  expect(JSON.stringify(c.server.logs)).not.toContain(phrase)
})

it('validates future rows before starting and plays the exact order across restart', async () => {
  const c = await h.setup()
  const run = (sequence: object[]) => h.act(c,c.host,'game:auto-start',{ sequence })
  const before = h.dbRevision(c)
  expect((await run([config,config])).code).toBe('PHRASES_EXHAUSTED')
  expect((await run([config,{ ...config,difficulty:'missing' }])).ok).toBe(false)
  expect((await run(Array(51).fill(config))).ok).toBe(false)
  expect(h.dbRevision(c)).toBe(before)
  expect((await run([config,{ ...config,mode:'flash',allowRepeat:true }])).ok).toBe(true)
  await h.advance(c,3000)
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:phrase})).ok).toBe(true)
  await h.restart(c,0)
  await h.advance(c,6000)
  expect(h.roundRow(c)).toMatchObject({mode_id:'flash',ordinal:2})
  await h.advance(c,3000)
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:phrase})).ok).toBe(true)
  await finish(c)
})
