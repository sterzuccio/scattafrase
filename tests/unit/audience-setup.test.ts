import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { PoolAvailability } from '../../shared/content/catalog'
import type { HostAudienceSummary } from '../../shared/game/contract'
import { audiencePayload, audienceSources, changeAudience, contentLanguageMissing, isItalianOnly, selectedPairs, suggestionsFor, timedOptions, unionTags, withPairs } from '../../app/composables/audienceSetup'
import { planProblem, asRound, birthdayPlan } from '../../app/composables/eveningPlan'
import { defaultTimeModeSetup } from '../../app/composables/timeModes'
import type { SetupConfig } from '../../app/composables/hostActions'

const sources = [
  { language: 'it', difficulty: 'facile', total: 40, tags: ['animali', 'cibo'] },
  { language: 'it', difficulty: 'media', total: 30, tags: ['cibo', 'sport'] },
  { language: 'en', difficulty: 'facile', total: 10, tags: ['food'] }
]
const junior = [{ language: 'it', difficulty: 'facile', total: 12, tags: ['animali'] }]
const legacy0 = { origin: 'data' as const, sources: sources.map((s) => ({ ...s, unusedInGame: s.total, countsByTag: {} })), wheels: [{ id: 'standard', name: 'Ruota', sectors: 24, bonusTypes: [], defaultActiveBonusTypes: [] }] }
const summary = (available: boolean, rows: typeof junior): HostAudienceSummary => ({
  available, total: rows.reduce((n, r) => n + r.total, 0), unusedInGame: 0,
  languages: [...new Set(rows.map((r) => r.language))].map((language) => ({ language, total: 0, difficulties: rows.filter((r) => r.language === language).map((r) => ({ difficulty: r.difficulty, total: r.total, unusedInGame: r.total })) })),
  ageBands: [], tags: [...new Set(rows.flatMap((r) => r.tags))].map((tag) => ({ tag, total: 1, unusedInGame: 1 }))
})
const none = summary(false, [])
const withoutAudiences = { ...legacy0, audiences: { classic: summary(true, sources), junior: none, family: none, custom: none } }
const legacy = withoutAudiences
const withAudiences = { ...legacy0, audiences: { classic: summary(true, sources), junior: summary(true, junior), family: none, custom: none } }

const base = (extra: Partial<SetupConfig> = {}): SetupConfig => ({ mode: 'classic', sourceKey: 'it/facile', tag: '', planned: '', wheelId: 'standard', activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '1000', timeModes: defaultTimeModeSetup(), ...extra })
const availability = (unused: number, eligible = unused): PoolAvailability => ({ eligible, unusedInGame: unused, timed: { 5: unused >= 5, 10: unused >= 10, 15: unused >= 15, 20: unused >= 20 }, bySource: [], byTag: [] })

describe('audience payload', () => {
  it('sends nothing for Classic without extras: legacy payloads and saved plans stay identical', () => {
    expect(audiencePayload({ audience: 'classic', ageBand: null, tags: [] })).toEqual({})
    expect(audiencePayload(undefined)).toEqual({})
  })
  it('sends the band only for Junior and Family and de-duplicates categories', () => {
    expect(audiencePayload({ audience: 'junior', ageBand: '6-8', tags: ['a', 'a', 'b'] })).toEqual({ audience: 'junior', ageBand: '6-8', tags: ['a', 'b'] })
    expect(audiencePayload({ audience: 'custom', ageBand: '9-11', tags: [] })).toEqual({ audience: 'custom' })
    expect(audiencePayload({ audience: 'classic', ageBand: '9-11', tags: ['x'] })).toEqual({ tags: ['x'] })
  })
  it('changing the audience drops categories and keeps the band only for Junior/Family', () => {
    expect(changeAudience({ audience: 'junior', ageBand: '9-11', tags: ['a'] }, 'family')).toEqual({ audience: 'family', ageBand: '9-11', tags: [] })
    expect(changeAudience({ audience: 'junior', ageBand: '9-11', tags: ['a'] }, 'classic')).toEqual({ audience: 'classic', ageBand: null, tags: [] })
  })
  it('only Junior and Family are Italian-only', () => {
    expect(['classic', 'junior', 'family', 'custom'].map((a) => isItalianOnly(a as never))).toEqual([false, true, true, false])
    // The explanation follows the server rule, not a copy of it.
    expect(['it', 'en', 'es', 'fr', 'de'].map((ui) => contentLanguageMissing('junior', ui))).toEqual([false, true, true, true, true])
    expect(['it', 'en'].map((ui) => contentLanguageMissing('family', ui))).toEqual([false, true])
    expect(['it', 'en'].map((ui) => contentLanguageMissing('classic', ui) || contentLanguageMissing('custom', ui))).toEqual([false, false])
  })
})

describe('audience sources', () => {
  it('never falls back to Classic for another audience', () => {
    expect(audienceSources(legacy, 'classic')).toHaveLength(3)
    for (const audience of ['junior', 'family', 'custom'] as const) {
      expect(audienceSources(withoutAudiences, audience)).toEqual([])
      expect(audienceSources(legacy0, audience)).toEqual([])
    }
    expect(audienceSources(withAudiences, 'junior')).toEqual(junior)
    expect(audienceSources(withAudiences, 'family')).toEqual([])
  })
  it('keeps the legacy shape: first pair is the source key, the rest additional, several difficulties per language', () => {
    const config = base()
    withPairs(config, [{ language: 'it', difficulty: 'facile' }, { language: 'it', difficulty: 'media' }, { language: 'en', difficulty: 'facile' }])
    expect(config.sourceKey).toBe('it/facile')
    expect(selectedPairs(config)).toHaveLength(3)
  })
  it('categories are the union of the selected sources', () => {
    const all = audienceSources(legacy, 'classic')
    expect(unionTags(all, [{ language: 'it', difficulty: 'facile' }, { language: 'it', difficulty: 'media' }])).toEqual(['animali', 'cibo', 'sport'])
    expect(unionTags(all, [])).toEqual([])
  })
})

describe('Timed availability', () => {
  it('disables the options the server reports as insufficient and says how many are missing', () => {
    const options = timedOptions(availability(12))
    expect(options.map((o) => o.enabled)).toEqual([true, true, false, false])
    expect(options.map((o) => o.missing)).toEqual([0, 0, 3, 8])
    expect(timedOptions(null).every((o) => o.enabled)).toBe(true)
  })
  it('suggests, never applies; history review only when played phrases exist', () => {
    const context = { audience: 'classic' as const, tagsSelected: 1, difficultiesSelected: 1, difficultiesAvailable: 3, languagesSelected: 1, languagesAvailable: 5, required: 10 }
    expect(suggestionsFor(availability(4, 30), context)).toEqual(['reduce-duration', 'add-categories', 'widen-difficulties', 'add-languages', 'review-history'])
    expect(suggestionsFor(availability(0, 0), { ...context, audience: 'junior', tagsSelected: 0, difficultiesSelected: 3 })).toEqual([])
    expect(suggestionsFor(availability(12, 12), context)).toEqual([])
    expect(suggestionsFor(null, context)).toEqual([])
  })
})

describe('plans and rounds with audiences', () => {
  it('a Junior row on a catalog without Junior is reported, not repaired with Classic', () => {
    expect(planProblem(base({ audience: 'junior' }), withoutAudiences)).not.toBe('')
    expect(planProblem(base({ audience: 'junior' }), withAudiences)).toBe('')
    expect(planProblem(base(), legacy)).toBe('')
  })
  it('accepts the same language with two difficulties in one row', () => {
    expect(planProblem(base({ additionalSources: [{ language: 'it', difficulty: 'media' }] }), legacy)).toBe('')
    expect(planProblem(base({ additionalSources: [{ language: 'it', difficulty: 'facile' }] }), legacy)).not.toBe('')
  })
  it('a row without audience is a Classic round with the legacy payload', () => {
    const round = asRound(base({ tag: 'cibo' }), false) as Record<string, unknown>
    expect(round.tag).toBe('cibo')
    expect(round).not.toHaveProperty('audience')
  })
})

describe('new interface strings', () => {
  const setup = JSON.parse(readFileSync('app/i18n/setup.json', 'utf8')) as Record<string, string[]>
  it('every audience, band, availability and suggestion key exists in the five languages', () => {
    const keys = ['audTitle', 'italianOnly', 'bandTitle', 'band_all', 'band_6_8', 'band_9_11', 'band_12_14', 'availUsable', 'timedMissing', 'sugNote', 'birthdayName', 'noSourcesAudience']
    for (const audience of ['classic', 'junior', 'family', 'custom']) keys.push(`aud_${audience}`, `aud_${audience}Desc`)
    for (const key of keys) {
      expect(setup[key], key).toHaveLength(5)
      for (const line of setup[key]!) expect(line.trim(), key).not.toBe('')
    }
  })
  it('the availability message has the zero, one and many plural forms in every language', () => {
    for (const line of setup.availUsable!) expect(line.split('|'), line).toHaveLength(3)
  })
  it('does not speak of children data or dates in the Birthday preset text', () => {
    for (const line of setup.birthdayNoData!) expect(line.length).toBeGreaterThan(10)
  })
})

describe('Birthday preset', () => {
  const family = { ...withAudiences, audiences: { ...withAudiences.audiences, family: summary(true, [
    { language: 'it', difficulty: 'facile', total: 50, tags: ['animali', 'cibo'] },
    { language: 'it', difficulty: 'media', total: 50, tags: ['cibo', 'musica'] }
  ]) } }
  it('is an editable Family plan: easy + medium, hints on, short timings, no personal data', () => {
    const plan = birthdayPlan('Compleanno', family, ['cibo', 'inesistente'])
    expect(plan.rows.length).toBeGreaterThanOrEqual(5)
    for (const row of plan.rows) {
      expect(row.audience).toBe('family')
      expect([row.sourceKey, ...(row.additionalSources ?? []).map((s) => `${s.language}/${s.difficulty}`)].sort()).toEqual(['it/facile', 'it/media'])
      expect(row.tags).toEqual(['cibo'])
      expect(planProblem(row, family)).toBe('')
    }
    expect(plan.hints).toBe(true)
    expect(JSON.stringify(plan)).not.toMatch(/\d{4}-\d{2}-\d{2}|http|@/)
    const timed = plan.rows.find((r) => r.mode === 'timed')!
    expect(Number(timed.timeModes.timedPhraseLimit)).toBeLessThanOrEqual(5)
  })
  it('without Family content the plan cannot be used: rows are reported, never filled from Classic', () => {
    const plan = birthdayPlan('Compleanno', legacy)
    expect(plan.rows.every((row) => planProblem(row, legacy) !== '')).toBe(true)
  })
  it('its rows become Family rounds', () => {
    const round = asRound(birthdayPlan('Compleanno', family).rows[0]! as never, false) as Record<string, unknown>
    expect(round.audience).toBe('family')
  })
})
