import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { PoolAvailability, PoolFilter } from '../../shared/content/catalog'

/** Host availability: a late answer of the previous selection never ends the loading state of the new one. */

const answer = (eligible: number): PoolAvailability => ({ eligible, unusedInGame: eligible, timed: { 5: true, 10: true, 15: true, 20: true }, bySource: [], byTag: [] })
const filterOf = (language: string): PoolFilter => ({ audience: 'classic', sources: [{ language, difficulty: 'facile' }], tags: [], ageBand: null })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useHostAvailability', () => {
  it('keeps loading when the previous selection answers during the debounce, then shows the new counts', async () => {
    const { useHostAvailability } = await import('../../app/composables/hostAvailability')
    const pending = new Map<string, (value: PoolAvailability) => void>()
    const fetcher = (filter: PoolFilter) => new Promise<PoolAvailability>((resolve) => pending.set(filter.sources[0]!.language, resolve))
    const selection = ref<PoolFilter>(filterOf('it'))
    const { availability, state } = useHostAvailability(() => selection.value, fetcher, 250)
    await vi.advanceTimersByTimeAsync(250)
    expect(pending.has('it')).toBe(true)
    // The Host changes selection while the first request is in flight.
    selection.value = filterOf('en')
    await nextTick()
    expect(state.value).toBe('loading')
    pending.get('it')!(answer(3000))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.value).toBe('loading')
    expect(availability.value).toBeNull()
    await vi.advanceTimersByTimeAsync(250)
    pending.get('en')!(answer(1000))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.value).toBe('ready')
    expect(availability.value?.eligible).toBe(1000)
  })
})
