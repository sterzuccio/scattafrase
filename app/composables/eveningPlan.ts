import { RoundConfigSchema } from '#shared/game/intents'
import { PlanFileSchema, EveningPlanSchema, type EveningPlan } from '#shared/game/plans'
export { EveningPlanSchema, type EveningPlan } from '#shared/game/plans'
import type { HostCatalog } from '#shared/game/contract'
import { modeHasWheel } from '#shared/game/player'
import { MAX_REVEAL_PRIZE } from '#shared/game/reveal'
import { PresetSchema } from '#shared/schemas/content'
import { parseAmount, type SetupConfig } from './hostActions'
import { buildTimeModePayload, defaultTimeModeSetup } from './timeModes'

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
  const source = catalog.sources.find(s => s.language + '/' + s.difficulty === config.sourceKey)
  if (!source) return (tr?.('setup.missing') ?? 'Lingua o difficoltà assente')
  const selected = new Set([source.language])
  for (const extra of config.additionalSources ?? []) {
    const match = catalog.sources.find(s => s.language === extra.language && s.difficulty === extra.difficulty)
    if (!match || selected.has(extra.language)) return (tr?.('setup.duplicate') ?? 'Fonte assente o lingua duplicata')
    selected.add(extra.language)
    if (config.tag && !match.tags.includes(config.tag)) return (tr?.('setup.missingTag') ?? 'Categoria assente')
  }
  if (config.tag && !source.tags.includes(config.tag)) return (tr?.('setup.missingTag') ?? 'Categoria assente')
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
    mode: row.mode, language, difficulty, additionalSources: row.additionalSources, tag: row.tag || null, plannedRounds: null, allowRepeat,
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
  return keys.map(key => {
    const source = catalog.sources.find(s => s.language + '/' + s.difficulty === key)
    const counts = row.tag ? source?.countsByTag[row.tag] : source
    return { key, total: counts?.total ?? 0, unused: counts?.unusedInGame ?? 0 }
  })
}
