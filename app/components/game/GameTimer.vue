<script setup lang="ts">
const { t } = useI18n()
import { isFinalCountdown, timerRemainingMs, timerSeconds, timerTone, type TimerView } from '#shared/game/timer'

/**
 * Circular timer (design system "Timer"): neutral cyan, warning gold, danger
 * red, light pulse in the last five seconds. Display only: the server owns the
 * timer; `serverNow` is the estimated server clock (useServerClock).
 */
const props = defineProps<{ timer: TimerView; serverNow: number }>()

const RADIUS = 44
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const remaining = computed(() => timerRemainingMs(props.timer, props.serverNow))
const seconds = computed(() => timerSeconds(remaining.value))
const tone = computed(() => timerTone(remaining.value, props.timer.durationMs))
const final = computed(() => props.timer.status === 'running' && isFinalCountdown(remaining.value))
const progress = computed(() => (props.timer.durationMs > 0 ? remaining.value / props.timer.durationMs : 0))
const label = computed(() => {
  const state = props.timer.status === 'paused' ? t('player.timePause') : props.timer.status === 'expired' ? t('player.expired') : ''
  return t('player.time', { count: seconds.value, unit: seconds.value === 1 ? t('player.sec') : t('player.secs'), state })
})
</script>

<template>
  <div
    class="wg-timer"
    :class="[`wg-timer-${tone}`, { 'wg-timer-final': final }]"
    role="timer"
    :aria-label="label"
    data-testid="game-timer"
    :data-tone="tone"
    :data-status="timer.status"
    :data-final="final"
  >
    <svg class="wg-timer-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="wg-timer-track" cx="50" cy="50" :r="RADIUS" />
      <circle
        class="wg-timer-arc"
        cx="50"
        cy="50"
        :r="RADIUS"
        :stroke-dasharray="CIRCUMFERENCE"
        :stroke-dashoffset="CIRCUMFERENCE * (1 - progress)"
      />
    </svg>
    <span class="wg-timer-value" aria-hidden="true" data-testid="game-timer-value">{{ seconds }}</span>
  </div>
</template>

<style scoped>
.wg-timer {
  --timer-color: var(--wg-color-cyan);
  position: relative;
  display: inline-flex;
  width: 4.5em;
  height: 4.5em;
  align-items: center;
  justify-content: center;
}
.wg-timer-warning {
  --timer-color: var(--wg-color-gold);
}
.wg-timer-danger {
  --timer-color: var(--wg-color-danger);
}
.wg-timer-ring {
  position: absolute;
  inset: 0;
  transform: rotate(-90deg);
}
.wg-timer-track {
  fill: var(--wg-color-surface1);
  stroke: var(--wg-color-border);
  stroke-width: 7;
}
.wg-timer-arc {
  fill: none;
  stroke: var(--timer-color);
  stroke-linecap: round;
  stroke-width: 7;
  transition:
    stroke-dashoffset 250ms linear,
    stroke var(--wg-motion-state) ease;
}
.wg-timer-value {
  position: relative;
  font-family: var(--wg-font-display);
  font-size: 2em;
  font-weight: 700;
  line-height: 1;
}
.wg-timer-final {
  animation: wg-timer-pulse 1s ease-in-out infinite;
}
@keyframes wg-timer-pulse {
  50% {
    transform: scale(1.06);
  }
}
</style>
