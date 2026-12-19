<script setup lang="ts">
/** Lobby code as large tiles (Board) or compact tiles (Host), read as one word by screen readers. */
const props = withDefaults(defineProps<{ code: string; size?: 'xl' | 'md' }>(), { size: 'md' })
const characters = computed(() => props.code.split(''))
</script>

<template>
  <p class="flex justify-center gap-[0.35em]" :class="size === 'xl' ? 'wg-code-xl' : 'text-3xl'" :aria-label="$t('boardView.code') + ' ' + code.split('').join(' ')" data-testid="lobby-code">
    <span
      v-for="(character, index) in characters"
      :key="index"
      aria-hidden="true"
      class="wg-display flex items-center justify-center rounded-[var(--wg-radius-sm)] border-2 border-wg-gold bg-wg-surface-2 text-wg-gold"
      :class="size === 'xl' ? 'h-[1.45em] w-[1.1em]' : 'h-12 w-10'"
    >{{ character }}</span>
  </p>
</template>
