import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createSeededRandom } from '../../shared/random'
import { WheelSchema } from '../../shared/schemas/content'
import { defaultActiveBonusTypes, drawSector, eligibleSectors, toWheelSnapshot } from '../../shared/game/wheel'

function shipped(id: string) {
  return toWheelSnapshot(WheelSchema.parse(JSON.parse(readFileSync(new URL(`../../examples/wheels/${id}.json`, import.meta.url), 'utf8'))))
}

it('ships the original eight sectors alongside the expanded default', () => {
  expect(shipped('standard8').sectors.map(s => s.value ?? s.type)).toEqual([300, 500, 'bankrupt_round', 700, 'joker', 'lose_turn', 1000, 'free_vowel'])
  const wheel = shipped('standard')
  expect(wheel.sectors).toHaveLength(24)
  expect(wheel.sectors.filter(s => s.type === 'money').map(s => s.value).sort((a,b) => a! - b!))
    .toEqual([200,200,300,300,300,400,400,500,500,500,700,700,1000,1500])
  expect(wheel.sectors.find(s => s.type === 'jackpot')?.value).toBe(2000)
  expect(wheel.sectors.filter(s => s.type === 'bankrupt_total')).toHaveLength(1)
  for (const kind of ['bankrupt_round', 'lose_turn']) expect(wheel.sectors.filter(s => s.type === kind)).toHaveLength(2)
})

it.each(['standard', 'standard8'])('samples %s before and after bonus exhaustion', (id) => {
  const wheel = shipped(id)
  const activeBonusTypes = defaultActiveBonusTypes(wheel)
  expect(activeBonusTypes.sort()).toEqual(id === 'standard8' ? ['free_vowel', 'joker'] : ['double', 'free_vowel', 'joker', 'shield'])
  const bonuses = wheel.sectors.filter(s => activeBonusTypes.includes(s.type)).map(s => s.id)
  for (const consumedSectorIds of [[], bonuses]) {
    const availability = { activeBonusTypes, consumedSectorIds }
    const pool = eligibleSectors(wheel, availability)
    expect(pool).toHaveLength(wheel.sectors.length - consumedSectorIds.length)
    const random = createSeededRandom(3417)
    const counts = new Map<string, number>()
    for (let i = 0; i < 100000; i++) {
      const id = drawSector(wheel, availability, random)!.id
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    expect(new Set(counts.keys())).toEqual(new Set(pool.map(s => s.id)))
    for (const n of counts.values()) expect(Math.abs(n / 100000 - 1 / pool.length)).toBeLessThan(0.004)
  }
})
