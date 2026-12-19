<script setup lang="ts">
const { formatPoints } = useGameLocale()
import { Lightbulb } from '@lucide/vue'

/**
 * Hint panel (component sheet "Componenti suggerimento (Board)"): ON with the
 * selected hint, compact when OFF or when no hint is selected yet. The vowel
 * cost is a secondary block, shown only by modes where vowels are bought.
 */
const props = defineProps<{ enabled: boolean; text: string | null; vowelCost: number | null }>()

const state = computed(() => (!props.enabled ? 'off' : props.text ? 'on' : 'empty'))
</script>

<template>
  <div class="wg-hint" :data-state="state" data-testid="hint-panel">
    <section class="wg-hint-main" :class="{ 'wg-hint-main-on': state === 'on' }" :aria-label="$t('player.hint')" aria-live="polite">
      <Transition name="wg-hint">
        <div v-if="state === 'on'" class="wg-hint-body">
          <Lightbulb class="wg-hint-icon" aria-hidden="true" />
          <div class="min-w-0">
            <p class="wg-hint-label">{{ $t('player.hint') }}</p>
            <p class="wg-hint-text" data-testid="hint-text">{{ text }}</p>
          </div>
        </div>
      </Transition>
    </section>
    <div v-if="vowelCost !== null" class="wg-hint-cost" data-testid="vowel-cost">
      <p class="wg-hint-label">{{ $t('player.cost') }}</p>
      <p class="wg-hint-cost-value">{{ formatPoints(vowelCost) }} €</p>
    </div>
  </div>
</template>

<style scoped>
.wg-hint {
  display: flex;
  align-items: stretch;
  gap: 0.6em;
  min-height: 3.2em;
}
.wg-hint-main {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  border: 1px solid var(--wg-color-border);
  border-radius: var(--wg-radius-md);
  background-color: var(--wg-color-surface2);
  padding: 0.5em 1em;
}
.wg-hint-main-on {
  border-color: var(--wg-color-cyan);
  box-shadow: 0 0 0.6em color-mix(in srgb, var(--wg-color-cyan) 35%, transparent);
}
.wg-hint-body {
  display: flex;
  align-items: center;
  gap: 0.8em;
  min-width: 0;
}
.wg-hint-icon {
  width: 1.8em;
  height: 1.8em;
  flex-shrink: 0;
  color: var(--wg-color-gold);
}
.wg-hint-label {
  color: var(--wg-color-gold);
  font-size: 0.7em;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.wg-hint-text {
  color: var(--wg-color-text-primary);
  font-size: 1em;
  line-height: 1.25;
}
.wg-hint-cost {
  display: flex;
  flex-direction: column;
  justify-content: center;
  border: 1px solid var(--wg-color-border);
  border-radius: var(--wg-radius-md);
  background-color: var(--wg-color-surface1);
  padding: 0.4em 1em;
  text-align: center;
}
.wg-hint-cost .wg-hint-label {
  color: var(--wg-color-text-secondary);
}
.wg-hint-cost-value {
  color: var(--wg-color-gold);
  font-family: var(--wg-font-display);
  font-size: 1.5em;
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
}
.wg-hint-enter-active {
  transition:
    opacity var(--wg-motion-state) ease-out,
    transform var(--wg-motion-state) ease-out;
}
.wg-hint-enter-from {
  opacity: 0;
  transform: translateY(0.3em);
}
</style>
