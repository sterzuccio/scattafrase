import { describe, expect, it } from 'vitest'
import { readyPlans, withPlanSources, planAvailability, asRound, readPlanFile, EveningPlanSchema, planProblem, readPreset } from '../../app/composables/eveningPlan'
import type { HostCatalog } from '../../shared/game/contract'
import example from '../../examples/presets/serata_classica.json'

const catalog: HostCatalog = {
  origin: 'examples',
  sources: [{ language: 'it', difficulty: 'facile', total: 2, unusedInGame: 1, tags: [], countsByTag: {} }],
  audiences: Object.fromEntries(['classic', 'junior', 'family', 'custom'].map(a => [a, { available: a === 'classic', total: 0, unusedInGame: 0, languages: [], ageBands: [], tags: [] }])) as unknown as HostCatalog['audiences'],
  wheels: [{ id: 'standard', name: 'Ruota', sectors: 24, bonusTypes: [], defaultActiveBonusTypes: [] }]
}
describe('evening plan', () => {
  it('previews the legacy example without silently substituting missing references', () => {
    const plan = readPreset(example)
    expect(plan.rows.map(r => r.sourceKey)).toEqual(['it/facile','it/media','it/media','it/difficile'])
    const first = plan.rows[0]!
    expect(planProblem(first, catalog)).toBe('')
    expect(planProblem(plan.rows[1]!, catalog)).toMatch(/assente/)
    expect(planProblem({ ...first, tag: 'missing' }, catalog)).toMatch(/Categoria/)
    expect(planProblem({ ...first, wheelId: 'old' }, catalog)).toMatch(/Ruota/)
    expect(planProblem({ ...first, activeBonuses: ['joker'] }, catalog)).toMatch(/Bonus/)
    expect(planProblem({ ...first, mode: 'timed', timeModes: { ...first.timeModes, timedPhraseLimit: '0' } }, catalog)).not.toBe('')
  })
  it('limits saved plans without accepting arbitrary payload fields', () => {
    const plan = readPreset(example)
    const validate = (n: number) => EveningPlanSchema.safeParse({ ...plan, rows: Array(n).fill(plan.rows[0]) }).success
    expect([0,1,50,51].map(validate)).toEqual([false,true,true,false])
    expect(EveningPlanSchema.safeParse({ ...plan, token: 'unknown' }).success).toBe(false)
    expect(() => readPreset({ ...example, rounds: [] })).toThrow()
  })
})

it('round trips the six editable templates with all runtime options', () => {
  const plans = readyPlans()
  expect(plans.map(p => p.rows.length)).toEqual([5,10,8,10,15,12])
  expect(plans[2]!.rows.every(r => r.sourceKey === 'it/facile')).toBe(true)
  expect(plans[3]!.rows.every(r => r.sourceKey === 'it/difficile')).toBe(true)
  for (const plan of plans) {
    const data = { format: 'scattafrase-plan', version: 1, plan }
    expect(readPlanFile(JSON.parse(JSON.stringify(data)))).toEqual(plan)
    expect(() => readPlanFile({ ...data, version: 2 })).toThrow()
    for (const row of plan.rows) expect(asRound(row,false).mode).toBe(row.mode)
  }
})

it('applies shared sources to all six templates, retaining independent row overrides and file v1', () => {
  const catalog2 = { ...catalog, sources: [...catalog.sources, { language:'en',difficulty:'easy',total:7,unusedInGame:6,tags:[],countsByTag:{} }] }
  for (const original of readyPlans()) {
    const plan = withPlanSources(original, {sourceKey:'en/easy',additionalSources:[{language:'it',difficulty:'facile'}]})
    expect(plan.rows.every(row => !planProblem(row,catalog2))).toBe(true)
    plan.rows[0]!.additionalSources = []
    expect(planAvailability(plan.rows[1]!,catalog2)).toEqual([{key:'en/easy',total:7,unused:6},{key:'it/facile',total:2,unused:1}])
    const parsed = readPlanFile(JSON.parse(JSON.stringify({format:'scattafrase-plan',version:1,plan})))
    expect(parsed.rows.map(row => asRound(row,false))).toEqual(plan.rows.map(row => asRound(row,false)))
    expect(planProblem(plan.rows[0]!,catalog)).toContain('assente')
  }
})
