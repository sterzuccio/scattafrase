import { describe, expect, it } from 'vitest'
import { createManualClock, systemClock, toIsoString } from '../../shared/clock'
import { createSeededRandom, cryptoRandom, randomInt, type RandomSource } from '../../shared/random'

describe('Clock', () => {
  it('manual clock only moves when told to', () => {
    const clock = createManualClock(1_000)
    expect(clock.now()).toBe(1_000)
    clock.advance(250)
    expect(clock.now()).toBe(1_250)
    clock.set(0)
    expect(toIsoString(clock)).toBe('1970-01-01T00:00:00.000Z')
  })

  it('rejects invalid manual time changes', () => {
    const clock = createManualClock()
    expect(() => clock.advance(-1)).toThrow(RangeError)
    expect(() => clock.set(Number.NaN)).toThrow(RangeError)
  })

  it('system clock follows wall time', () => {
    const before = Date.now()
    const now = systemClock.now()
    expect(now).toBeGreaterThanOrEqual(before)
    expect(now).toBeLessThanOrEqual(Date.now())
  })
})

describe('RandomSource', () => {
  it('seeded source is reproducible', () => {
    const a = createSeededRandom(42)
    const b = createSeededRandom(42)
    const seqA = Array.from({ length: 5 }, () => a.next())
    const seqB = Array.from({ length: 5 }, () => b.next())
    expect(seqA).toEqual(seqB)
    expect(new Set(seqA).size).toBe(5)
  })

  it('different seeds produce different sequences', () => {
    expect(createSeededRandom(1).next()).not.toBe(createSeededRandom(2).next())
  })

  it('every source yields values in [0, 1)', () => {
    for (const source of [createSeededRandom(7), cryptoRandom]) {
      for (let i = 0; i < 1_000; i++) {
        const value = source.next()
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThan(1)
      }
    }
  })

  it('randomInt maps into [0, max) and validates inputs', () => {
    const source = createSeededRandom(3)
    for (let i = 0; i < 200; i++) {
      const value = randomInt(source, 8)
      expect(Number.isInteger(value)).toBe(true)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(8)
    }
    expect(() => randomInt(source, 0)).toThrow(RangeError)
    expect(() => randomInt(source, 2.5)).toThrow(RangeError)
    const broken: RandomSource = { next: () => 1 }
    expect(() => randomInt(broken, 4)).toThrow(RangeError)
  })

  it('randomInt is deterministic for an injected stub', () => {
    const stub: RandomSource = { next: () => 0.5 }
    expect(randomInt(stub, 10)).toBe(5)
  })
})
