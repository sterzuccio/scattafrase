import { readyPlans } from '../../app/composables/eveningPlan'
import { setBonus } from '../support/game-fixtures'
import { expect, it } from 'vitest'
import { useModeHarness } from '../support/mode-harness'
import { http, cookiePair, connectClient, waitFor, requestId } from '../support/lobby-server'

const h = useModeHarness({ facile: [{ id: 'it-demo', text: 'Mare aperto' }] })
const base = { language: 'it', difficulty: 'facile', tag: null, plannedRounds: null, allowRepeat: false }

it.each(['timed', 'reveal_rounds'])('pauses %s across downtime with no stale timer or private data', async mode => {
  const config = mode === 'timed' ? { ...base, mode, timed: { durationSeconds: 60, phraseLimit: 1, revealSeconds: 2 } } : { ...base, mode }
  const c = await h.setup({ config })
  const start = mode === 'timed' ? await h.act(c, c.host, 'timed:start', {}) : await h.act(c, c.host, 'reveal:cycle-start', { seconds: 10 })
  expect(start.ok).toBe(true)
  await h.advance(c, 750)
  const old = c.scheduler.pending()[0]!
  const once = { requestId: requestId(), expectedRevision: start.revision }
  const pause = await h.act(c, c.host, 'game:pause', {}, once)
  expect(pause.ok).toBe(true)
  expect(await h.act(c, c.host, 'game:pause', {}, once)).toEqual(pause)
  expect(c.board.snapshots.at(-1)).toEqual({ status: 'paused', view: 'board', revision: pause.revision })
  expect(h.client(c, 'Anna').snapshots.at(-1)).toEqual({ status: 'paused', view: 'player', revision: pause.revision })
  expect((await h.act(c, h.client(c, 'Anna'), 'solution:attempt', {}, { gameId: c.game.gameId })).code).toBe('INVALID_STATE')
  expect((await h.act(c, c.host, 'round:end', {})).code).toBe('INVALID_STATE')
  c.clock.advance(70_000)
  old.callback()
  expect(h.dbRevision(c)).toBe(pause.revision)
  await h.restart(c, 80_000)
  expect(c.scheduler.pending()).toHaveLength(0)
  expect(c.board.snapshots.at(-1)).toEqual({ status: 'paused', view: 'board', revision: pause.revision })
  expect((await h.act(c, c.host, 'game:resume', {})).ok).toBe(true)
  expect((await h.act(c, c.host, 'game:resume', {})).ok).toBe(false)
  expect(h.roundRow(c).timer_ends_at_ms).toBe(c.clock.now() + (mode === 'timed' ? 59_250 : 9_250))
  expect(await h.advance(c, mode === 'timed' ? 1249 : 9249)).toBe(0)
  expect(await h.advance(c, 1)).toBe(1)
})
it.each(['flash','flash_progressive'])('does not extend a %s window or interrupt an answer', async mode => {
  const c = await h.setup({ config: { ...base, mode, flash: {} } })
  expect((await h.act(c,c.host,'flash:show',{})).ok).toBe(true)
  expect((await h.act(c,c.host,'game:pause',{})).ok).toBe(false)
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{})).ok).toBe(true)
  expect((await h.act(c,c.host,'game:pause',{})).ok).toBe(false)
})

it('binds a one-time transfer to the authorizing Host, role, seat, browser and live session', async () => {
  const c = await h.setup({ config: { ...base, mode: 'flash', flash: {} } })
  const { gameId, code, hostCookie } = c.game
  const post = (body: object, cookie = '') => http<{ pairing: string }>(c.server,'POST','/api/session/transfer',{body,cookie})
  const id = h.idOf(c,'Anna')
  setBonus(c.server.runtime.db,gameId,'Anna','shield',2)
  c.server.runtime.db.prepare('UPDATE players SET score=2000 WHERE id=?').run(id)
  await h.act(c,h.client(c,'Anna'),'solution:attempt',{})
  const begin = await post({ action:'begin', code, role:'player' })
  expect(begin.status).toBe(200)
  const { pairing } = begin.body
  const proof = cookiePair(begin.setCookie)
  const approve = { action:'approve', pairing, gameId, target:id, confirm:true }
  const claim = { action:'claim', pairing }
  expect((await post(claim,proof)).status).toBe(409)
  expect((await post(approve,c.cookies.Anna)).status).toBe(401)
  expect((await post({...approve,target:'host'},hostCookie)).status).toBe(409)
  expect((await post(approve,hostCookie)).status).toBe(200)
  expect((await post(claim)).status).toBe(409)
  const moved = await post(claim,proof)
  expect(moved.body).toEqual({role:'player'})
  expect((await post(claim,proof)).status).toBe(409)
  await waitFor(() => !h.client(c,'Anna').socket.connected)
  const reconnected = await connectClient(c.server,{auth:{view:'player'},cookie:cookiePair(moved.setCookie)})
  expect(reconnected.first).toMatchObject({me:{username:'Anna',score:2000,inventory:expect.arrayContaining([expect.objectContaining({type:'shield',quantity:2})])},round:{flash:{phase:'awaiting_judgement'}}})
  expect(JSON.stringify([c.server.logs,c.board.snapshots,c.host.snapshots,h.actions(c,'session:transfer')])).not.toContain(pairing)
})

it('expires pending Host transfers and invalidates competing approvals on claim', async () => {
  const c = await h.setup()
  const { gameId, code, hostCookie } = c.game
  const post = (body: object, cookie = '') => http<{ pairing: string }>(c.server,'POST','/api/session/transfer',{body,cookie})
  async function prepare() {
    const begin = await post({ action:'begin', code, role:'host' })
    const { pairing } = begin.body
    expect((await post({ action:'approve', pairing, gameId, target:'host', confirm:true },hostCookie)).status).toBe(200)
    return () => post({ action:'claim', pairing },cookiePair(begin.setCookie))
  }
  const path = '/api/session/plans'
  const get = (cookie: string) => http(c.server,'GET',path,{ cookie })
  const plan = JSON.parse(JSON.stringify(readyPlans()[0]))
  // The host library stores references, including mixed or unavailable sources.
  plan.rows[1].sourceKey = 'en/easy'
  plan.rows[2].additionalSources = [{language:'en', difficulty:'easy'}]
  const body = {action:'save', revision:0, plan}
  const save = (cookie: string) => http(c.server,'POST',path,{ cookie,body })
  expect((await get(c.cookies.Anna!)).status).toBe(401)
  expect((await save(c.cookies.Anna!)).status).toBe(401)
  expect((await http(c.server,'POST',path,{cookie:hostCookie,body,origin:'https://other.invalid'})).status).toBe(403)
  expect((await save(hostCookie)).body).toMatchObject({revision:1,plans:[plan]})
  expect((await save(hostCookie)).status).toBe(409)
  expect(JSON.stringify([c.board.snapshots,h.actions(c,'plan:save'),c.server.logs])).not.toContain(plan.name)
  await h.restart(c,0)
  expect((await get(hostCookie)).body).toMatchObject({revision:1,plans:[plan]})
  const late = await prepare()
  c.clock.advance(120000)
  expect((await late()).status).toBe(409)
  const a = await prepare(), b = await prepare()
  const result = await a()
  expect(result.body).toEqual({role:'host'})
  expect((await get(hostCookie)).status).toBe(401)
  const cookie = cookiePair(result.setCookie)
  expect((await get(cookie)).body).toMatchObject({revision:1,plans:[plan]})
  expect((await http(c.server,'POST',path,{cookie,body:{action:'remove',revision:1,name:plan.name}})).body).toEqual({revision:2,plans:[]})
  expect((await b()).status).toBe(409)
  await waitFor(() => !c.host.socket.connected)
  const replacement = await connectClient(c.server,{auth:{view:'host'},cookie:cookiePair(result.setCookie)})
  expect(replacement.first).toMatchObject({gameId,code})
})

it('opens only by Host decision between rounds and closes atomically on the next start', async () => {
  const c = await h.setup({ config:{ ...base, mode:'flash', flash:{} } })
  const join = (username: string) => http(c.server,'POST','/api/lobby/join',{body:{code:c.game.code,username}})
  const change = (open: boolean) => h.act(c,c.host,'game:admissions',{open})
  expect((await change(true)).ok).toBe(false)
  expect((await join('Eva')).status).toBe(409)
  await h.act(c,c.host,'round:end',{})
  expect((await join('Eva')).status).toBe(409)
  expect((await h.act(c,h.client(c,'Anna'),'game:admissions',{open:true})).code).toBe('FORBIDDEN')
  expect((await change(true)).ok).toBe(true)
  expect((await join('anna')).status).toBe(409)
  expect((await change(false)).ok).toBe(true)
  expect((await join('Eva')).status).toBe(409)
  await change(true)
  await h.restart(c)
  expect(h.hostView(c).admissions?.open).toBe(true)
  const prior = h.dbRevision(c)
  expect((await join('Eva')).status).toBe(200)
  await h.settle(c,prior+1)
  expect(h.hostView(c).players.at(-1)).toMatchObject({username:'Eva',score:0,roundScore:0})
  const next = { ...base, mode: 'flash', flash: { tiles: 3, seconds: 3, prize: 2000 }, allowRepeat: true }
  expect((await h.act(c,c.host,'round:start',next,{expectedRevision:prior})).code).toBe('STALE_REVISION')
  expect((await h.act(c,c.host,'round:start',next)).ok).toBe(true)
  expect((await join('Lia')).status).toBe(409)
  await h.act(c,c.host,'round:end',{})
  expect(h.hostView(c).admissions?.open).toBe(false)
})
