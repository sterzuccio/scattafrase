<script setup lang="ts">
import { ChevronsRight } from '@lucide/vue'

/**
 * Current turn banner: whose turn it is, announced politely when it changes.
 * The label changes with the mode (Flash: who answers; Timed: the runner).
 */
defineProps<{ username: string | null; label?: string; emptyLabel?: string }>()
</script>

<template>
  <p class="sf-turn" role="status" aria-live="polite" data-testid="current-turn">
    <template v-if="username">
      <ChevronsRight class="sf-turn-icon" aria-hidden="true" />
      <span class="sf-turn-label">{{ label ?? $t('player.turn') }}</span>
      <span class="sf-turn-name" data-testid="current-turn-name">{{ username }}</span>
    </template>
    <span v-else class="sf-turn-label">{{ emptyLabel ?? $t('player.turnWait') }}</span>
  </p>
</template>

<style scoped>
.sf-turn {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 0.5em;
  border: 1px solid var(--sf-color-gold);
  border-radius: 999px;
  background-color: var(--sf-color-surface1);
  padding: 0.25em 1.1em;
}
.sf-turn-icon {
  width: 1.2em;
  height: 1.2em;
  flex-shrink: 0;
  color: var(--sf-color-gold);
}
.sf-turn-label {
  color: var(--sf-color-text-secondary);
  font-size: 0.8em;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.sf-turn-name {
  min-width: 0;
  overflow: hidden;
  font-family: var(--sf-font-display);
  font-size: 1.3em;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
