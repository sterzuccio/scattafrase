/**
 * Server clock estimate for display-only countdowns. Each snapshot carries the
 * server time it was built at; the offset to the local clock is refreshed on
 * every snapshot. `now` ticks while a countdown is visible, so components
 * re-render without the client deciding anything about the timer.
 */
export function useServerClock(serverNow: () => number | null | undefined, options: { tickMs?: number } = {}) {
  const offset = ref(0)
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined

  watch(
    serverNow,
    (value) => {
      if (typeof value === 'number') offset.value = value - Date.now()
      now.value = Date.now() + offset.value
    },
    { immediate: true }
  )

  onMounted(() => {
    timer = setInterval(() => {
      now.value = Date.now() + offset.value
    }, options.tickMs ?? 250)
  })
  onBeforeUnmount(() => clearInterval(timer))

  return { now: readonly(now) }
}
