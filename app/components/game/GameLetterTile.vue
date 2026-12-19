<script setup lang="ts">
/**
 * Phrase tile (design system "Tessere frasi"): empty grid cell, hidden letter,
 * revealed letter, flash (just revealed), highlighted, and fixed symbols
 * (apostrophes, punctuation: always shown like a revealed tile). Sized by the
 * parent through `--tile-w`; never receives a hidden letter. `number`: the
 * temporary Jolly number of a hidden tile, shown instead of `?`.
 */
export type LetterTileState = 'empty' | 'hidden' | 'revealed' | 'flash' | 'highlighted' | 'symbol'

defineProps<{ state: LetterTileState; char?: string | null; number?: number | null }>()
</script>

<template>
  <span class="wg-tile" :class="[`wg-tile-${state}`, { 'wg-tile-numbered': number }]" :data-state="state" :data-number="number ?? undefined" data-testid="letter-tile">
    <span v-if="state === 'hidden' && number" class="wg-tile-number">{{ number }}</span>
    <span v-else-if="state === 'hidden'" class="wg-tile-mark" aria-hidden="true">?</span>
    <span v-else-if="char" class="wg-tile-char">{{ char }}</span>
  </span>
</template>

<style scoped>
.wg-tile {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--tile-w);
  aspect-ratio: 0.78;
  border: max(1px, calc(var(--tile-w) * 0.04)) solid var(--wg-color-border);
  border-radius: calc(var(--tile-w) * 0.12);
  font-family: var(--wg-font-display);
  font-size: calc(var(--tile-w) * 0.78);
  font-weight: 700;
  line-height: 1;
  transition:
    background-color var(--wg-motion-reveal) ease-out,
    box-shadow var(--wg-motion-reveal) ease-out,
    color var(--wg-motion-reveal) ease-out;
}
.wg-tile-empty {
  border-color: color-mix(in srgb, var(--wg-color-cyan) 22%, var(--wg-color-border));
  background-color: color-mix(in srgb, var(--wg-color-cyan) 14%, var(--wg-color-surface1));
}
.wg-tile-hidden {
  background-color: var(--wg-color-surface1);
}
.wg-tile-mark {
  color: var(--wg-color-text-secondary);
  font-size: 0.6em;
  opacity: 0.45;
}
.wg-tile-revealed,
.wg-tile-symbol,
.wg-tile-flash,
.wg-tile-highlighted {
  background-color: var(--wg-color-text-primary);
  color: var(--wg-color-surface1);
}
.wg-tile-flash {
  border-color: var(--wg-color-gold);
  box-shadow: 0 0 calc(var(--tile-w) * 0.35) var(--wg-color-gold);
}
.wg-tile-numbered {
  border-color: var(--wg-color-gold);
}
.wg-tile-number {
  color: var(--wg-color-gold);
  font-size: 0.62em;
}
.wg-tile-highlighted {
  border-color: var(--wg-color-cyan);
  box-shadow: 0 0 calc(var(--tile-w) * 0.3) var(--wg-color-cyan);
}</style>
