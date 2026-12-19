import { describe, expect, it } from 'vitest'
import { BONUS_REGISTRY, BUILT_IN_BONUSES, createBonusRegistry, type BonusDefinition } from '../../shared/game/bonuses'
import { resolveClassicAction } from '../../shared/game/classic'
import {
  defaultActiveBonusTypes,
  drawSector,
  eligibleSectors,
  sectorKind,
  sectorLabel,
  sectorState,
  toWheelSnapshot,
  wheelBonusTypes,
  type SectorAvailability
} from '../../shared/game/wheel'
import { createSeededRandom, randomInt } from '../../shared/random'
import { WheelSchema } from '../../shared/schemas/content'
import { STANDARD_WHEEL, classicState, pick, scriptedRandom, wheel } from '../support/engine-fixtures'

/**
 * Authoritative wheel and bonus registry: deterministic draw,
 * per-round eligibility of concrete bonus sector instances, wheel
 * content validation and registry extensibility.
 */

const MIXED = wheel([
  { id: 'm1', type: 'money', value: 300 },
  { id: 'sh1', type: 'shield' },
  { id: 'br', type: 'bankrupt_round' },
  { id: 'jk', type: 'joker' },
  { id: 'bt', type: 'bankrupt_total' },
  { id: 'sh2', type: 'shield' },
  { id: 'lt', type: 'lose_turn' },
  { id: 'jp', type: 'jackpot', value: 5000 },
  { id: 'x2', type: 'double' },
  { id: 'fv', type: 'free_vowel' }
])
const CORE_IDS = ['m1', 'br', 'bt', 'lt', 'jp']
const BONUS_IDS = ['sh1', 'jk', 'sh2', 'x2', 'fv']

const avail = (activeBonusTypes: string[], consumedSectorIds: string[] = []): SectorAvailability => ({ activeBonusTypes, consumedSectorIds })
const ids = (sectors: ReadonlyArray<{ id: string }>) => sectors.map((sector) => sector.id)
const states = (availability: SectorAvailability, registry = BONUS_REGISTRY) =>
  Object.fromEntries(MIXED.sectors.map((sector) => [sector.id, sectorState(sector, availability, registry)]))

const withDefinition = (id: string, patch: Partial<BonusDefinition>) =>
  createBonusRegistry(BUILT_IN_BONUSES.map((definition) => (definition.id === id ? { ...definition, ...patch } : definition)))

describe('Deterministic wheel draw (injected RandomSource)', () => {
  it('replays the same sector sequence for the same seed', () => {
    const draw = (seed: number) => {
      const random = createSeededRandom(seed)
      return Array.from({ length: 60 }, () => drawSector(MIXED, avail(['shield', 'joker']), random)?.id)
    }
    expect(draw(2026)).toEqual(draw(2026))
    expect(new Set(draw(2026)).size).toBeGreaterThan(1)
    const eligible = ids(eligibleSectors(MIXED, avail(['shield', 'joker'])))
    for (const id of draw(2026)) expect(eligible).toContain(id)
  })

  it('a scripted value picks the expected position among the eligible sectors only', () => {
    const eligible = eligibleSectors(MIXED, avail(['shield']))
    expect(ids(eligible)).toEqual(['m1', 'sh1', 'br', 'bt', 'sh2', 'lt', 'jp'])
    eligible.forEach((sector, position) => {
      expect(drawSector(MIXED, avail(['shield']), scriptedRandom(pick(position, eligible.length)))).toBe(sector)
    })
    // Boundaries of the uniform integer draw.
    expect(randomInt(scriptedRandom(0), 7)).toBe(0)
    expect(randomInt(scriptedRandom(0.999999), 7)).toBe(6)
    expect(() => randomInt(scriptedRandom(1), 7)).toThrow(RangeError)
    expect(() => createSeededRandom(1.5)).toThrow(RangeError)
  })

  it('the engine spin is reproducible with the same seed', () => {
    const state = classicState()
    const first = resolveClassicAction(state, { type: 'spin' }, createSeededRandom(7))
    const second = resolveClassicAction(state, { type: 'spin' }, createSeededRandom(7))
    expect(first).toEqual(second)
    expect(first.ok).toBe(true)
  })
})

describe('Eligible sectors per round (active type AND available instance)', () => {
  it('non-bonus sectors are always eligible (consumed ids never apply to them)', () => {
    expect(ids(eligibleSectors(MIXED, avail([])))).toEqual(CORE_IDS)
    expect(ids(eligibleSectors(MIXED, avail([], CORE_IDS)))).toEqual(CORE_IDS)
  })

  it('excludes the bonus types not active in the round', () => {
    expect(ids(eligibleSectors(MIXED, avail(['shield'])))).toEqual(['m1', 'sh1', 'br', 'bt', 'sh2', 'lt', 'jp'])
    expect(states(avail(['shield']))).toMatchObject({ sh1: 'available', sh2: 'available', jk: 'inactive', x2: 'inactive', fv: 'inactive' })
    expect(ids(eligibleSectors(MIXED, avail(['joker', 'shield', 'double', 'free_vowel'])))).toEqual(ids(MIXED.sectors))
  })

  it('a consumed instance is excluded; two instances of the same type are independent', () => {
    expect(ids(eligibleSectors(MIXED, avail(['shield'], ['sh1'])))).toEqual(['m1', 'br', 'bt', 'sh2', 'lt', 'jp'])
    expect(states(avail(['shield'], ['sh1']))).toMatchObject({ sh1: 'consumed', sh2: 'available' })
    expect(ids(eligibleSectors(MIXED, avail(['shield'], ['sh1', 'sh2'])))).toEqual(CORE_IDS)
    expect(states(avail(['shield'], ['sh1', 'sh2']))).toMatchObject({ sh1: 'consumed', sh2: 'consumed' })
  })

  it('a disabled registry definition is never drawn, even if listed as active', () => {
    const registry = withDefinition('shield', { enabled: false })
    expect(ids(eligibleSectors(MIXED, avail(['shield', 'joker']), registry))).toEqual(['m1', 'br', 'jk', 'bt', 'lt', 'jp'])
    expect(states(avail(['shield']), registry)).toMatchObject({ sh1: 'inactive', sh2: 'inactive' })
  })

  it('an unregistered bonus type on a snapshot is never drawn', () => {
    const odd = wheel([
      { id: 'm', type: 'money', value: 100 },
      { id: 'q', type: 'mystery_bonus' }
    ])
    expect(ids(eligibleSectors(odd, avail(['mystery_bonus'])))).toEqual(['m'])
  })

  it('a new round availability resets the consumed instances and applies the new active set', () => {
    expect(ids(eligibleSectors(MIXED, avail(['shield'], ['sh1', 'sh2'])))).not.toContain('sh1')
    expect(ids(eligibleSectors(MIXED, avail(['shield'])))).toEqual(expect.arrayContaining(['sh1', 'sh2']))
    expect(states(avail(['joker']))).toMatchObject({ jk: 'available', sh1: 'inactive', sh2: 'inactive' })
  })

  it('inactive and consumed sectors keep their state and identity: never converted, never drawn', () => {
    const availability = avail(['shield'], ['sh1'])
    const before = structuredClone(MIXED)
    expect(states(availability)).toEqual({ m1: 'available', sh1: 'consumed', br: 'available', jk: 'inactive', bt: 'available', sh2: 'available', lt: 'available', jp: 'available', x2: 'inactive', fv: 'inactive' })
    expect(sectorLabel({ type: 'shield', value: null })).toBe('Scudo')
    const random = createSeededRandom(99)
    const drawn = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const sector = drawSector(MIXED, availability, random)
      expect(sector === null ? null : MIXED.sectors[sector.index]).toBe(sector)
      if (sector) drawn.add(sector.id)
    }
    for (const id of ['sh1', 'jk', 'x2', 'fv']) expect(drawn.has(id)).toBe(false)
    expect(drawn.has('sh2')).toBe(true)
    expect(MIXED).toEqual(before)
  })

  it('no eligible sector: no draw, and the spin is refused', () => {
    const onlyBonus = wheel([{ id: 'j', type: 'joker' }])
    expect(drawSector(onlyBonus, avail([]), scriptedRandom(0))).toBeNull()
    const result = resolveClassicAction(classicState({ wheel: onlyBonus, availability: avail([]) }), { type: 'spin' }, scriptedRandom(0))
    expect(result).toEqual({ ok: false, refusal: 'WHEEL_UNAVAILABLE' })
  })
})

describe('Wheel snapshot, bonus types and labels', () => {
  it('snapshots concrete instances in wheel order; only money/jackpot carry a value', () => {
    expect(MIXED.sectors.map((sector) => [sector.id, sector.index, sector.type, sector.value])).toEqual([
      ['m1', 0, 'money', 300],
      ['sh1', 1, 'shield', null],
      ['br', 2, 'bankrupt_round', null],
      ['jk', 3, 'joker', null],
      ['bt', 4, 'bankrupt_total', null],
      ['sh2', 5, 'shield', null],
      ['lt', 6, 'lose_turn', null],
      ['jp', 7, 'jackpot', 5000],
      ['x2', 8, 'double', null],
      ['fv', 9, 'free_vowel', null]
    ])
    expect(sectorKind({ type: 'money' })).toBe('money')
    expect(sectorKind({ type: 'bankrupt_total' })).toBe('bankrupt_total')
    expect(sectorKind({ type: 'shield' })).toBe('bonus')
  })

  it('lists distinct bonus types in wheel order and derives the default active set', () => {
    expect(wheelBonusTypes(MIXED)).toEqual(['shield', 'joker', 'double', 'free_vowel'])
    expect(defaultActiveBonusTypes(MIXED)).toEqual(['shield', 'joker', 'double', 'free_vowel'])
    expect(defaultActiveBonusTypes(STANDARD_WHEEL)).toEqual(['joker', 'free_vowel'])
    const registry = createBonusRegistry(
      BUILT_IN_BONUSES.map((definition) => {
        if (definition.id === 'joker') return { ...definition, enabled: false }
        if (definition.id === 'double') return { ...definition, defaultActive: false }
        return definition
      })
    )
    expect(defaultActiveBonusTypes(MIXED, registry)).toEqual(['shield', 'free_vowel'])
    expect(defaultActiveBonusTypes(wheel([{ id: 'm', type: 'money', value: 1 }]))).toEqual([])
  })

  it.each([
    [{ type: 'money', value: 1000 }, '1.000'],
    [{ type: 'money', value: 300 }, '300'],
    [{ type: 'jackpot', value: 5000 }, 'Jackpot'],
    [{ type: 'bankrupt_round', value: null }, 'Bancarotta'],
    [{ type: 'bankrupt_total', value: null }, 'Bancarotta totale'],
    [{ type: 'lose_turn', value: null }, 'Passa turno'],
    [{ type: 'joker', value: null }, 'Jolly'],
    [{ type: 'shield', value: null }, 'Scudo'],
    [{ type: 'free_vowel', value: null }, 'Vocale gratis'],
    [{ type: 'double', value: null }, 'x2'],
    [{ type: 'unregistered', value: null }, 'unregistered']
  ])('labels %o as %s', (sector, label) => {
    expect(sectorLabel(sector)).toBe(label)
  })
})

describe('WheelSchema', () => {
  const parse = (segments: unknown[]) => WheelSchema.safeParse({ id: 'w', name: 'Ruota', segments })
  const messages = (segments: unknown[]) => {
    const result = parse(segments)
    return result.success ? [] : result.error.issues.map((issue) => issue.message)
  }
  const MONEY = { id: 'm', type: 'money', value: 500 }

  it('rejects the former generic bankrupt, naming the two canonical bankruptcies', () => {
    const errors = messages([MONEY, { id: 'b', type: 'bankrupt' }])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('bankrupt_round')
    expect(errors[0]).toContain('bankrupt_total')
  })

  it.each(['money', 'jackpot'])('%s requires a value', (type) => {
    expect(messages([{ id: 'x', type }])).toEqual([`${type} segments require a value`])
    expect(parse([{ id: 'x', type, value: 700 }]).success).toBe(true)
  })

  it.each(['bankrupt_round', 'bankrupt_total', 'lose_turn', 'joker', 'shield', 'free_vowel', 'double'])('%s rejects a value', (type) => {
    expect(messages([MONEY, { id: 'x', type, value: 100 }])).toEqual([`${type} segments have no value`])
  })

  it.each(['mystery', 'second_chance', 'Joker', ''])('rejects the unknown type %j', (type) => {
    expect(parse([MONEY, { id: 'x', type }]).success).toBe(false)
  })

  it('requires at least one non-bonus segment', () => {
    expect(messages([{ id: 'a', type: 'joker' }, { id: 'b', type: 'shield' }])).toEqual(['a wheel needs at least one non-bonus segment'])
  })

  it('accepts every core type, every registered bonus id and several instances of a bonus type', () => {
    const segments = [
      MONEY,
      { id: 'jp', type: 'jackpot', value: 10000 },
      { id: 'br', type: 'bankrupt_round' },
      { id: 'bt', type: 'bankrupt_total' },
      { id: 'lt', type: 'lose_turn' },
      ...BONUS_REGISTRY.definitions.map((definition) => ({ id: `b-${definition.id}`, type: definition.id })),
      { id: 'sh2', type: 'shield' }
    ]
    const result = parse(segments)
    expect(result.success).toBe(true)
    if (result.success) expect(wheelBonusTypes(toWheelSnapshot(result.data))).toEqual(['joker', 'shield', 'free_vowel', 'double'])
  })
})

describe('Bonus registry and extensibility (E18)', () => {
  const SECOND_CHANCE: BonusDefinition = {
    id: 'second_chance',
    displayName: 'Seconda chance',
    sectorLabel: '2ª chance',
    description: 'Bonus di prova per l’estendibilità del registro.',
    visual: { icon: 'star', tone: 'success' },
    acquisition: 'wheel_sector',
    usePolicy: 'player_choice',
    inventoryPersistence: 'game',
    enabled: true,
    defaultActive: true
  }
  const registry = createBonusRegistry([...BUILT_IN_BONUSES, SECOND_CHANCE])
  const EXTENDED = wheel([
    { id: 'm', type: 'money', value: 500 },
    { id: 'sc', type: 'second_chance' },
    { id: 'lt', type: 'lose_turn' }
  ])

  it('ships the four canonical bonuses', () => {
    expect(BONUS_REGISTRY.definitions.map((definition) => [definition.id, definition.usePolicy, definition.enabled, definition.defaultActive])).toEqual([
      ['joker', 'player_choice', true, true],
      ['shield', 'automatic', true, true],
      ['free_vowel', 'player_choice', true, true],
      ['double', 'player_choice', true, true]
    ])
    expect(BONUS_REGISTRY.isActiveType('shield')).toBe(true)
    expect(BONUS_REGISTRY.isActiveType('second_chance')).toBe(false)
    expect(withDefinition('joker', { enabled: false }).isActiveType('joker')).toBe(false)
  })

  it('rejects duplicate and malformed ids', () => {
    expect(() => createBonusRegistry([...BUILT_IN_BONUSES, { ...SECOND_CHANCE, id: 'joker' }])).toThrow(/duplicate bonus id "joker"/)
    for (const id of ['', 'Second', '1abc', 'with-dash', 'second chance', 'a'.repeat(33)]) {
      expect(() => createBonusRegistry([{ ...SECOND_CHANCE, id }])).toThrow(/invalid bonus id/)
    }
    expect(createBonusRegistry([{ ...SECOND_CHANCE, id: 'a'.repeat(32) }]).get('a'.repeat(32))).toBeDefined()
  })

  it('a new registered bonus is eligible, default-active and labelled with no engine change', () => {
    expect(ids(eligibleSectors(EXTENDED, avail(['second_chance']), registry))).toEqual(['m', 'sc', 'lt'])
    expect(ids(eligibleSectors(EXTENDED, avail([]), registry))).toEqual(['m', 'lt'])
    expect(ids(eligibleSectors(EXTENDED, avail(['second_chance'])))).toEqual(['m', 'lt'])
    expect(defaultActiveBonusTypes(EXTENDED, registry)).toEqual(['second_chance'])
    expect(defaultActiveBonusTypes(EXTENDED)).toEqual([])
    expect(sectorLabel({ type: 'second_chance', value: null }, registry)).toBe('2ª chance')
  })

  it('landing on the new bonus sector grants +1 and consumes that instance (same player)', () => {
    const state = classicState({ wheel: EXTENDED, availability: avail(['second_chance']), player: { roundScore: 400, bonuses: { joker: 1 } } })
    const result = resolveClassicAction(state, { type: 'spin' }, scriptedRandom(pick(1, 3)), registry)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.outcome).toMatchObject({
      passTurn: false,
      bonusDelta: { second_chance: 1 },
      consumeSectorId: 'sc',
      roundScore: 400,
      turn: { phase: 'awaiting_action', doubleArmed: false, pendingSpin: null }
    })
    expect(result.outcome.event).toMatchObject({ kind: 'spin', sectorId: 'sc', sectorType: 'second_chance', outcome: 'bonus_awarded' })
  })
})
