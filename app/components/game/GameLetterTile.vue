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
  <span class="sf-tile" :class="[`sf-tile-${state}`, { 'sf-tile-numbered': number }]" :data-state="state" :data-number="number ?? undefined" data-testid="letter-tile">
    <span v-if="state === 'hidden' && number" class="sf-tile-number">{{ number }}</span>
    <span v-else-if="state === 'hidden'" class="sf-tile-mark" aria-hidden="true">?</span>
    <span v-else-if="char" class="sf-tile-char">{{ char }}</span>
  </span>
</template>

<style scoped>
.sf-tile {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--tile-w);
  aspect-ratio: 0.78;
  border: max(1px, calc(var(--tile-w) * 0.04)) solid var(--sf-color-border);
  border-radius: calc(var(--tile-w) * 0.12);
  font-family: var(--sf-font-display);
  font-size: calc(var(--tile-w) * 0.78);
  font-weight: 700;
  line-height: 1;
  transition:
    background-color var(--sf-motion-reveal) ease-out,
    box-shadow var(--sf-motion-reveal) ease-out,
    color var(--sf-motion-reveal) ease-out;
}
.sf-tile-empty {
  border-color: color-mix(in srgb, var(--sf-color-cyan) 22%, var(--sf-color-border));
  background-color: color-mix(in srgb, var(--sf-color-cyan) 14%, var(--sf-color-surface1));
}
.sf-tile-hidden {
  background-color: var(--sf-color-surface1);
}
.sf-tile-mark {
  color: var(--sf-color-text-secondary);
  font-size: 0.6em;
  opacity: 0.45;
}
.sf-tile-revealed,
.sf-tile-symbol,
.sf-tile-flash,
.sf-tile-highlighted {
  background-color: var(--sf-color-text-primary);
  color: var(--sf-color-surface1);
}
.sf-tile-flash {
  border-color: var(--sf-color-gold);
  box-shadow: 0 0 calc(var(--tile-w) * 0.35) var(--sf-color-gold);
}
.sf-tile-numbered {
  border-color: var(--sf-color-gold);
}
.sf-tile-number {
  color: var(--sf-color-gold);
  font-size: 0.62em;
}
.sf-tile-highlighted {
  border-color: var(--sf-color-cyan);
  box-shadow: 0 0 calc(var(--tile-w) * 0.3) var(--sf-color-cyan);
}</style>
