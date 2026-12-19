import { expect, it } from 'vitest'
import { useModeHarness } from '../support/mode-harness'
import { canonicalAnswer } from '../../server/lib/game/automatic'
import { normalizeSpecial } from '../../shared/game/languages'
import { indexesOfBase } from '../../shared/game/phrase'

const h = useModeHarness({
  facile: [{ id:'it-one', text:'Il cielo è blu' }, { id:'it-two',text:'Sale e pepe' }],
  'en/easy': [{ id:'en-one',text:'After the summer rain' }]
},true)
const mixed = { language:'it', difficulty:'facile', additionalSources:[{language:'en',difficulty:'easy'}], tag:null, allowRepeat:false, plannedRounds:null }
it.each(['classic','hidden_used_letters','reveal_rounds','flash','flash_progressive'])('selects both languages in consecutive %s rounds', async mode => {
  const config = { ...mixed,mode }
  const c = await h.setup({config})
  const first = h.boardView(c).round!.language
  expect(h.playerView(c,'Anna').round?.language).toBe(first)
  expect((await h.act(c,c.host,'round:end',{})).ok).toBe(true)
  expect((await h.act(c,c.host,'round:start',config)).ok).toBe(true)
  expect([first,h.boardView(c).round!.language].sort()).toEqual(['en','it'])
})
it('hides the language until the clock starts and draws distinct Timed phrases across a restart', async () => {
  const c = await h.setup({config:{...mixed,mode:'timed',timed:{phraseLimit:3}}})
  expect(h.boardView(c).round).not.toHaveProperty('language')
  expect(h.playerView(c,'Anna').round).not.toHaveProperty('language')
  expect((await h.act(c,c.host,'timed:start',{})).ok).toBe(true)
  const first = h.boardView(c).round!.language
  await h.restart(c,0)
  expect(h.boardView(c).round?.language).toBe(first)
  expect((await h.act(c,c.host,'timed:skip',{})).ok).toBe(true)
  expect([first,h.boardView(c).round!.language].sort()).toEqual(['en','it'])
  expect((await h.act(c,c.host,'timed:skip',{})).ok).toBe(true)
  expect(h.boardView(c).round!.language).toBe('it')
})
it('rejects duplicate or absent languages without starting',async()=>{
  const c=await h.setup()
  for (const language of ['it','de']) {
    expect((await h.act(c,c.host,'game:auto-start',{...mixed,mode:'classic',additionalSources:[{language,difficulty:'facile'}]})).ok).toBe(false)
  }
  expect((await h.act(c,c.host,'game:auto-start',{...mixed,mode:'classic',language:'en',difficulty:'easy',additionalSources:[]})).ok).toBe(true)
  expect(h.boardView(c).round?.language).toBe('en')
  expect((await h.act(c,h.client(c,'Anna'),'solution:attempt',{answer:'after the summer rain!'})).ok).toBe(true)
  expect(h.roundRow(c).status).toBe('ended')
})
it.each([[0.32,'en'],[0.34,'it'],[0.98,'it']] as const)('weights one EN vs two IT tickets at %s', async (value, expected) => {
  const c = await h.setup({config:{...mixed,mode:'classic'},random:[value]})
  expect(h.boardView(c).round?.language).toBe(expected)
})
it('matches normalized answers according to the active phrase only',()=>{
  expect(canonicalAnswer('año','es')).not.toBe(canonicalAnswer('ano','es'))
  expect(canonicalAnswer('an\u0303o','es')).toBe('AÑO')
  expect(canonicalAnswer('Straße äußere','de')).toBe('STRAẞEÄUẞERE')
  expect(canonicalAnswer('Cœur à cœur','fr')).toBe('CŒURACŒUR')
  expect(normalizeSpecial('Œuf Æ','fr')).toBe('Œuf Æ')
  expect(indexesOfBase('ÖL ODER ÖFEN','O','de')).toEqual([3])
})
