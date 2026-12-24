import { RoundConfigSchema } from '#shared/game/intents'
import { PlanFileSchema, EveningPlanSchema, type EveningPlan } from '#shared/game/plans'
export { EveningPlanSchema, type EveningPlan } from '#shared/game/plans'
import type { HostCatalog } from '#shared/game/contract'
import { modeHasWheel } from '#shared/game/player'
import { MAX_REVEAL_PRIZE } from '#shared/game/reveal'
import { PresetSchema } from '#shared/schemas/content'
import { parseAmount, type SetupConfig } from './hostActions'
import { buildTimeModePayload, defaultTimeModeSetup } from './timeModes'
import { audiencePayload, audienceSources, pairKey, selectedPairs } from './audienceSetup'

export function readPreset(value: unknown): EveningPlan {
  const preset = PresetSchema.parse(value)
  const aliases = new Map([['easy', 'facile'], ['medium', 'media'], ['hard', 'difficile']])
  return EveningPlanSchema.parse({
    name: preset.name, cost: preset.settings.vowel_cost, hints: preset.settings.show_hints,
    rows: preset.rounds.map(r => ({
      mode: r.game, sourceKey: 'it/' + (aliases.get(r.difficulty) ?? r.difficulty),
      tag: '', planned: '', wheelId: r.wheel ?? (modeHasWheel(r.game) ? 'standard' : ''),
      activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '1000', timeModes: defaultTimeModeSetup()
    }))
  })
}

export function planProblem(config: SetupConfig, catalog: HostCatalog, tr?: (key: string) => string): string {
  // Rows without an audience are Classic. A row never borrows another audience's catalog: an audience with
  // no phrases (for example Junior without the catalog) is reported, not repaired.
  const pool = audienceSources(catalog, config.audience ?? 'classic')
  const source = pool.find(s => pairKey(s) === config.sourceKey)
  if (!source) return pool.length ? (tr?.('setup.missing') ?? 'Lingua o difficoltà assente') : (tr?.('setup.planAudienceMissing') ?? 'Il pubblico di questa riga non ha frasi disponibili')
  const selected = new Set<string>()
  for (const pair of selectedPairs(config)) {
    const match = pool.find(s => pairKey(s) === pairKey(pair))
    if (!match || selected.has(pairKey(pair))) return (tr?.('setup.duplicate') ?? 'Fonte assente o duplicata')
    selected.add(pairKey(pair))
    if (config.tag && !match.tags.includes(config.tag)) return (tr?.('setup.missingTag') ?? 'Categoria assente')
    if (config.tags?.length && !config.tags.some(tag => match.tags.includes(tag))) return (tr?.('setup.missingTag') ?? 'Categoria assente')
  }
  if (modeHasWheel(config.mode)) {
    const wheel = catalog.wheels.find(w => w.id === config.wheelId)
    if (!wheel) return (tr?.('setup.missingWheel') ?? 'Ruota assente')
    if (config.activeBonuses?.some(b => !wheel.bonusTypes.includes(b))) return (tr?.('setup.missingBonus') ?? 'Bonus non più disponibile')
  }
  if (config.mode === 'reveal_rounds') {
    const prize = parseAmount(config.revealPrize)
    if (prize === null || prize > MAX_REVEAL_PRIZE) return (tr?.('setup.invalidPrize') ?? 'Premio non valido')
  }
  const time = buildTimeModePayload(config.mode, config.timeModes, tr)
  return time.ok ? '' : time.error
}

/** One letter per round. Keep templates independent of optional categories. */
const modes = {
  C: 'classic', H: 'hidden_used_letters', R: 'reveal_rounds',
  F: 'flash', P: 'flash_progressive', T: 'timed'
} as const
const templates = [
  ['Partita veloce', 'CFRHP', 'fffff'],
  ['Serata tra amici', 'CFCHRTFCHP', 'fffmmmmddd'],
  ['Famiglia', 'CRFCHRCP', 'ffffffff'],
  ['Cervelloni', 'HFRPTCHRFP', 'dddddddddd'],
  ['Torneo', 'CFHRPTCFHRPTCHP', 'fffffmmmmmddddd'],
  ['Serata televisiva', 'CFRCHPFTRCHP', 'ffffmmmmmddd']
] as const

export function readyPlans(): EveningPlan[] {
  return templates.map(([name, sequence, levels]) => {
    const plan = readPreset({
      name, id: 'template', settings: {},
      rounds: Array.from(sequence, (key, i) => ({
        game: modes[key as keyof typeof modes], wheel: null,
        difficulty: levels[i] === 'f' ? 'facile' : levels[i] === 'm' ? 'media' : 'difficile'
      }))
    })
    for (const row of plan.rows) if (row.mode === 'timed') row.timeModes.timedPhraseLimit = '3'
    return plan
  })
}

export function asRound(row: SetupConfig, allowRepeat: boolean) {
  const [language, difficulty] = row.sourceKey.split('/')
  const time = buildTimeModePayload(row.mode, row.timeModes)
  if (!time.ok) throw new Error(time.error)
  return RoundConfigSchema.parse({
    mode: row.mode, language, difficulty, additionalSources: row.additionalSources, tag: row.tag && !row.tags?.length ? row.tag : null, plannedRounds: null, allowRepeat,
    ...audiencePayload({ audience: row.audience ?? 'classic', ageBand: row.ageBand ?? null, tags: row.tags ?? [] }),
    ...(modeHasWheel(row.mode) ? { wheelId: row.wheelId, activeBonusTypes: row.activeBonuses ?? undefined, duplicateRule: row.duplicateRule } : {}),
    ...(row.mode === 'reveal_rounds' ? { revealPrize: parseAmount(row.revealPrize) } : {}),
    ...time.payload
  })
}

export function readPlanFile(input: unknown): EveningPlan {
  if (typeof input === 'object' && input && 'format' in input) {
    return PlanFileSchema.parse(input).plan
  }
  return readPreset(input)
}

/** Apply explicitly chosen sources only. Keep the mode, category and wheel of each row. */
export function withPlanSources(plan: EveningPlan, choice: Pick<SetupConfig, 'sourceKey' | 'additionalSources'>): EveningPlan {
  return EveningPlanSchema.parse({
    ...plan,
    rows: plan.rows.map(row => ({ ...row, sourceKey: choice.sourceKey, additionalSources: choice.additionalSources ?? [] }))
  })
}

export function planAvailability(row: SetupConfig, catalog: HostCatalog) {
  const keys = [row.sourceKey, ...(row.additionalSources ?? []).map(s => s.language + '/' + s.difficulty)]
  const pool = audienceSources(catalog, row.audience ?? 'classic')
  return keys.map(key => {
    const source = pool.find(s => pairKey(s) === key) as (typeof catalog.sources)[number] | undefined
    const counts = row.tag ? source?.countsByTag[row.tag] : source
    return { key, total: counts?.total ?? 0, unused: counts?.unusedInGame ?? 0 }
  })
}

/**
 * "Compleanno" starter plan of the Family audience (reuses the evening-plan model).
 * Easy + medium Junior-Family phrases, a gentle mix of modes, short timings, hints on
 * and a free vowel cost. It carries no names, dates or photos and every row stays
 * editable. Categories: only the recognizable ones that the catalog really offers
 * (`preferredTags` ∩ available); otherwise all categories.
 */
export const BIRTHDAY_MODES = ['classic', 'flash', 'classic', 'reveal_rounds', 'classic', 'timed'] as const
export function birthdayPlan(name: string, catalog: HostCatalog, preferredTags: readonly string[] = []): EveningPlan {
  const pool = audienceSources(catalog, 'family').filter(s => s.language === 'it' && ['facile', 'media'].includes(s.difficulty))
  const pairs = ['facile', 'media'].map(d => pool.find(s => s.difficulty === d)).filter((s): s is NonNullable<typeof s> => !!s)
  const available = new Set(pairs.flatMap(s => s.tags))
  const tags = preferredTags.filter(tag => available.has(tag))
  const [first, ...rest] = pairs
  return EveningPlanSchema.parse({
    name, cost: 0, hints: true,
    rows: BIRTHDAY_MODES.map(mode => {
      const time = defaultTimeModeSetup()
      if (mode === 'timed') { time.timedPhraseLimit = '5'; time.timedDuration = '120'; time.timedRevealSeconds = '8' }
      if (mode === 'flash') time.flashSeconds = '4'
      return {
        mode, sourceKey: first ? pairKey(first) : 'it/facile', additionalSources: rest.map(p => ({ language: p.language, difficulty: p.difficulty })),
        tag: '', planned: '', wheelId: modeHasWheel(mode) ? 'standard' : '', activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '500', timeModes: time,
        audience: 'family', ageBand: null, ...(tags.length ? { tags } : {})
      }
    })
  })
}
