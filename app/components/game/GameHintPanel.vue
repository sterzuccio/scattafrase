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
  <div class="sf-hint" :data-state="state" data-testid="hint-panel">
    <section class="sf-hint-main" :class="{ 'sf-hint-main-on': state === 'on' }" :aria-label="$t('player.hint')" aria-live="polite">
      <Transition name="sf-hint">
        <div v-if="state === 'on'" class="sf-hint-body">
          <Lightbulb class="sf-hint-icon" aria-hidden="true" />
          <div class="min-w-0">
            <p class="sf-hint-label">{{ $t('player.hint') }}</p>
            <p class="sf-hint-text" data-testid="hint-text">{{ text }}</p>
          </div>
        </div>
      </Transition>
    </section>
    <div v-if="vowelCost !== null" class="sf-hint-cost" data-testid="vowel-cost">
      <p class="sf-hint-label">{{ $t('player.cost') }}</p>
      <p class="sf-hint-cost-value">{{ formatPoints(vowelCost) }} €</p>
    </div>
  </div>
</template>

<style scoped>
.sf-hint {
  display: flex;
  align-items: stretch;
  gap: 0.6em;
  min-height: 3.2em;
}
.sf-hint-main {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface2);
  padding: 0.5em 1em;
}
.sf-hint-main-on {
  border-color: var(--sf-color-cyan);
  box-shadow: 0 0 0.6em color-mix(in srgb, var(--sf-color-cyan) 35%, transparent);
}
.sf-hint-body {
  display: flex;
  align-items: center;
  gap: 0.8em;
  min-width: 0;
}
.sf-hint-icon {
  width: 1.8em;
  height: 1.8em;
  flex-shrink: 0;
  color: var(--sf-color-gold);
}
.sf-hint-label {
  color: var(--sf-color-gold);
  font-size: 0.7em;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.sf-hint-text {
  color: var(--sf-color-text-primary);
  font-size: 1em;
  line-height: 1.25;
}
.sf-hint-cost {
  display: flex;
  flex-direction: column;
  justify-content: center;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  padding: 0.4em 1em;
  text-align: center;
}
.sf-hint-cost .sf-hint-label {
  color: var(--sf-color-text-secondary);
}
.sf-hint-cost-value {
  color: var(--sf-color-gold);
  font-family: var(--sf-font-display);
  font-size: 1.5em;
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
}
.sf-hint-enter-active {
  transition:
    opacity var(--sf-motion-state) ease-out,
    transform var(--sf-motion-state) ease-out;
}
.sf-hint-enter-from {
  opacity: 0;
  transform: translateY(0.3em);
}
</style>
