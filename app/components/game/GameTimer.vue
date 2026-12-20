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
    class="sf-timer"
    :class="[`sf-timer-${tone}`, { 'sf-timer-final': final }]"
    role="timer"
    :aria-label="label"
    data-testid="game-timer"
    :data-tone="tone"
    :data-status="timer.status"
    :data-final="final"
  >
    <svg class="sf-timer-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="sf-timer-track" cx="50" cy="50" :r="RADIUS" />
      <circle
        class="sf-timer-arc"
        cx="50"
        cy="50"
        :r="RADIUS"
        :stroke-dasharray="CIRCUMFERENCE"
        :stroke-dashoffset="CIRCUMFERENCE * (1 - progress)"
      />
    </svg>
    <span class="sf-timer-value" aria-hidden="true" data-testid="game-timer-value">{{ seconds }}</span>
  </div>
</template>

<style scoped>
.sf-timer {
  --timer-color: var(--sf-color-cyan);
  position: relative;
  display: inline-flex;
  width: 4.5em;
  height: 4.5em;
  align-items: center;
  justify-content: center;
}
.sf-timer-warning {
  --timer-color: var(--sf-color-gold);
}
.sf-timer-danger {
  --timer-color: var(--sf-color-danger);
}
.sf-timer-ring {
  position: absolute;
  inset: 0;
  transform: rotate(-90deg);
}
.sf-timer-track {
  fill: var(--sf-color-surface1);
  stroke: var(--sf-color-border);
  stroke-width: 7;
}
.sf-timer-arc {
  fill: none;
  stroke: var(--timer-color);
  stroke-linecap: round;
  stroke-width: 7;
  transition:
    stroke-dashoffset 250ms linear,
    stroke var(--sf-motion-state) ease;
}
.sf-timer-value {
  position: relative;
  font-family: var(--sf-font-display);
  font-size: 2em;
  font-weight: 700;
  line-height: 1;
}
.sf-timer-final {
  animation: sf-timer-pulse 1s ease-in-out infinite;
}
@keyframes sf-timer-pulse {
  50% {
    transform: scale(1.06);
  }
}
</style>
