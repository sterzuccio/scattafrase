import { onBeforeUnmount, ref, watch } from 'vue'
import type { PoolAvailability, PoolFilter } from '#shared/content/catalog'

/**
 * Debounced, last-answer-wins availability of the Host selection. The server
 * (`POST /api/session/availability`) computes the numbers with the same
 * predicate as the draw: this composable only displays them and never edits the
 * configuration.
 */
export type AvailabilityState = 'idle' | 'loading' | 'ready' | 'error'
export type AvailabilityFetcher = (filter: PoolFilter) => Promise<PoolAvailability>

/** `fetcher`: `availabilityFetcher` (catalogAvailability.ts) in the app, a stub in the tests. */
export function useHostAvailability(filter: () => PoolFilter | null, fetcher: AvailabilityFetcher, delayMs = 250) {
  const availability = ref<PoolAvailability | null>(null)
  const state = ref<AvailabilityState>('idle')
  let timer: ReturnType<typeof setTimeout> | undefined
  let ticket = 0
  async function refresh(): Promise<void> {
    const current = filter()
    if (!current || current.sources.length === 0) {
      availability.value = null
      state.value = 'idle'
      return
    }
    const mine = ++ticket
    state.value = 'loading'
    try {
      const result = await fetcher(current)
      if (mine !== ticket) return
      availability.value = result
      state.value = 'ready'
    } catch {
      if (mine !== ticket) return
      availability.value = null
      state.value = 'error'
    }
  }
  function schedule(): void {
    if (timer) clearTimeout(timer)
    // An answer still in flight belongs to the previous selection: it must not end the loading state.
    ticket++
    // The shown numbers belong to the previous selection until the server answers: say so at once, so that no action
    // is offered on stale counts during the debounce.
    if (filter()?.sources.length) state.value = 'loading'
    timer = setTimeout(() => void refresh(), delayMs)
  }
  watch(() => JSON.stringify(filter()), schedule, { immediate: true })
  onBeforeUnmount(() => {
    if (timer) clearTimeout(timer)
    ticket++
  })
  return { availability, state, refresh }
}
